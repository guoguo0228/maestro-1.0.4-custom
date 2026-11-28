'use strict';

/**
 * Offline verifier for the bundled SolidWorks MCP runtime.
 *
 * Usage:
 *   node tools/verify-runtime.js [bundleDir] [pythonExe]
 *
 * Defaults:
 *   bundleDir = ../../release/resources/solidworks-mcp (relative to this file)
 *   pythonExe = %LOCALAPPDATA%\Maestro\solidworks-mcp-venv\Scripts\python.exe,
 *               else D:\Codex\tools\solidworks-mcp-venv\Scripts\python.exe
 *
 * Checks:
 *   1. manifest.json matches manifest.sha256;
 *   2. every file hash in manifest.json matches disk;
 *   3. a real stdio MCP initialize + tools/list handshake returns the 3
 *      discovery tools.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function verifyManifest(bundleDir) {
  const manifestPath = path.join(bundleDir, 'manifest.json');
  const hashPath = path.join(bundleDir, 'manifest.sha256');
  if (!fs.existsSync(manifestPath)) throw new Error(`缺少 manifest.json: ${manifestPath}`);
  if (!fs.existsSync(hashPath)) throw new Error(`缺少 manifest.sha256: ${hashPath}`);

  const expected = fs.readFileSync(hashPath, 'utf8').trim().split(/\s+/)[0].toLowerCase();
  const actual = sha256File(manifestPath);
  if (expected !== actual) throw new Error(`manifest.json 哈希不一致: ${actual} != ${expected}`);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const mismatches = [];
  for (const entry of manifest.files) {
    const file = path.join(bundleDir, ...entry.path.split('/'));
    if (!fs.existsSync(file)) {
      mismatches.push(`${entry.path} (missing)`);
      continue;
    }
    if (sha256File(file) !== entry.sha256.toLowerCase()) mismatches.push(`${entry.path} (hash)`);
  }
  if (mismatches.length) throw new Error(`bundle 文件校验失败:\n${mismatches.join('\n')}`);
  return { files: manifest.files.length, bytes: manifest.totalBytes, manifestSha256: actual };
}

function handshake(bundleDir, pythonExe, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const server = path.join(bundleDir, 'mcp-server', 'server.py');
    const child = spawn(pythonExe, ['-B', server], {
      cwd: bundleDir,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buffer = '';
    let settled = false;
    const timer = setTimeout(() => finish(new Error('MCP 握手超时')), timeoutMs);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      error ? reject(error) : resolve(value);
    };
    const send = (payload) => child.stdin.write(`${JSON.stringify(payload)}\n`);
    const handle = (message) => {
      if (message.id === 1) {
        send({ jsonrpc: '2.0', method: 'notifications/initialized' });
        send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
        return;
      }
      if (message.id === 2) {
        const tools = (message.result?.tools || []).map((tool) => tool.name).sort();
        if (tools.length !== 3) {
          finish(new Error(`tools/list 预期 3 个发现工具，实际 ${tools.length}: ${tools.join(',')}`));
          return;
        }
        finish(null, { tools });
      }
    };
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        try {
          handle(JSON.parse(line));
        } catch {
          /* non-JSON stdout noise */
        }
      }
    });
    child.once('error', (error) => finish(error));
    child.once('exit', (code) => {
      if (!settled) finish(new Error(`MCP server 提前退出，code=${code}`));
    });
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'maestro-phase1-verify', version: '1.0.0' },
      },
    });
  });
}

async function main() {
  const bundleDir = path.resolve(
    process.argv[2] || path.join(__dirname, '..', '..', 'release', 'resources', 'solidworks-mcp'),
  );
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [
    process.argv[3],
    localAppData ? path.join(localAppData, 'Maestro', 'solidworks-mcp-venv', 'Scripts', 'python.exe') : null,
    'D:\\Codex\\tools\\solidworks-mcp-venv\\Scripts\\python.exe',
  ].filter(Boolean);
  const pythonExe = candidates.find((candidate) => fs.existsSync(candidate));

  if (!pythonExe) {
    throw new Error(
      `未找到可用的 Python。已尝试:\n${candidates.join('\n')}\n请先由 Maestro 创建 venv，或传入第二个参数指定解释器。`,
    );
  }

  const manifest = verifyManifest(bundleDir);
  const result = await handshake(bundleDir, pythonExe);
  console.log(JSON.stringify({ ok: true, bundleDir, pythonExe, ...manifest, ...result }, null, 2));
}

main().catch((error) => {
  console.error(`VERIFY FAILED: ${error.message}`);
  process.exit(1);
});
