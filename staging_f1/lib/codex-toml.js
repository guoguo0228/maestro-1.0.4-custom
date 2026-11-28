'use strict';

/**
 * Focused TOML editor for the single table we own:
 *
 *   [mcp_servers.solidworks]
 *   [mcp_servers.solidworks.env]
 *
 * Why not a real TOML parser/serializer: Codex's config.toml is user-owned and
 * full of comments, ordering and unrelated tables. Round-tripping it through a
 * parser would silently drop comments and reorder keys. This module therefore
 * only locates and replaces the two blocks it owns, leaving every other byte
 * untouched.
 */

const TABLE = 'mcp_servers.solidworks';
const ENV_TABLE = 'mcp_servers.solidworks.env';
const DEFAULT_STARTUP_TIMEOUT_SEC = 60;
const DEFAULT_TOOL_TIMEOUT_SEC = 300;

function tokenizeLines(text) {
  const lines = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      const raw = text.slice(start, index + 1);
      const eol = raw.endsWith('\r\n') ? '\r\n' : '\n';
      lines.push({ raw, body: raw.slice(0, raw.length - eol.length), eol });
      start = index + 1;
    }
  }
  if (start < text.length) {
    lines.push({ raw: text.slice(start), body: text.slice(start), eol: '' });
  }
  return lines;
}

function headerName(body) {
  const match = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(body);
  return match ? match[1].trim() : null;
}

function findTableRange(lines, table) {
  for (let index = 0; index < lines.length; index += 1) {
    if (headerName(lines[index].body) !== table) continue;
    let end = index + 1;
    while (end < lines.length && headerName(lines[end].body) === null) end += 1;
    return { start: index, end };
  }
  return null;
}

function parseTomlString(raw) {
  const value = raw.trim();
  if (value.startsWith("'")) {
    const end = value.lastIndexOf("'");
    if (end <= 0) return null;
    return value.slice(1, end);
  }
  if (value.startsWith('"')) {
    let out = '';
    for (let index = 1; index < value.length; index += 1) {
      const ch = value[index];
      if (ch === '\\') {
        const next = value[index + 1];
        if (next === undefined) return null;
        if (next === 'n') out += '\n';
        else if (next === 't') out += '\t';
        else if (next === 'r') out += '\r';
        else out += next;
        index += 1;
        continue;
      }
      if (ch === '"') return out;
      out += ch;
    }
    return null;
  }
  return null;
}

function splitTopLevelList(raw) {
  const parts = [];
  let current = '';
  let quote = null;
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index];
    if (quote) {
      current += ch;
      if (ch === quote && raw[index - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ',') {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseTomlArray(raw) {
  const value = raw.trim();
  if (!value.startsWith('[') || !value.endsWith(']')) return null;
  const inner = value.slice(1, -1).trim();
  if (!inner) return [];
  return splitTopLevelList(inner).map(parseTomlString);
}

function readTableValues(lines, range) {
  const values = {};
  for (let index = range.start + 1; index < range.end; index += 1) {
    const body = lines[index].body;
    if (!body.trim() || /^\s*#/.test(body)) continue;
    const match = /^\s*([A-Za-z0-9_.-]+)\s*=\s*(.+?)\s*$/.exec(body);
    if (!match) continue;
    values[match[1]] = match[2];
  }
  return values;
}

function readSolidWorks(text) {
  if (/^\s*mcp_servers\s*\.\s*solidworks\s*=/m.test(text)) {
    return { found: true, inline: true };
  }
  const lines = tokenizeLines(text);
  const tableRange = findTableRange(lines, TABLE);
  if (!tableRange) return { found: false, inline: false };
  const values = readTableValues(lines, tableRange);
  const envRange = findTableRange(lines, ENV_TABLE);
  const envValues = envRange ? readTableValues(lines, envRange) : {};
  return {
    found: true,
    inline: false,
    command: values.command ? parseTomlString(values.command) : null,
    args: values.args ? parseTomlArray(values.args) : null,
    startupTimeoutSec: values.startup_timeout_sec ? Number(values.startup_timeout_sec) : null,
    toolTimeoutSec: values.tool_timeout_sec ? Number(values.tool_timeout_sec) : null,
    envRaw: envValues,
    env: {
      PYTHONUTF8: envValues.PYTHONUTF8 ? parseTomlString(envValues.PYTHONUTF8) : null,
      PYTHONDONTWRITEBYTECODE: envValues.PYTHONDONTWRITEBYTECODE
        ? parseTomlString(envValues.PYTHONDONTWRITEBYTECODE)
        : null,
    },
  };
}

function tomlString(value) {
  if (!value.includes("'")) return `'${value}'`;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function tomlArray(values) {
  return `[${values.map(tomlString).join(', ')}]`;
}

function removeRange(lines, range) {
  return lines.filter((_, index) => index < range.start || index >= range.end);
}

function collapseBlankLines(text, eol) {
  const normalized = text.replace(/\r\n/g, '\n');
  const collapsed = normalized.replace(/\n{3,}/g, '\n\n');
  return eol === '\r\n' ? collapsed.replace(/\n/g, '\r\n') : collapsed;
}

function buildBlock({ pythonPath, serverPath, startupTimeoutSec, toolTimeoutSec, extraEnv }, eol) {
  const envLines = ['PYTHONUTF8 = "1"', 'PYTHONDONTWRITEBYTECODE = "1"'];
  for (const [key, raw] of Object.entries(extraEnv || {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (key === 'PYTHONUTF8' || key === 'PYTHONDONTWRITEBYTECODE') continue;
    envLines.push(`${key} = ${raw}`);
  }
  return [
    `[${TABLE}]`,
    `command = ${tomlString(pythonPath)}`,
    `args = ${tomlArray([serverPath])}`,
    `startup_timeout_sec = ${startupTimeoutSec}`,
    `tool_timeout_sec = ${toolTimeoutSec}`,
    '',
    `[${ENV_TABLE}]`,
    ...envLines,
  ].join(eol);
}

function upsertSolidWorks(text, options) {
  const source = typeof text === 'string' ? text : '';
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const existing = readSolidWorks(source);
  if (existing.inline) {
    const error = new Error(
      'config.toml 使用内联 mcp_servers.solidworks 表，无法安全原地合并；请改为标准表头后重试。',
    );
    error.code = 'TOML_INLINE_TABLE_UNSUPPORTED';
    throw error;
  }

  const startupTimeoutSec = Number.isFinite(existing.startupTimeoutSec)
    ? existing.startupTimeoutSec
    : options.startupTimeoutSec ?? DEFAULT_STARTUP_TIMEOUT_SEC;
  const toolTimeoutSec = Number.isFinite(existing.toolTimeoutSec)
    ? existing.toolTimeoutSec
    : options.toolTimeoutSec ?? DEFAULT_TOOL_TIMEOUT_SEC;

  let lines = tokenizeLines(source);
  // Remove every existing occurrence (including accidental duplicates created by
  // hand edits) so the rewrite always leaves exactly one table pair.
  for (const table of [ENV_TABLE, TABLE]) {
    let range = findTableRange(lines, table);
    while (range) {
      lines = removeRange(lines, range);
      range = findTableRange(lines, table);
    }
  }

  let body = lines.map((line) => line.raw).join('');
  body = collapseBlankLines(body, eol).replace(/[ \t]+$/gm, '').replace(/(\r?\n)+$/, '');
  const block = buildBlock(
    {
      pythonPath: options.pythonPath,
      serverPath: options.serverPath,
      startupTimeoutSec,
      toolTimeoutSec,
      extraEnv: existing.envRaw,
    },
    eol,
  );
  const next = body ? `${body}${eol}${eol}${block}${eol}` : `${block}${eol}`;

  const parsed = readSolidWorks(next);
  if (
    !parsed.found ||
    parsed.inline ||
    parsed.command !== options.pythonPath ||
    !Array.isArray(parsed.args) ||
    parsed.args[0] !== options.serverPath ||
    parsed.startupTimeoutSec !== startupTimeoutSec ||
    parsed.toolTimeoutSec !== toolTimeoutSec
  ) {
    const error = new Error('TOML 合并校验失败：写入后的 solidworks 表与预期不一致。');
    error.code = 'TOML_MERGE_FAILED';
    throw error;
  }
  // Guard against duplicate headers created by manual edits.
  const headers = next.match(new RegExp(`^\\s*\\[${TABLE.replace(/\./g, '\\.')}\\]\\s*$`, 'gm')) || [];
  if (headers.length !== 1) {
    const error = new Error(`TOML 合并后 [${TABLE}] 表头出现 ${headers.length} 次。`);
    error.code = 'TOML_DUPLICATE_TABLE';
    throw error;
  }
  return next;
}

function removeSolidWorks(text) {
  const source = typeof text === 'string' ? text : '';
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  if (/^\s*mcp_servers\s*\.\s*solidworks\s*=/m.test(source)) {
    const error = new Error('config.toml 使用内联 mcp_servers.solidworks 表，无法安全移除。');
    error.code = 'TOML_INLINE_TABLE_UNSUPPORTED';
    throw error;
  }
  let lines = tokenizeLines(source);
  let removed = false;
  for (const table of [ENV_TABLE, TABLE]) {
    let range = findTableRange(lines, table);
    while (range) {
      removed = true;
      lines = removeRange(lines, range);
      range = findTableRange(lines, table);
    }
  }
  let body = lines.map((line) => line.raw).join('');
  body = collapseBlankLines(body, eol).replace(/[ \t]+$/gm, '').replace(/(\r?\n)+$/, '');
  return { text: body ? `${body}${eol}` : '', removed };
}

module.exports = {
  TABLE,
  ENV_TABLE,
  DEFAULT_STARTUP_TIMEOUT_SEC,
  DEFAULT_TOOL_TIMEOUT_SEC,
  readSolidWorks,
  upsertSolidWorks,
  removeSolidWorks,
  parseTomlString,
  parseTomlArray,
};
