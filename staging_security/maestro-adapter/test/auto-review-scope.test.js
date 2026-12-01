'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const work = path.resolve(__dirname, '../../../work');
const { applyLaunchScopeToPrompt, formatAdditionalDirectoriesForPrompt } =
    require(path.join(work, 'dist/shared/additionalDirectories'));
const { substituteTemplateVariables } = require(path.join(work, 'dist/shared/templateVariables'));
const scope = {
    cwd: '/agent/notes',
    permissionMode: 'standard',
    promptDirs: [{ path: '/projects/active', read: true, write: true }],
};

test('system, include and group resources use launch-time permissions and keep their original role', () => {
    for (const [name, tokens] of [
        ['maestro-system-prompt.md', ['{{AGENT_PATH}}', '{{AUTORUN_FOLDER}}', '{{REF:_file-access-rules}}']],
        ['_file-access-rules.md', ['{{AGENT_PATH}}', '{{WORKTREE_BASE_PATH}}', '{{AUTORUN_FOLDER}}']],
        ['group-chat-participant-request.md', ['{{GROUP_CHAT_FOLDER}}', '{{HISTORY_CONTEXT}}', '{{MESSAGE}}', '{{READ_ONLY_INSTRUCTION}}']],
    ]) {
        const template = fs.readFileSync(path.join(work, 'prompts/core', name), 'utf8');
        for (const token of [...tokens, '{{ADDITIONAL_DIRECTORIES}}']) assert.ok(template.includes(token), name + ': ' + token);
        assert.match(template, /Maestro storage|Maestro's own storage/);
        assert.doesNotMatch(template, /\b[a-z]:[\\/]|%USERPROFILE%/i);
        const rendered = applyLaunchScopeToPrompt(template, scope);
        assert.ok(rendered.includes('/projects/active'));
        assert.ok(!rendered.includes('{{ADDITIONAL_DIRECTORIES}}'));
    }
});

test('replace a renderer or CLI preview with the current grant exactly once across resumes', () => {
    const preview = formatAdditionalDirectoriesForPrompt([{path:'/prior', read:true, write:true}]);
    const original = ['Custom user instructions', preview, '## Keep this section', 'unrelated text'].join('\n\n');
    const replaced = applyLaunchScopeToPrompt(original, scope);
    assert.ok(!replaced.includes('/prior'));
    assert.ok(replaced.includes('/projects/active'));
    assert.ok(replaced.includes('## Keep this section\n\nunrelated text'));
    assert.equal(applyLaunchScopeToPrompt(replaced, scope), replaced);
    const legacy = ['## Additional Directories', '', 'The Conductor has granted you access to these directories in addition to your working directory.', '', '| /stale | Read + Write |', '', 'These grants are additive. If a task needs access this list does not cover, say so instead of reaching outside it.'].join('\r\n');
    assert.ok(!applyLaunchScopeToPrompt(legacy, scope).includes('/stale'));
    assert.ok(applyLaunchScopeToPrompt('## Additional Directories\n\nA user-authored custom section',scope)
        .includes('A user-authored custom section'));
});

test('shared template substitution uses dispatch permissions ahead of saved session grants', () => {
    const session = { id: 'fixture', name: 'fixture', cwd: scope.cwd, toolType: 'codex',
        additionalDirectories: [{path:'/stale-grant', read:true, write:true}] };
    const output = substituteTemplateVariables('{{ADDITIONAL_DIRECTORIES}}', { session, launchScope: scope });
    assert.ok(!output.includes('/stale-grant'));
    assert.ok(output.includes('/projects/active'));
    assert.equal(session.additionalDirectories[0].path, '/stale-grant');
});

test('readonly and cwd-only Windows DSH prompts state the limits of that run', () => {
    const readonly = applyLaunchScopeToPrompt('', {...scope, permissionMode:'readonly'});
    assert.match(readonly, /This run is read-only/);
    assert.match(readonly, /\| .*projects\/active.* \| Read only \|/);
    const dsh = applyLaunchScopeToPrompt('', {
        agentId:'deepseek-harness', platform:'win32', permissionMode:'standard',
        cwd:scope.cwd, promptDirs:[{path:scope.cwd, read:true, write:true}],
    });
    assert.match(dsh, /workspace-write/);
    assert.match(dsh, /executor that enforces/);
    assert.ok(!dsh.includes('/projects/active'));
});
