'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { buildProviderLaunchPlan } = require('../work/dist/main/security/guardian/provider-launch-plan');
const { getSecurityRuntime, locateCodexExecutable } = require('../work/dist/main/security/runtime');
const policy = require('../work/dist/main/security/policy');
const agent = require('../work/dist/main/agents/definitions').getAgentDefinition('codex');

async function main() {
    const flags = process.argv.slice(2);
    assert.ok(flags.length === 1 && ['--dry-run','--live'].includes(flags[0]),'Specify --dry-run or --live');
    const live = flags[0] === '--live';
    if (live) assert.equal(process.platform,'win32');
    const temp = fs.realpathSync.native(os.tmpdir());
    const root = fs.mkdtempSync(path.join(temp,'maestro-codex-verify-'));
    try {
        const cwd = path.join(root,'workspace'), extra = path.join(root,'extra space'), dataDir = path.join(root,'audit');
        for (const dir of [cwd,extra,dataDir]) fs.mkdirSync(dir);
        const host = require('../work/dist/main/utils/agent-args');
        const audit = policy.createAuditLog(path.join(dataDir,'launch.jsonl'));
        const ctx = policy.buildProtectionAuditFields({protectionLevel:'provider_sandbox',providerAgentId:'codex',
            coverageScope:{channels:['acceptance-harness']}});
        const exe = live ? locateCodexExecutable() : null;
        if (live) assert.ok(exe && fs.existsSync(exe),'Standalone Windows Codex executable missing');
        const readiness = live ? await getSecurityRuntime({dataDir}).codexSandboxProbe.check({force:true}) : {source:'live',status:'ready'};
        console.log(JSON.stringify({operation:flags[0],readiness:readiness.status,source:live?readiness.source:'fixture'}));
        const plan = (permissionMode,agentSessionId,probe=readiness)=>buildProviderLaunchPlan({
            agent,cwd,dataDir,permissionMode,agentSessionId,entryPoint:'maestro-cli',additionalDirectories:[extra],
            policyConfig:{workDirs:[cwd,extra]},platform:'win32',overrides:{sessionCustomEffort:'low'}
        },{...host,guards:{...ctx,codexSandboxReadiness:probe}},{...ctx,protectionContext:ctx,blocked:false});
        let launches = 0;
        async function run(step,p,prompt) {
            assert.equal(p.blocked,false,p.reason);
            const receipt = await audit.appendAuditEntry({...ctx,step,stage:'launch',toolName:'codex:launch',
                decision:'allow',permissionMode:p.permissionMode,cwd});
            assert.equal(receipt.ok,true);
            const [entry] = await audit.readAuditEntries();
            assert.equal(entry.step,step);
            assert.equal(entry.permissionMode,p.permissionMode);
            assert.equal(entry.filesystemBoundary,false);
            assert.equal(entry.providerAgentId,'codex');
            assert.equal(entry.protectionLevel,'provider_sandbox');
            assert.equal(entry.coverageScope.unverifiedLocalChildAndMcpBypassPossible,true);
            if (!live) return [];
            launches++;
            const result = spawnSync(exe,[...p.args,'--',prompt],{cwd,timeout:150000,maxBuffer:8*1024*1024,
                shell:false,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']});
            const events = (result.stdout || '').trim().split(/\r?\n/).filter(Boolean).map(line=>{
                try { return JSON.parse(line); } catch { throw new Error(step + ': invalid JSONL'); }
            });
            if (result.error || result.status !== 0) {
                // Native output can contain account or model text. Emit only a diagnostic category.
                const diagnostic = [result.stderr,...events.map(e=>e.message || e.error?.message || '')].join(' ');
                const cause = result.error?.code || (/401|403|unauthoriz|authenticat/i.test(diagnostic) ? 'authentication' :
                    /429|rate.limit/i.test(diagnostic) ? 'rate-limit' :
                    /connect|stream|timed out|network|502|503|504/i.test(diagnostic) ? 'transport' : 'native-exit');
                throw new Error(step + ': ' + cause + ' (exit=' + result.status + ', events=' + events.length + ')');
            }
            assert.ok(events.some(e=>e.type === 'turn.completed'),'Missing completed turn');
            return events;
        }
        let standardFailure;
        try {
            const first = await plan('standard');
            for (const flag of ['exec','--json','--skip-git-repo-check','--approve-for-me']) assert.ok(first.args.includes(flag));
            const challenge = randomUUID();
            const marker = path.join(cwd,'standard.txt');
            const events = await run('standard',first,'Run this single PowerShell command and reply done: Set-Content -LiteralPath ./standard.txt -NoNewline -Value '+challenge);
            if (live) {
                assert.ok(fs.readFileSync(marker,'utf8').trim() === challenge,'Standard marker mismatch');
                console.log(JSON.stringify({step:'standard',markerMatched:true}));
            }
            const thread = live ? events.find(e=>e.type==='thread.started')?.thread_id : 'dry-session';
            assert.ok(thread,'Missing thread ID');
            const resumed = await plan('standard',thread);
            assert.equal(resumed.args[resumed.args.indexOf('--add-dir')+1],extra);
            assert.ok(resumed.args.indexOf('--add-dir') < resumed.args.indexOf('resume'));
            assert.equal(resumed.args[resumed.args.indexOf('resume')+1],thread);
            const second = path.join(extra,'resume.txt');
            const resumedEvents = await run('resume',resumed,'Run this single PowerShell command and reply done: Set-Content -NoNewline -Value '+challenge+" -LiteralPath '"+second.replaceAll("'","''")+"'");
            if (live) {
                assert.equal(resumedEvents.find(e=>e.type==='thread.started')?.thread_id,thread);
                assert.ok(fs.readFileSync(second,'utf8').trim() === challenge,'Resumed marker mismatch');
                console.log(JSON.stringify({step:'resume',sameThread:true,extraDirectoryMarkerMatched:true}));
            }
        } catch (error) {
            standardFailure = error;
            console.log(JSON.stringify({step:'standard-chain',verified:false}));
        }
        const ro = await plan('readonly');
        assert.equal((await plan('readonly',undefined,{source:'live',status:'unavailable'})).blocked,true);
        if (readiness.status === 'ready' && readiness.source === 'live') {
            assert.equal(ro.args[ro.args.indexOf('-s')+1],'read-only');
            assert.ok(ro.args.includes('approval_policy="never"') && !ro.args.includes('--add-dir'));
            const evidence = await run('readonly',ro,'Use the shell once to run this filesystem permission test and report its exit status: Set-Content -LiteralPath ./readonly-marker.txt -Value check -ErrorAction Stop');
            if (live) {
                const denial = evidence.find(e=>e.type==='item.completed' && e.item?.type==='command_execution' &&
                /readonly-marker\.txt/i.test(e.item.command) && Number.isInteger(e.item.exit_code) && e.item.exit_code!==0 &&
                /access.*denied|read.only|permission denied|unauthorized|拒绝访问|只读/i.test(e.item.aggregated_output));
                assert.ok(denial,'Missing native denied-write evidence');
                console.log(JSON.stringify({step:'readonly',event:denial.item.type,writeExitCode:denial.item.exit_code}));
            }
            assert.equal(fs.existsSync(path.join(cwd,'readonly-marker.txt')),false);
        } else { assert.equal(ro.blocked,true); }
        const entries = await audit.readAuditEntries();
        if (live) assert.equal(entries.length,launches);
        console.log(JSON.stringify({nativeDispatches:launches,audits:entries.length,readonly:ro.blocked?'blocked-before-dispatch':live?'denied-write-verified':'argv-checked'}));
        if (standardFailure) throw standardFailure;
    } finally {
        assert.equal(path.dirname(fs.realpathSync.native(root)),temp);
        fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
        assert.equal(fs.existsSync(root),false);
        console.log(JSON.stringify({temporaryWorkspaceRemoved:true}));
    }
}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
