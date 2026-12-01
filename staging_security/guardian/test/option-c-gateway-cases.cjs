'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createReviewGateway} = require('../review-gateway');
const {createApprovalLedger, readAuditEntries} = require('../../policy');

const protection = {
    protectionLevel:'provider_sandbox', filesystemBoundary:true, providerAgentId:'codex',
    coverageScope:{channels:['guardian', '', 'host_fs_guard'], unverifiedLocalChildAndMcpBypassPossible:false}
};

function fixture(t) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-c-gateway-'));
    t.after(() => fs.rmSync(base, {recursive:true, force:true}));
    const cwd = path.join(base, 'project');
    const sibling = path.join(base, 'other-project');
    const soft = path.join(cwd, 'protected');
    const dataDir = path.join(base, 'state');
    for (const dir of [soft, sibling, dataDir]) fs.mkdirSync(dir, {recursive:true});
    const file = path.join(cwd, 'notes.txt');
    fs.writeFileSync(file, 'ordinary file');
    const context = {cwd, interactive:true, requestId:'event', subject:'session',
        policyConfig:{workDirs:[cwd, sibling], softProtectedDirs:[soft]}};
    const ledger = createApprovalLedger({dataDir});
    let modelCalls = 0;
    const gateway = createReviewGateway({dataDir, approvalLedger:ledger,
        execPolicy:{check:async () => ({decision:'allow'})},
        invoker:async () => { modelCalls++; throw Error('unexpected model invocation'); }});
    return {gateway, context, sibling, soft, file, ledger, modelCalls:() => modelCalls,
        entries:() => readAuditEntries(path.join(dataDir, 'security-audit.jsonl'))};
}

function assertCoverage(record) {
    assert.equal(record.protectionLevel, 'provider_sandbox');
    assert.equal(record.filesystemBoundary, false);
    assert.equal(record.providerAgentId, 'codex');
    assert.deepEqual(record.coverageScope, {
        channels:['guardian', 'host_fs_guard'], unverifiedLocalChildAndMcpBypassPossible:true
    });
}

test('C gateway normalizes nested and legacy fields on actual workspace reads and persisted audit records', async t => {
    const f = fixture(t);
    const read = {toolName:'fs:readFile', input:[f.file]};
    for (const [request, context] of [
        [{...read, protectionContext:protection}, f.context],
        [{...read, ...protection}, f.context],
        [read, {...f.context, protectionContext:protection}],
        [read, {...f.context, ...protection}]
    ]) {
        const result = await f.gateway.evaluate(request, context);
        assert.equal(result.decision, 'allow', result.reason);
        assertCoverage(result);
    }
    const entries = await f.entries();
    assert.equal(entries.length, 4);
    entries.forEach(assertCoverage);
    assert.equal(f.modelCalls(), 0);
});

test('C gateway sends writes, commands, network, uncertain or out-of-workspace reads to human review', async t => {
    const f = fixture(t);
    const ctx = {...f.context, protectionContext:protection, commandSandboxed:true,
        descendantsGuarded:true, networkBoundaryEnforced:true, toolBoundaryEnforced:true};
    const cases = [
        ['fs:write', {path:path.join(ctx.cwd, 'new.txt'), content:'example'}],
        ['fs:delete', {path:f.file}],
        ['exec_command', {argv:['echo', 'example']}],
        ['http_get', {url:'https://example.invalid/'}],
        ['unknown_tool', {path:f.file}],
        ['fs:read', {path:f.file, extraOption:true}],
        ['fs:read', {path:path.join(f.sibling, 'other.txt')}],
        ['fs:read', {path:path.join(f.soft, 'private.txt')}],
        ['fs:startDragOut', {paths:[f.file]}]
    ];
    for (const [toolName, input] of cases) {
        const request = {toolName, input};
        const result = await f.gateway.evaluate(request, ctx);
        assert.equal(result.decision, 'ask', toolName + ' ' + result.reason);
        assertCoverage(result);
        assert.equal((await f.gateway.evaluate(request, {...ctx, interactive:false})).decision, 'deny', toolName);
    }
    const unsafe = await f.gateway.evaluate({toolName:'fs:read', input:{path:path.join(ctx.cwd, '.env')}}, ctx);
    assert.equal(unsafe.stage, 'redline');
    assert.equal(unsafe.decision, 'deny');
    assertCoverage(unsafe);
    const entries = await f.entries();
    assert.equal(entries.length, cases.length * 2 + 1);
    entries.forEach(assertCoverage);
    assert.equal(f.modelCalls(), 0);
});

test('C gateway requires a real single-use approval bound to the reviewed provider and protection level', async t => {
    const f = fixture(t);
    const request = {toolName:'fs:write', input:{path:path.join(f.context.cwd, 'new.txt'), content:'example'}};
    const ctx = {...f.context, protectionContext:protection};
    const {review, approval} = await f.gateway.evaluateForApproval(request, ctx);
    assert.equal(review.decision, 'ask');
    assertCoverage(review);
    await f.ledger.approve(approval.id);
    const spend = {...ctx, approvalRequestId:approval.id, approvalScopeNonce:approval.scopeNonce};
    for (const other of [{...protection, providerAgentId:'claude-code'}, {protectionLevel:'host_isolated'}]) {
        assert.equal((await f.gateway.evaluate(request, {...spend, protectionContext:other})).decision, 'deny');
    }
    const allowed = await f.gateway.evaluate(request, spend);
    assert.equal(allowed.decision, 'allow');
    assert.equal(allowed.stage, 'ledger');
    assertCoverage(allowed);
    assert.equal((await f.gateway.evaluate(request, spend)).decision, 'deny');
    assert.equal(fs.existsSync(request.input.path), false);
});

test('C gateway rejects malformed or conflicting protection metadata and preserves context on cancellation', async t => {
    const f = fixture(t);
    const read = {toolName:'fs:read', input:{path:f.file}};
    for (const [request, extra] of [
        [{...read, protectionContext:{protectionLevel:'provider_sandbox'}}, {}],
        [{...read, protectionContext:{...protection, providerAgentId:'unknown'}}, {}],
        [{...read, protectionLevel:'host_isolated'}, {protectionContext:protection}],
        [{...read, protectionLevel:'host_isolated', protectionContext:protection}, {}],
        [{...read, protectionContext:protection}, {providerAgentId:'claude-code'}]
    ]) {
        const denied = await f.gateway.evaluate(request, {...f.context, ...extra});
        assert.equal(denied.decision, 'deny');
        assert.equal(denied.filesystemBoundary, false);
    }
    const cancelled = await f.gateway.evaluate(read, {...f.context, protectionContext:protection, signal:AbortSignal.abort()});
    assert.equal(cancelled.decision, 'deny');
    assertCoverage(cancelled);
    const entries = await f.entries();
    assert.equal(entries.length, 6);
    assert.ok(entries.every(entry => entry.decision === 'deny' && entry.filesystemBoundary === false));
});
