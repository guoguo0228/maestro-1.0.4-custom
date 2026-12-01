# 1.0.4 集成契约（staging_f1 → work/dist/main）

本目录的模块是 Electron 无关的 CommonJS，目标落点是运行版 asar 的：

```
dist/main/engineering/
  solidworks-setup.js
  clients.js
  codex-toml.js
  env-detect.js
  python-env.js
  settings-state.js
  cache.js
  fs-utils.js
  exec.js
```

Phase 2 合并时，将 `staging_f1/lib/*.js` 原样复制到 `work/dist/main/engineering/` 即可（相对 require 不变），然后按下文修改 `system.js`、`preload.js` 与渲染层。

---

## 1. `dist/main/ipc/handlers/system.js`

### 1.1 新增 require（文件顶部，现有 `solidworks` require 之后）

```js
const os = require('node:os');
const solidworks_setup_1 = require('../../engineering/solidworks-setup');
```

> `system.js` 已有 `path` require；若没有 `os` 需要补。

### 1.2 在 `registerSystemHandlers(deps)` 内创建实例

现有函数签名：

```js
function registerSystemHandlers(deps) {
    const { getMainWindow, app, settingsStore, tunnelManager, getWebServer } = deps;
    ipcMain.handle('engineering:status', () => (0, solidworks_1.inspectSolidWorks)());
    ipcMain.handle('engineering:launch', () => (0, solidworks_1.inspectSolidWorks)(true));
    (0, keil_1.registerKeilHandlers)();
```

在 `engineering:launch` 之后插入：

```js
    const solidworksSetup = (0, solidworks_setup_1.createSolidWorksSetup)({
        inspectSolidWorks: solidworks_1.inspectSolidWorks,
        homeDir: os.homedir(),
        resourcesPath: process.resourcesPath,
        settingsStore,
        logger: logger_1.logger,
        knownPythons: [
            process.env.SOLIDWORKS_MCP_PYTHON,
            process.env.LOCALAPPDATA
                ? path.join(process.env.LOCALAPPDATA, 'Maestro', 'solidworks-mcp-venv', 'Scripts', 'python.exe')
                : null,
            // 兼容本机既有安装；其他机器不存在时自动忽略
            'D:\\Projects\\tools\\solidworks-mcp-venv\\Scripts\\python.exe',
        ].filter(Boolean),
        serverCandidates: [
            'D:\\Projects\\tools\\solidworks-automation-v2.2.0\\mcp-server\\server.py',
        ],
        onProgress: (payload) => {
            const win = getMainWindow();
            if (win && !win.isDestroyed()) {
                win.webContents.send('engineering:setupProgress', payload);
            }
        },
    });
    electron_1.ipcMain.handle('engineering:setupStatus', async (_event, options) => {
        const status = await solidworksSetup.getStatus({ force: Boolean(options && options.force) });
        let claimed = false;
        if (options && options.claimPrompt && status.prompt.shouldPrompt) {
            claimed = solidworksSetup.claimPrompt();
        }
        return { ...status, prompt: { ...status.prompt, claimed, year: status.solidworks.year } };
    });
    electron_1.ipcMain.handle('engineering:setupConfigure', (_event, clientIds) =>
        solidworksSetup.configure({ clientIds }));
    electron_1.ipcMain.handle('engineering:setupRemove', (_event, clientIds) =>
        solidworksSetup.remove({ clientIds }));
    electron_1.ipcMain.handle('engineering:setupPrompt', (_event, action) =>
        solidworksSetup.notePrompt(action));
    electron_1.ipcMain.handle('engineering:setupInstallPython', () =>
        (0, python_env_1.installPythonWithWinget)({ onProgress: sendEngineeringProgress }));
```

> `installPythonWithWinget` 只在用户明确点击“自动安装 Python”时调用；`ensurePython` 本身
> 绝不会自动执行 winget。require：`const python_env_1 = require('../../engineering/python-env');`

### 1.3 启动检测：did-finish-load + 渲染层主动查询（已实现）

固定 `setTimeout(2500)` 在慢启动机器上可能早于渲染层订阅。实际实现两条路径并用
`claimPrompt()` 互斥：

```js
    const scheduleEngineeringStartupCheck = () => {
        const run = (win) => {
            setTimeout(async () => {
                try {
                    const status = await solidworksSetup.getStatus();
                    if (!status.prompt.shouldPrompt) return;
                    if (!solidworksSetup.claimPrompt()) return;
                    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
                    win.webContents.send('engineering:setupPromptRequest', {
                        ...status.prompt,
                        year: status.solidworks.year,
                    });
                } catch (error) {
                    logger_1.logger.warn(`[SolidWorks] 启动检测失败: ${error.message}`, 'Engineering');
                }
            }, 1200).unref?.();
        };
        const tryBind = () => {
            const win = getMainWindow();
            if (!win || win.isDestroyed()) return false;
            if (win.webContents.isLoadingMainFrame()) {
                win.webContents.once('did-finish-load', () => run(win));
            } else {
                run(win);
            }
            return true;
        };
        if (tryBind()) return;
        const timer = setInterval(() => { if (tryBind()) clearInterval(timer); }, 500);
        timer.unref?.();
        setTimeout(() => clearInterval(timer), 60000).unref?.();
    };
    scheduleEngineeringStartupCheck();
```

第二条路径在渲染层：模块初始化后 1.5 s / 5 s 调用
`setupStatus({ claimPrompt: true })`，`prompt.claimed` 为 true 才弹窗。两条路径都经过
主进程 `claimPrompt()`，因此慢启动不漏弹、双窗口不重复弹。

### 1.4 现有 `engineering:status/launch` 保持不变

`inspectSolidWorks` 已返回 `{state, year, revision, document?}`，足够驱动提示；无需修改 `solidworks.js`。若后续要在面板显示 exe 路径，可在 `$status` 里加 `exe=$exe`，属可选增强。

---

## 2. `dist/main/preload.js`

现有：

```js
engineering: process.platform === "win32" ? {
    keil: { detect, choose, open, build },
    status: () => ipcRenderer.invoke("engineering:status"),
    launch: () => ipcRenderer.invoke("engineering:launch")
} : void 0,
```

替换为（新增 7 个方法，原样保留 keil/status/launch）：

```js
engineering: process.platform === "win32" ? {
    keil: { /* 原样 */ },
    status: () => import_electron65.ipcRenderer.invoke("engineering:status"),
    launch: () => import_electron65.ipcRenderer.invoke("engineering:launch"),
    setupStatus: (options) => import_electron65.ipcRenderer.invoke("engineering:setupStatus", options),
    setupConfigure: (clientIds) => import_electron65.ipcRenderer.invoke("engineering:setupConfigure", clientIds),
    setupRemove: (clientIds) => import_electron65.ipcRenderer.invoke("engineering:setupRemove", clientIds),
    setupPrompt: (action) => import_electron65.ipcRenderer.invoke("engineering:setupPrompt", action),
    setupInstallPython: () => import_electron65.ipcRenderer.invoke("engineering:setupInstallPython"),
    onSetupProgress: (handler) => {
        const wrapped = (_event, payload) => handler(payload);
        import_electron65.ipcRenderer.on("engineering:setupProgress", wrapped);
        return () => import_electron65.ipcRenderer.removeListener("engineering:setupProgress", wrapped);
    },
    onSetupPromptRequest: (handler) => {
        const wrapped = (_event, payload) => handler(payload);
        import_electron65.ipcRenderer.on("engineering:setupPromptRequest", wrapped);
        return () => import_electron65.ipcRenderer.removeListener("engineering:setupPromptRequest", wrapped);
    }
} : void 0,
```

---

## 3. 渲染层（已实现：新增 ESM 辅助模块）

### 3.1 实际改动（`index-Bvvul4zH.js` 仅 2 处）

新增 `dist/renderer/assets/solidworks-setup-ui.mjs`（框架无关 DOM，不进入 React 树）。
`index-Bvvul4zH.js`：

1. 文件最顶部（第一行之前）：
```js
import{initSolidWorksSetup,attachSolidWorksPanel}from"./solidworks-setup-ui.mjs";initSolidWorksSetup();
```
2. `ZQ` 的 `<section aria-label="工程软件面板">` 增加稳定引用：
```js
ref:attachSolidWorksPanel,
```
> 不能写成 `ref:e=>attachSolidWorksPanel(e)`：内联箭头每次 re-render 都是新函数，React 会先以
> `null` 调用旧 ref 再挂新 ref，导致卡片反复卸载/重建。必须传稳定函数引用。

> **打包要求**：`dist/renderer/assets/solidworks-setup-ui.mjs` 是新增文件，必须随
> `index-Bvvul4zH.js` 一起打入 asar；`index.html` 无需修改（import 在 bundle 内）。

改动可逆验证：移除上述两处后，`index-Bvvul4zH.js` 与
`baseline_dist/dist/renderer/assets/index-Bvvul4zH.js` **逐字节一致**；`nN`、`Iee`、
`Modal-MwE3lmzN.js`、`group-chat-*.js` 均未触碰。

### 3.2 辅助模块负责什么

- 模块初始化：订阅 `onSetupPromptRequest` / `onSetupProgress`；
  1.5 s / 5 s 后主动 `setupStatus({ claimPrompt: true })`，`prompt.claimed` 才弹。
- 全局弹窗：SolidWorks 年份、未配置客户端列表、“立即配置 / 稍后提醒（7天）/ 不再提示”；
  `PYTHON_NOT_FOUND` 时切换为 Python 引导（含明确的 `winget install --id Python.Python.3.12 -e`
  与“自动安装 Python 3.12”按钮）。
- `ZQ` 面板卡：SolidWorks/运行时/Python/客户端状态、配置/修复/重新检测/移除、
  进度文案、配置成功后的“新会话生效”提示。
- `MutationObserver`：React 重渲染移除注入节点时自动重新挂载。
- 非 Windows / Web（`window.maestro.engineering` 不存在）时全部 no-op。

### 3.3 为什么不注入 React 组件

bundle 内的 React/jsx 运行时不对外导出，外部 ESM 无法复用；DOM 方案让 index 只改 2 处，
避免触碰 `nN`/`Iee` 等业务组件，也避免引入新的 JSX 编译步骤。

### 3.4 注意事项

- 渲染层不要直接调用 `settings.set('solidworksSetup')`；状态由主进程维护。
- 渲染层不要用 `fs.writeFile` 写 `~/.codex` / `~/.gemini`；配置写入只在主进程。
- `setupStatus` 有 45 s 主进程缓存；刷新用 `{ force: true }`。
- 配置成功后当前会话不会热加载 MCP，提示中已写明“新会话生效”。

---

### 3.5 LayerStack 接入（Phase 3B）

`useModalLayer` 的 `LayerStackProvider` 暴露 `window.__maestroLayerStack`
（`registerLayer/unregisterLayer/updateLayerHandler/getTopLayer`）并派发
`maestro:layer-stack-ready` 后，`solidworks-setup-ui.mjs` 会：

- 以 `priority: 1065`、`type: 'modal'`、`blocksLowerLayers: true`、
  `capturesFocus: true`、`blocksAppShortcuts: true`、`focusTrap: 'strict'`、
  `focusOrigin: previousFocus`、`onEscape: () => closeTopModal()` 注册；
- 只要还有 SW 弹窗，**只注册一次**；关闭最后一个弹窗时 `unregisterLayer`；
- 收到 `maestro:layer-stack-ready` 时若桥实例变化则先 unregister 旧层再注册新层（StrictMode/重挂载）；
- `Escape` 归属：桥已注册时完全交给 Provider，自身 **不再**处理；仅在桥不可用/尚未注册时用
  `window` 捕获阶段兜底并 `preventDefault/stopPropagation`；
- 堆栈顺序：`confirm → python → prompt`；prompt 的 `Escape`/遮罩点击只关闭，不写 `solidworksSetup`；
- 打开时保存 `previousFocus`，`focusin` 捕获守卫把焦点拉回最顶层，`Tab`/`Shift+Tab` 在弹窗内循环，
  关闭最后一个弹窗后恢复焦点；`pythonModal`/`confirmModal` 支持遮罩关闭。

> 配置生成同时写入 `PYTHONUTF8="1"` 与 `PYTHONDONTWRITEBYTECODE="1"`；旧配置缺少后者**不会**被判定失效。

### 3.6 主题/字体适配（全 20 套 Maestro 主题）

`solidworks-setup-ui.mjs` 不再硬编码深色配色：

- 字体：`font-family:inherit`，模态 `.875rem`、卡片 `.75rem`、Toast `.8125rem`，行高 1.5；
- 变量：读取 `:root` 的 `--bg-main`、`--surface-elevated`、`--bg-hover`、`--border`、`--text-main`、
  `--text-dim`、`--accent-color`、`--accent-text`、`--accent-fg`、`--accent-hover`、`--success`、
  `--warning`、`--error`，生成 `--mss-*`；
- 对比度：`buildThemePalette()` 对文本/状态色/按钮前景按 4.5:1、边框按 3:1 自动微调；
  主/警告按钮边框对 `surface` 按 3.05:1 单独计算 `accentBorder` / `accentHoverBorder` / `warnBorder` /
  `warnHoverBorder`，`ensureContrast()` 以 8-bit 舍入后的 CSS 颜色复核并保留 0.02 安全余量；`warnHover`
  显式计算，不使用 `filter:brightness`；
- 热切换：`MutationObserver` 监听 `documentElement` 的 `style` / `data-theme-mode` / `class`，
  合并后 `refreshTheme()`；无变量时按 `data-theme-mode` 使用内置 light/dark/vibe 兜底；
- 源文件同步：`staging_f1/renderer/solidworks-setup-ui.mjs` 与 `work/dist/renderer/assets/solidworks-setup-ui.mjs`
  逐字节一致（静态测试校验）。

## 4. 事件与数据契约

### `engineering:setupStatus` → `Status`

```ts
{
  solidworks: { state: 'unavailable'|'stopped'|'starting'|'busy'|'running', year: number|null, revision: string|null },
  server: { path: string, source: 'configured'|'environment'|'local-bundle'|'local'|'local-known'|'cwd'|'bundled' } | null,
  python: { path: string|null, version: { major: number, minor: number }|null, ready: boolean },
  clients: Array<{
    id: 'codex'|'antigravity', name: string, configPath: string, configExists: boolean,
    cliPath: string|null, installed: boolean, configured: boolean,
    issues: string[], entry: { command, args, env, startupTimeoutSec, toolTimeoutSec } | null,
    readError: string|null
  }>,
  prompt: { shouldPrompt: boolean, reason: string, unconfigured: string[], message: string, claimed?: boolean, year?: number|null },
  settings: SolidWorksSetupState,
  checkedAt: number, cacheTtlMs: number
}
```

### `engineering:setupConfigure` (`clientIds: string[]`) → `Result`

```ts
{
  ok: boolean, code: 'OK'|'SERVER_NOT_FOUND'|'PYTHON_NOT_FOUND'|'PIP_INSTALL_FAILED'|'NO_CLIENT'|'CONFIGURE_FAILED',
  message: string, guidance?: { wingetCommand, downloadUrl, message },
  server?, python?: { pythonPath, source, created, installedDeps, version },
  results: Array<{ ok, clientId, configPath, backupPath?, error?, rolledBack? }>,
  settingsSaved: boolean, settings: SolidWorksSetupState
}
```

### `engineering:setupPrompt` (`'snooze'|'dismiss'|'later'`) → `{ ok, settings }`

### `engineering:setupInstallPython` → `{ ok, code, message, guidance?, command }`

仅限用户显式确认后调用；成功返回 `PYTHON_INSTALLED`，需重新 `setupStatus`。

### 事件

- `engineering:setupProgress`：`{ phase, clientId?, message, percent }`
  phase ∈ `status|python-check|python-search|venv-create|pip-install|verify|python-ready|write|remove|done`。
- `engineering:setupPromptRequest`：`{ shouldPrompt, reason, unconfigured, message }`（仅启动检测；`claimPrompt()` 保证 30 s 内一次）。

---

## 5. 设置键

`maestro-settings.json`：

```json
{
  "solidworksSetup": {
    "decision": "configured | snoozed | dismissed | null",
    "detectedYear": 2025,
    "snoozeUntil": 1796000000000,
    "dismissedAt": null,
    "promptedAt": 1795800000000,
    "knownClients": ["codex", "antigravity"],
    "configuredClients": ["codex"],
    "updatedAt": 1795800000000,
    "lastResult": null
  }
}
```

规则：
- SW 年份变化 → 重新询问（`version-changed`）；
- 新增未配置客户端 → 重新询问（`new-client`）；
- 已配置客户端的配置被手工删除/重装丢失 → 重新询问（`configuration-lost`）；
- 7 天 snooze；dismiss 直到上述变化；
- 全部已配置 → 永不询问（`all-configured`）。

---

## 6. 风险与验收点

1. **Codex 超时字段**：`codex mcp add` 不写 `startup_timeout_sec` / `tool_timeout_sec`；本模块通过 TOML 表合并保留 60/300，因此**不调用** `codex mcp add`，而是直接安全写表（与 Coworking installer 的哨兵块思路一致，但不含哨兵注释）。
2. **Antigravity**：写 `~/.gemini/config/mcp_config.json` 后 `agy mcp list` 可读；若用户同时用 `agy mcp add`，二者格式兼容（本模块保留 `disabled:false` 与 `env.PYTHONUTF8`/`env.PYTHONDONTWRITEBYTECODE`）。
3. **原子性**：所有写入 `.bak` + 临时文件 + rename + 回读校验；校验失败自动恢复。
4. **打包**：新增 9 个主进程文件 + `system.js`/`preload.js`/renderer 三个补丁；需 Antigravity 的归档级增量打包脚本合并 `work/dist/`。
5. **验收**：配置后重启 Codex/Antigravity 新会话，`codex mcp list --json` 与 `agy mcp list` 应出现 `solidworks`；面板“已配置”。
