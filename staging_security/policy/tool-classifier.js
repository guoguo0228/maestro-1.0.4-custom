'use strict';

/**
 * Deterministic tool/action classifier.
 *
 * The tier is driven by explicitly known tool names rather than optimistic
 * suffix guessing. An unregistered tool is UNKNOWN and must not be auto
 * approved. Parameter-sensitive upgrades (overwrite, force, recursive removal,
 * dangerous command flags) are applied after the base tier.
 */

const crypto = require('node:crypto');

const TIERS = Object.freeze(['READ', 'WRITE', 'DESTRUCTIVE', 'UNKNOWN']);

const READ_TOOLS = new Set([
  'read', 'read_file', 'readfile', 'read-text-file', 'read_text_file',
  'read_image', 'view_image', 'readfileasbase64', 'fetchimageasbase64',
  'fs:read', 'fs.read', 'fs:readfile', 'fs:readfileasbase64',
  'fs:fetchimageasbase64', 'fs:list', 'fs.list', 'fs:listdirectory',
  'fs:readdirectory', 'fs:stat', 'fs.stat', 'fs:getfileinfo',
  'fs:exists', 'fs:search', 'fs:glob', 'fs:grep', 'fs:readdir',
  'fs:readdirtree', 'fs:countitems', 'fs:directorysize',
  'fs:tree', 'fs:count', 'fs:size', 'readdirtree', 'countitems',
  'directorysize',
  'list_directory', 'list_files', 'listfiles', 'list-dir', 'list_dir',
  'listdirectory', 'readdirectory', 'getfileinfo',
  'stat_file', 'get_file_info', 'file_info', 'search_files', 'find_files',
  'glob', 'grep', 'search',
  'web_search', 'web_fetch', 'fetch_url', 'http_get',
]);

const WRITE_TOOLS = new Set([
  'write', 'write_file', 'writefile', 'write-text-file', 'write_text_file',
  'writefileatomic', 'create_file', 'createfile', 'append_file', 'appendfile',
  'edit_file', 'editfile', 'apply_patch', 'applypatch', 'str_replace_editor',
  'fs:write', 'fs.write', 'fs:writefile', 'fs:writefileatomic',
  'fs:appendfile', 'fs:create', 'fs.create', 'fs:mkdir', 'fs.mkdir',
  'fs:createdirectory', 'fs:copy', 'fs.copy', 'fs:copyfile',
  'fs:rename', 'fs.rename', 'fs:renamefile', 'fs:move', 'fs.move',
  'fs:movefile', 'fs:append', 'fs.append', 'fs:zip', 'fs.zip',
  'fs:archive', 'fs:extract', 'fs:unzip', 'fs:chmod', 'fs:chown',
  'fs:link', 'fs:symlink', 'fs:compress', 'fs:compressfolder',
  'fs:writeimagefile', 'writeimagefile',
  'copy_file', 'copyfile', 'rename_file', 'renamefile', 'move_file',
  'movefile', 'createdirectory', 'mkdir', 'mkdirp', 'touch',
]);

const DELETE_TOOLS = new Set([
  'delete', 'delete_file', 'deletefile', 'remove_file', 'removefile',
  'unlink', 'unlink_file', 'rm', 'rmdir', 'rmrf', 'delete_many', 'deletemany',
  'fs:delete', 'fs.delete', 'fs:deletefile', 'fs:deletemany', 'fs:delete-many',
  'fs:remove', 'fs:removefile', 'fs:rmdir', 'fs:rm', 'fs:unlink',
  'fs:trashitem', 'fs:trash', 'fs.trash', 'trash', 'trashitem',
  'trash_item', 'move_to_trash', 'truncate', 'fs:truncate',
]);

const COMMAND_TOOLS = new Set([
  'run_command', 'runcommand', 'exec', 'exec_command', 'execute',
  'execute_command', 'shell', 'shell_command', 'terminal', 'terminal_run',
  'bash', 'sh', 'pwsh', 'powershell', 'cmd', 'spawn', 'spawn_process',
  'process:spawn', 'process.spawn',
]);

const NETWORK_TOOLS = new Set([
  'http_request', 'httprequest', 'fetch', 'request',
  'curl', 'wget', 'invoke_webrequest', 'invoke-restmethod',
]);

const DANGEROUS_COMMAND_PATTERNS = [
  /\brm\s+(-[^\s]*[rf][^\s]*\s+)+/i,
  /\bRemove-Item\b[^\r\n]*-(?:Recurse|Force)/i,
  /\bdel\s+\/[sq]/i,
  /\brmdir\s+\/[sq]/i,
  /\bformat(?:\.com)?\b/i,
  /\bdiskpart\b/i,
  /\breg\s+(?:add|delete)\b/i,
  /\bicacls\b/i,
  /\btakeown\b/i,
  /(?:^|\s)(?:-|--)?EncodedCommand\b/i,
  /\b(?:iex|Invoke-Expression)\b/i,
  /\b(?:curl|wget)\b[^\r\n|]*\|\s*(?:bash|sh|pwsh|powershell)\b/i,
  /\bgit\s+push\b[^\r\n]*--force\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bshutdown\b/i,
  /\bbcdedit\b/i,
  /\bnetsh\b/i,
  /\bschtasks\b/i,
  /\bsc\s+(?:delete|stop|config)\b/i,
];

const SENSITIVE_TEXT_PATTERN = /(?:^|[\\/\s])(?:\.ssh|\.codex|\.gemini|\.env(?:\.|$)|id_rsa|id_ed25519|credentials)(?:[\\/\s]|$)|(?:^|[\\/\s])[^\\/\s]*\.(?:pem|key|pfx|p12)(?=[\\/\s]|$)/i;

const FILE_PATH_KEY = /(?:^|_)(?:paths?|files?|dirs?|folders?|directories?|outputs?|targets?|destinations?|sources?|cwd|workdir|root|save|write)(?:$|_)/i;

function stableStringify(value, depth = 0, seen = new WeakSet()) {
  if (depth > 50) return '"[MaxDepth]"';
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return JSON.stringify(value);
  if (type === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (type === 'bigint') return JSON.stringify(`bigint:${value.toString()}`);
  if (type === 'undefined') return 'null';
  if (type === 'function' || type === 'symbol') return JSON.stringify(String(value));
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Buffer.isBuffer(value)) return JSON.stringify(`base64:${value.toString('base64')}`);
  if (Array.isArray(value)) {
    if (seen.has(value)) return '"[Circular]"';
    seen.add(value);
    const result = `[${value.map((item) => stableStringify(item, depth + 1, seen)).join(',')}]`;
    seen.delete(value);
    return result;
  }
  if (type === 'object') {
    if (seen.has(value)) return '"[Circular]"';
    seen.add(value);
    const keys = Object.keys(value).sort();
    const result = `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key], depth + 1, seen)}`).join(',')}}`;
    seen.delete(value);
    return result;
  }
  return 'null';
}

function canonicalDigest(toolName, args) {
  const name = typeof toolName === 'string' ? toolName : String(toolName || '');
  return crypto.createHash('sha256').update(`${name}\0${stableStringify(args)}`, 'utf8').digest('hex');
}

function summarize(args, limit = 1200) {
  const text = stableStringify(args);
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

function walkArgs(value, visitor, key = '', seen = new WeakSet()) {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    visitor(key, value);
    return;
  }
  if (typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) walkArgs(item, visitor, key, seen);
  } else {
    for (const [childKey, childValue] of Object.entries(value)) {
      walkArgs(childValue, visitor, childKey, seen);
    }
  }
  seen.delete(value);
}

function extractPaths(args) {
  const paths = [];
  const seen = new Set();
  walkArgs(args, (key, value) => {
    const normalizedKey = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
    if (!FILE_PATH_KEY.test(normalizedKey)) return;
    if (value.length === 0 || value.length > 4096) return;
    if (value.includes('\0')) return;
    if (!seen.has(value)) {
      seen.add(value);
      paths.push(value);
    }
  });
  return paths;
}

function extractCommands(args) {
  const commands = [];
  const seen = new Set();
  const add = (value) => {
    if (typeof value !== 'string' || value.trim() === '') return;
    const normalized = value.trim();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      commands.push(normalized);
    }
  };
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    for (const key of ['command', 'cmd', 'shellCommand', 'shell_command', 'commands', 'argv']) {
      const value = args[key];
      if (typeof value === 'string') add(value);
      if (Array.isArray(value)) {
        const parts = value.filter((item) => typeof item === 'string');
        if (parts.length > 0) add(parts.join(' '));
      }
    }
  }
  return commands;
}

function normalizedToolName(toolName) {
  if (typeof toolName !== 'string') return '';
  let name = toolName.trim();
  if (name.toLowerCase().startsWith('mcp__filesystem__')) {
    name = name.slice('mcp__filesystem__'.length);
  } else if (name.toLowerCase().startsWith('mcp__maestro__')) {
    name = name.slice('mcp__maestro__'.length);
  }
  return name;
}

function commandLooksDangerous(commands) {
  for (const command of commands) {
    if (DANGEROUS_COMMAND_PATTERNS.some((pattern) => pattern.test(command))) return true;
    if (SENSITIVE_TEXT_PATTERN.test(command)) return true;
  }
  return false;
}

function networkWrite(args) {
  const method = typeof args?.method === 'string' ? args.method.toUpperCase() : '';
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return true;
  if (args?.body !== undefined || args?.data !== undefined) return true;
  return false;
}

function hasAnyTrue(args, keys) {
  if (!args || typeof args !== 'object') return false;
  return keys.some((key) => {
    const value = args[key];
    return value === true || value === 1 || value === 'true';
  });
}

/**
 * Classify one tool call.
 * @param {{toolName?: string, tool?: string, args?: any, input?: any, tier?: string}} params
 * @returns {{tier:string,paths:string[],commands:string[],canonicalDigest:string,summary:string,requiresReview:boolean,reason:string}}
 */
function classifyToolAction(params = {}) {
  const toolName = params.toolName || params.tool || '';
  const args = params.args !== undefined ? params.args : (params.input !== undefined ? params.input : {});
  const name = normalizedToolName(toolName).toLowerCase();
  const commands = extractCommands(args);
  const paths = extractPaths(args);
  let tier = 'UNKNOWN';
  let reason = '';

  if (READ_TOOLS.has(name)) {
    tier = 'READ';
    reason = 'known read-only tool';
  } else if (DELETE_TOOLS.has(name)) {
    tier = 'DESTRUCTIVE';
    reason = 'known delete/destructive tool';
  } else if (COMMAND_TOOLS.has(name)) {
    if (commands.length === 0) {
      tier = 'UNKNOWN';
      reason = 'command tool without a parseable command';
    } else if (commandLooksDangerous(commands)) {
      tier = 'DESTRUCTIVE';
      reason = 'command matches a destructive or credential-sensitive pattern';
    } else {
      tier = 'WRITE';
      reason = 'command execution can modify files or processes';
    }
  } else if (NETWORK_TOOLS.has(name)) {
    if (networkWrite(args)) {
      tier = 'WRITE';
      reason = 'network request sends data or mutates remote state';
    } else {
      tier = 'READ';
      reason = 'read-only network request';
    }
  } else if (WRITE_TOOLS.has(name)) {
    tier = hasAnyTrue(args, ['overwrite', 'force', 'recursive', 'recurse'])
      ? 'DESTRUCTIVE'
      : 'WRITE';
    reason = tier === 'DESTRUCTIVE'
      ? 'write parameters allow overwrite/force/recursion'
      : 'known write tool';
  } else {
    // Never upgrade a genuinely unregistered tool from caller input. The
    // registry/policy owner must add an explicit rule first.
    tier = 'UNKNOWN';
    reason = 'unregistered tool: default deny until classified';
  }

  if (tier !== 'UNKNOWN' && commandLooksDangerous(commands)) {
    tier = 'DESTRUCTIVE';
    reason = 'command matches a destructive or credential-sensitive pattern';
  }
  if (tier !== 'UNKNOWN' && SENSITIVE_TEXT_PATTERN.test(paths.join('\n'))) {
    tier = 'DESTRUCTIVE';
    reason = 'path references credentials or a sensitive file';
  }

  return {
    tier,
    paths,
    commands,
    canonicalDigest: canonicalDigest(toolName, args),
    summary: summarize(args),
    requiresReview: tier !== 'READ',
    reason,
  };
}

module.exports = {
  TIERS,
  canonicalDigest,
  classifyToolAction,
  extractCommands,
  extractPaths,
  stableStringify,
  summarize,
};
