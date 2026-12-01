'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {stripConflictingSecurityCustomArgs: strip} = require('../agent-custom-args');
const {applyAgentConfigOverrides} = require('../../../work/dist/main/utils/agent-args');

test('custom string tokenization preserves the Maestro argv contract including quoted and empty values', () => {
    const text = '--model "model with spaces" --future-flag=value --local-provider "C:\\test dir\\x" --color ""';
    const resolved = applyAgentConfigOverrides({id:'codex'}, [], {sessionCustomArgs:text});
    assert.deepEqual(strip('codex', 'standard', text), resolved.args);
});

test('Codex protects native permission/approval flags and config overrides while keeping reasoning and model', () => {
    const args = ['--dangerously-bypass-approvals-and-sandbox', '-s', 'danger-full-access',
        '--ask-for-approval=never', '-Cother', '-aprompt', '-pprofile', '--ignore-rules',
        '--add-dir', 'outside', '--enable', 'test-feature', '--config', 'approval_policy="never"',
        '-csandbox_mode="read-only"', '--config=hooks={}', '-c', 'model_reasoning_effort="high"',
        '--config=model_verbosity="low"', '-c=model_reasoning_summary="concise"', '-m', 'test-model'];
    const expected = ['-c', 'model_reasoning_effort="high"', '--config=model_verbosity="low"',
        '-c=model_reasoning_summary="concise"', '-m', 'test-model'];
    assert.deepEqual(strip('codex','standard',args),expected);
    assert.deepEqual(strip('codex','readonly',args),expected);
    assert.deepEqual(strip('codex','full',args),args);
});

test('Claude custom permissions and MCP overrides cannot replace host relay options', () => {
    const custom = ['--dangerously-skip-permissions','--verbose','--allowedTools','Read','Write',
        '--permission-mode=bypassPermissions','--permission-prompt-tool','other',
        '--mcp-config','user-config.json','--settings','other.json','--effort','high'];
    const host = ['--permission-prompt-tool','mcp__maestro_permissions__approve','--mcp-config','trusted-config.json'];
    for (const mode of ['standard','readonly']) {
        assert.deepEqual([...host,...strip('claude-code',mode,custom)], [...host,'--verbose','--effort','high']);
    }
    assert.deepEqual(strip('claude-code','full',custom),custom);
});

test('managed launches retain explicit tool restrictions through custom-argument filtering', () => {
    const args = ['--disallowedTools','Write','Edit','--tools','','--strict-mcp-config'];
    assert.deepEqual(strip('claude-code','standard',args),args);
    assert.throws(() => strip('claude-code','readonly',['--tools','default']), /tool list/);
    assert.deepEqual(strip('antigravity','standard',['--disable-slash-commands']),['--disable-slash-commands']);
});

test('DSH and Antigravity managed custom args cannot reintroduce native directory or mode conflicts', () => {
    assert.deepEqual(strip('deepseek-harness','standard',
        '--permission-mode danger-full-access --approval-policy=ask --add-dir "D:\\new root" --json'), ['--json']);
    assert.deepEqual(strip('antigravity','standard',
        '--sandbox=false --mode auto --dangerously-skip-permissions --add-dir=x --print-timeout 0 --model supported'),
        ['--model','supported']);
});

test('ambiguous control delimiters and short bundles cannot move host options; unknown switches survive', () => {
    assert.throws(() => strip('codex','standard',['--','unexpected']));
    assert.throws(() => strip('codex','readonly',['-Vsa']));
    assert.deepEqual(strip('codex','standard',['-mexample','--ephemeral','--future-display-flag']),
        ['-mexample','--ephemeral','--future-display-flag']);
    assert.deepEqual(strip('codex','full',['--','--literal']),['--','--literal']);
    assert.deepEqual(strip('codex','readonly',['-c','model="legit"\nother=1']), []);
});

test('Antigravity Go spellings of the same permission, sandbox and directory options are stripped equally', () => {
    for (const prefix of ['-', '--']) {
        const args = [prefix+'mode', 'auto', prefix+'sandbox=false', prefix+'add-dir', 'other',
            prefix+'dangerously-skip-permissions=true', prefix+'settings={}', prefix+'print-timeout=0',
            prefix+'disable-slash-commands=false', prefix+'model', 'example'];
        assert.deepEqual(strip('antigravity','standard',args),[prefix+'model','example']);
    }
});

test('DSH root patch-list overlays and profile substitution are host-owned in managed modes', () => {
    const args = ['--profile=headless', '--from-default-profile', 'custom', '--patch', 'plugins.json',
        '--patch=config.json', '--permission-mode=workspace-write', '--json'];
    for (const mode of ['standard','readonly']) assert.deepEqual(strip('deepseek-harness',mode,args), ['--json']);
    assert.deepEqual(strip('deepseek-harness','full',args), args);
});

test('bare operands cannot replace a command, resume or stdin; model values can share subcommand names', () => {
    for (const agent of ['codex','claude-code','antigravity','deepseek-harness']) {
        assert.throws(() => strip(agent,'standard',['resume', 'some-session']), /host command/);
        assert.throws(() => strip(agent,'readonly',['--json','mcp']), /host command/);
    }
    assert.deepEqual(strip('codex','standard',['--model','resume','--ephemeral']), ['--model','resume','--ephemeral']);
    assert.throws(() => strip('codex','standard',['--model','--dangerously-bypass-approvals-and-sandbox']), /missing its value/);
});

test('Claude cannot replace permission prompt transport or load tools via plugins or channel options', () => {
    const args = ['--permission-prompts=none', '--plugin-url', 'https://unit.invalid/p.zip',
        '--allow-dangerously-skip-permissions', '--allowed-tools', 'Write', 'Read',
        '--dangerously-load-development-channels', 'server:demo', '--channels=server:another',
        '--exec', 'unused', '--safe-mode', '--effort=high'];
    assert.deepEqual(strip('claude-code','standard',args), ['--effort=high']);
    assert.deepEqual(strip('claude-code','full',args), args);
});
