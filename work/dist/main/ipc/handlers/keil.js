"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectKeil = detectKeil;
exports.readKeilProject = readKeilProject;
exports.buildKeil = buildKeil;
exports.registerKeilHandlers = registerKeilHandlers;
const electron_1 = require("electron");
const node_child_process_1 = require("node:child_process");
const promises_1 = require("node:fs/promises");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const runFile = (0, node_util_1.promisify)(node_child_process_1.execFile);
const selected = new WeakMap();
const building = new Set();
async function powershell(code, project) {
    const ps = (0, node_path_1.join)(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const source = "$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n" +
        code;
    const { stdout } = await runFile(ps, [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(source, 'utf16le').toString('base64'),
    ], {
        windowsHide: true,
        timeout: 15000,
        encoding: 'utf8',
        env: project ? { ...process.env, MAESTRO_KEIL_PROJECT: project } : process.env,
    });
    return stdout.trim();
}
async function detectKeil() {
    if (process.platform !== 'win32')
        return null;
    const result = await powershell(String.raw `
$paths = @(
  foreach ($base in @('HKLM:\SOFTWARE\WOW6432Node\Keil\Products','HKLM:\SOFTWARE\Keil\Products')) {
    foreach ($product in Get-ChildItem -LiteralPath $base -ErrorAction SilentlyContinue) {
      $dir = $product.GetValue('Path')
      if ($dir) { Join-Path (Split-Path -Parent $dir.TrimEnd('\')) 'UV4\UV4.exe'; Join-Path $dir 'UV4\UV4.exe' }
    }
  }
  foreach ($ext in @('.uvprojx','.uvproj')) {
    $key = Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\' + $ext) -ErrorAction SilentlyContinue
    if ($key -and $key.GetValue('')) {
      $cmd = Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\'+$key.GetValue('')+'\shell\open\command') -ErrorAction SilentlyContinue
      if ($cmd -and $cmd.GetValue('') -match '^\s*"?(.*?\\UV4\.exe)"?(?:\s|$)') { $Matches[1] }
    }
  }
  'C:\Keil_v5\UV4\UV4.exe'
)
foreach ($path in $paths) {
  $exe = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
  if ($exe -and $exe.VersionInfo.FileMajorPart -eq 5 -and $exe.VersionInfo.ProductName -match 'Vision') {
    @{executable=$exe.FullName; version=$exe.VersionInfo.ProductVersion} | ConvertTo-Json -Compress
    break
  }
}`);
    return result ? JSON.parse(result) : null;
}
async function readKeilProject(project) {
    const path = await (0, promises_1.realpath)(project);
    if (!['.uvproj', '.uvprojx'].includes((0, node_path_1.extname)(path).toLowerCase()))
        throw new Error('请选择 .uvproj 或 .uvprojx 工程。');
    if ((await (0, promises_1.stat)(path)).size > 16 * 1024 * 1024)
        throw new Error('工程描述文件超过 16 MB。');
    const result = await powershell(String.raw `
$settings = [Xml.XmlReaderSettings]::new()
$settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
$settings.XmlResolver = $null
$reader = [Xml.XmlReader]::Create($env:MAESTRO_KEIL_PROJECT,$settings)
try {
  $doc = [Xml.XmlDocument]::new()
  $doc.XmlResolver = $null
  $doc.Load($reader)
  $targets = @($doc.SelectNodes('/Project/Targets/Target/TargetName') | ForEach-Object { $_.InnerText } | Where-Object { $_.Trim() })
  ConvertTo-Json -InputObject $targets -Compress
} finally { $reader.Dispose() }`, path).catch(() => {
        throw new Error('无法解析 Keil 工程，请检查工程文件是否完整。');
    });
    const targets = JSON.parse(result);
    if (!targets.length)
        throw new Error('工程中没有可用的构建目标。');
    return { path, targets };
}
async function readLog(path) {
    const file = await (0, promises_1.open)(path, 'r');
    try {
        const size = (await file.stat()).size;
        const start = Math.max(0, size - 96 * 1024);
        const { buffer, bytesRead } = await file.read(Buffer.alloc(size - start), 0, size - start, start);
        const bytes = buffer.subarray(0, bytesRead);
        let text;
        try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        }
        catch {
            text = new TextDecoder('gb18030').decode(bytes);
        }
        return (start ? '（显示日志末尾）\n' : '') + text.trim();
    }
    finally {
        await file.close();
    }
}
async function requireKeil() {
    const installation = await detectKeil();
    if (!installation)
        throw new Error('未找到已安装的 Keil µVision 5。');
    return installation.executable;
}
async function buildKeil(project, target) {
    const info = await readKeilProject(project);
    if (!info.targets.includes(target))
        throw new Error('该目标已从工程移除，请重新选择工程。');
    const executable = await requireKeil();
    const key = info.path.toLowerCase();
    if (building.has(key))
        throw new Error('该工程已在构建中。');
    building.add(key);
    try {
        const logPath = (0, node_path_1.join)(await (0, promises_1.mkdtemp)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'maestro-keil-')), 'build.log');
        const code = await new Promise((resolve, reject) => {
            const child = (0, node_child_process_1.spawn)(executable, ['-b', info.path, '-t', target, '-j0', '-o', logPath], {
                cwd: (0, node_path_1.dirname)(info.path),
                windowsHide: true,
                stdio: 'ignore',
            });
            child.once('error', reject);
            child.once('close', resolve);
        });
        const output = await readLog(logPath).catch(() => '');
        const status = code === 0 && output ? 'success' : code === 1 && output ? 'warning' : 'error';
        return {
            project: info.path,
            target,
            code,
            status,
            logPath,
            output: output || 'Keil 未生成构建日志。请在 µVision 中检查工程或许可证提示。',
        };
    }
    finally {
        building.delete(key);
    }
}
function registerKeilHandlers() {
    const checkSelection = (sender, path) => {
        if (!path || selected.get(sender) !== path)
            throw new Error('请先在此窗口选择 Keil 工程。');
    };
    electron_1.ipcMain.handle('keil:detect', () => detectKeil());
    electron_1.ipcMain.handle('keil:choose', async ({ sender }) => {
        const owner = electron_1.BrowserWindow.fromWebContents(sender);
        if (!owner)
            return null;
        const result = await electron_1.dialog.showOpenDialog(owner, {
            title: '选择 Keil 工程',
            properties: ['openFile'],
            filters: [{ name: 'Keil µVision 工程', extensions: ['uvprojx', 'uvproj'] }],
        });
        if (result.canceled || !result.filePaths[0])
            return null;
        const project = await readKeilProject(result.filePaths[0]);
        selected.set(sender, project.path);
        return project;
    });
    electron_1.ipcMain.handle('keil:build', ({ sender }, project, target) => {
        checkSelection(sender, project);
        return buildKeil(project, target);
    });
    electron_1.ipcMain.handle('keil:open', async ({ sender }, project) => {
        checkSelection(sender, project);
        const executable = await requireKeil();
        if (!(await (0, promises_1.stat)(project)).isFile())
            throw new Error(`工程文件不存在：${(0, node_path_1.basename)(project)}`);
        await new Promise((resolve, reject) => {
            const child = (0, node_child_process_1.spawn)(executable, [project], {
                cwd: (0, node_path_1.dirname)(project),
                detached: true,
                stdio: 'ignore',
            });
            child.once('error', reject);
            child.once('spawn', () => {
                child.unref();
                resolve();
            });
        });
    });
}
