'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ADAPTER_ROOT = path.resolve(__dirname, '..');
const RELEASE_PROMPTS_DIR = path.resolve(ADAPTER_ROOT, '../../work/prompts/core');

function extractTemplateTokens(content) {
  return [...new Set(content.match(/\{\{[A-Z0-9_:-]+\}\}/g) || [])];
}

test('prompts-draft preserves 100% of release template placeholders and core chapters alongside Schema A rules', () => {
  const files = [
    '_file-access-rules.md',
    'maestro-system-prompt.md',
    'group-chat-participant-request.md',
  ];

  for (const filename of files) {
    const draftPath = path.join(ADAPTER_ROOT, 'prompts-draft', filename);
    const releasePath = path.join(RELEASE_PROMPTS_DIR, filename);
    const draft = fs.readFileSync(draftPath, 'utf8');

    const release = fs.readFileSync(releasePath, 'utf8');
    for (const token of extractTemplateTokens(release)) {
      assert.ok(draft.includes(token), filename + ' missing release placeholder ' + token);
    }
  }

  const fileAccess = fs.readFileSync(path.join(ADAPTER_ROOT, 'prompts-draft', '_file-access-rules.md'), 'utf8');
  assert.ok(fileAccess.includes('{{AGENT_PATH}}'));
  assert.ok(fileAccess.includes('{{AUTORUN_FOLDER}}'));
  assert.ok(fileAccess.includes('{{WORKTREE_BASE_PATH}}'));
  assert.ok(fileAccess.includes('D:\\'));
  assert.ok(fileAccess.includes('%USERPROFILE%\\Desktop'));
  assert.ok(fileAccess.includes('maestro_104_custom'));
  assert.ok(fileAccess.includes('maestro-1.0.4-custom'));
  assert.ok(fileAccess.includes('trashItem'));

  const systemPrompt = fs.readFileSync(path.join(ADAPTER_ROOT, 'prompts-draft', 'maestro-system-prompt.md'), 'utf8');
  for (const token of [
    '{{AGENT_NAME}}',
    '{{TOOL_TYPE}}',
    '{{CONDUCTOR_PROFILE}}',
    '{{MAESTRO_CLI_PATH}}',
    '{{AGENT_ID}}',
    '{{AGENT_PATH}}',
    '{{CWD}}',
    '{{GIT_BRANCH}}',
    '{{AGENT_SESSION_ID}}',
    '{{TAB_ID}}',
    '{{AGENT_HISTORY_PATH}}',
    '{{WORKTREE_BASE_PATH}}',
    '{{AUTORUN_FOLDER}}',
    '{{ADDITIONAL_DIRECTORIES}}',
    '{{INCLUDE:_rich-chat-rendering}}',
    '{{REF:_file-access-rules}}',
    '{{REF:_maestro-cli}}',
    '{{REF:_concerto}}',
  ]) {
    assert.ok(systemPrompt.includes(token), `maestro-system-prompt missing ${token}`);
  }
  assert.ok(systemPrompt.includes('Guardian'));

  const groupPrompt = fs.readFileSync(path.join(ADAPTER_ROOT, 'prompts-draft', 'group-chat-participant-request.md'), 'utf8');
  for (const token of [
    '{{PARTICIPANT_NAME}}',
    '{{GROUP_CHAT_NAME}}',
    '{{READ_ONLY_NOTE}}',
    '{{GROUP_CHAT_FOLDER}}',
    '{{HISTORY_CONTEXT}}',
    '{{READ_ONLY_LABEL}}',
    '{{MESSAGE}}',
    'Please respond to this request.{{READ_ONLY_INSTRUCTION}}',
  ]) {
    assert.ok(groupPrompt.includes(token), `group-chat-participant-request missing ${token}`);
  }
  assert.ok(groupPrompt.includes('allowModeratorDirectEdits'));
  assert.ok(groupPrompt.includes('Do Not Prompt The User'));
});

test('merge-anchor-audit and release-packaging-plan reflect verified bootstrap & external asset facts', () => {
  const pkgPlan = fs.readFileSync(path.join(ADAPTER_ROOT, 'release-packaging-plan.md'), 'utf8');
  const mergeAudit = fs.readFileSync(path.join(ADAPTER_ROOT, 'merge-anchor-audit.md'), 'utf8');

  assert.ok(pkgPlan.includes('externalResources'));
  assert.ok(pkgPlan.includes('Rollback-MaestroCustom.ps1'));
  assert.ok(pkgPlan.includes('bootstrap/index.js'));

  assert.ok(mergeAudit.includes('work/dist/main/ipc/bootstrap/index.js'));
  assert.ok(mergeAudit.includes('setupIpcHandlers'));
  assert.ok(mergeAudit.includes('permission-relay-bridge.js'));
  assert.ok(mergeAudit.includes('Fl'));
  assert.ok(mergeAudit.includes('jl'));
});
