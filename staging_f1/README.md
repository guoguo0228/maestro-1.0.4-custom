# staging_f1 — SolidWorks 自动检测与配置后端（P1，已合入 work/）

Electron 无关的 CommonJS 实现，供 `Maestro 1.0.4` 主进程使用；Phase 2A 已把
`lib/*.js` 合入 `work/dist/main/engineering/`，Phase 3B 完成 `.cmd` 空格路径、
`PYTHONDONTWRITEBYTECODE`、可选依赖清单与 LayerStack 弹窗层级/焦点修复。

- 跨电脑自动检测 SolidWorks、内置/本地 MCP 运行时、Python 3.10+；
- 缺少 venv 时自动创建 `%LOCALAPPDATA%\Maestro\solidworks-mcp-venv` 并异步 `pip install`；
- 检测 Codex / Antigravity，安全写入/卸载其 MCP 配置；
- 30–60 s 状态缓存、配置单飞、弹窗单飞与 `solidworksSetup` 提示状态机。

集成步骤见 [`patches/INTEGRATION.md`](patches/INTEGRATION.md)。

## 目录

```
staging_f1/
├─ lib/
│  ├─ solidworks-setup.js   # 门面：status / configure / remove / notePrompt / claimPrompt
│  ├─ env-detect.js         # server.py、Python、venv 路径探测
│  ├─ python-env.js         # venv 健康检查、创建、pip install（异步 + 进度）
│  ├─ clients.js            # Codex / Antigravity 检测、写入、校验、回滚、卸载
│  ├─ codex-toml.js         # config.toml 的 solidworks 表合并/移除（保留注释与顺序）
│  ├─ settings-state.js     # solidworksSetup 状态机（snooze / dismiss / 版本变化）
│  ├─ cache.js              # TTL 缓存 + single-flight
│  ├─ fs-utils.js           # 原子写、备份、恢复
│  ├─ exec.js               # 异步子进程（无 spawnSync，不阻塞主进程）
│  └─ index.js
├─ patches/INTEGRATION.md   # system.js / preload.js / renderer 的精确接入点
├─ renderer/solidworks-setup-ui.mjs  # 与 work 内 UI 模块保持逐字节同步
├─ integration/              # 静态、LayerStack/UI、20 主题对比度测试
├─ test/*.test.js           # node:test 离线单测
└─ package.json
```

## 关键行为

### 1. 环境探测顺序

| 对象 | 顺序 |
|---|---|
| `server.py` | 已配置/现有客户端 `args[0]` → 环境变量 → `%LOCALAPPDATA%\Maestro\solidworks-mcp\mcp-server` → 常见本地目录 → `process.resourcesPath\solidworks-mcp` |
| Python | 已配置且健康 → `%LOCALAPPDATA%\Maestro\solidworks-mcp-venv` → `knownPythons` → `py -3.12/-3.11/-3.10/-3`、`python`、`python3` |
| 无 Python | 返回 `PYTHON_NOT_FOUND` + `winget install --id Python.Python.3.12 -e` 指引 |

所有探测/安装均为异步 `spawn`，`pip install` 期间通过 `onProgress` 推送阶段。

### 2. 配置写入

| 客户端 | 文件 | 行为 |
|---|---|---|
| Codex | `~/.codex/config.toml` | 表级合并：删除旧 `[mcp_servers.solidworks]`/`.env` 后重写，**保留注释、顺序与用户自定义 timeouts**；默认 60/300；`.bak` + 原子写 + 回读校验；失败自动恢复 |
| Antigravity | `~/.gemini/config/mcp_config.json` | JSON 合并：保留其它 server 与字段；写入 `command/args/env.PYTHONUTF8/disabled:false`；`.bak` + 原子写 + 回读校验；失败自动恢复 |

- 不调用 `codex mcp add`（它无法写入 `startup_timeout_sec/tool_timeout_sec`）。
- 不删除用户手工创建的、非本模块管理的条目（卸载仅移除 `solidworks` 这一项）。
- 内联 `mcp_servers.solidworks = {...}` 会显式报错，不会破坏文件。

### 3. 提示状态机

`maestro-settings.json` → `solidworksSetup`：

- `configure`：记录 `configuredClients`，提示消失；
- `snooze`：7 天后重新询问；
- `dismiss`：不再询问，直到 **SW 年份变化** 或 **出现新的未配置客户端**；
- 全部客户端已配置：永不询问；
- `claimPrompt()`：30 s 单飞，防止桌面端 + Web 端重复弹窗。

## 测试

```powershell
cd D:\Codex\Maestro-Workspace\maestro_104_custom\staging_f1
node --test test                 # 49 个后端单测
node --test integration          # 36 个集成/渲染/主题冒烟测试（读取 work/）

# 随包运行时：manifest 哈希 + 全文件哈希 + 真实 MCP stdio 握手
node tools/verify-runtime.js
```

当前：**49 + 36 = 85 个测试全部通过**。集成测试覆盖：

- 渲染 bundle 与 `baseline_dist` 的差异仅为 2 处插入（移除后逐字节还原基线）；
- `groupChat.js`、`Modal-MwE3lmzN.js`、`nN`/`Iee`、`createGroupChatApi` 未改动；
- `system.js` 五个 IPC、进度转发、`did-finish-load` 竞态修复；
- 全局弹窗（年份/客户端/立即配置/稍后/不再提示）、缺 Python 引导、`ZQ` 面板卡与移除确认；
- 所有集成 JS/MJS 通过 `node --check`；
- LayerStack 桥接（priority 1065、Escape 归属、StrictMode 重注册）、SW 弹窗堆栈顺序、焦点陷阱/恢复、遮罩关闭。

后端单测覆盖：

- TOML 新建、手工表原地合并、CRLF、重复表头收敛、内联表拒绝、卸载幂等；
- Codex/Antigravity 新建写入、`.bak`、回读校验、失败回滚；
- `detectClients` 的 CLI + 配置检测；
- venv 复用、缺失依赖修复、自动创建 + pip、缺 Python 指引、缺 requirements、可选 winget 安装 helper；
- snooze / dismiss / 新客户端 / 年份变化 / 全部已配置 / 已配置丢失后重提示；
- 门面集成：检测 → 提示 → 配置 → 提示消失 → 卸载 → 提示恢复；缓存命中与失效；`claimPrompt` 单飞。

## Phase 3B 修复（本轮）

| 问题 | 修复 |
|---|---|
| `.cmd` 路径含空格时 cmd 截断 | `lib/exec.js` 改为单串 `""<cmd>" <quoted args>"` + `windowsVerbatimArguments` |
| Codex 误选 `.cmd` | `clients.js` 新增 `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe`，并优先 `.exe`/`where` 输出中的 `.exe` |
| 只读目录字节码尝试 | 新写入的 Codex TOML / Antigravity JSON 增加 `PYTHONDONTWRITEBYTECODE = "1"`；旧配置无此键仍判定为已配置 |
| 可选依赖缺清单 | bundle 根新增 `requirements.txt`、`-occt`、`-pdf`、`-mesh`；`cad_doctor` 安装命令改为绝对路径 |
| 弹窗层级/Escape/焦点 | `solidworks-setup-ui.mjs` 接入 `window.__maestroLayerStack`（priority 1065、modal、blocksLowerLayers、capturesFocus、focusOrigin、onEscape），`maestro:layer-stack-ready` 重注册；无桥时 window 捕获兜底；堆栈顺序 confirm→python→prompt；焦点陷阱/恢复/遮罩关闭 |

（`work/` 中对应修改：`dist/main/engineering/{exec,clients,codex-toml}.js`、`dist/renderer/assets/solidworks-setup-ui.mjs`；`release/resources/solidworks-mcp/` 新增 4 个 requirements 文件并重算 manifest。）

## 主题与字体适配

- **字体**：移除 `system-ui` 与固定 `13px/14px`；`font-family:inherit`，模态 `.875rem`、卡片 `.75rem`、
  Toast `.8125rem`，行高 1.5，跟随 Maestro 字体与缩放。
- **变量**：使用 Maestro `:root` 的 `--bg-main/--bg-sidebar/--bg-activity/--surface-elevated/--bg-hover/
  --border/--text-main/--text-dim/--accent-color/--accent-text/--accent-fg/--accent-hover/--success/
  --warning/--error`，并生成 `--mss-*` 供组件使用；`data-theme-mode` 决定 light/dark/vibe 兜底。
- **对比度**：`buildThemePalette` 对文本/次要文本/状态色按 4.5:1、边框/按钮边框按 3:1 自动向黑/白微调；
  主/警告按钮边框另外以 3.05:1 对 `surface` 校验（`accentBorder` / `accentHoverBorder` / `warnBorder` /
  `warnHoverBorder`），`ensureContrast` 以 8-bit 舍入后的 CSS 颜色复核并保留 0.02 安全余量；`warnHover`
  显式计算，不使用 `filter:brightness`。
- **热切换**：`MutationObserver` 监听 `documentElement` 的 `style`/`data-theme-mode`/`class`，
  同一轮微任务合并刷新；无 CSS 变量时按 `data-theme-mode` 使用内置 light/dark/vibe 兜底。
- **测试**：`integration/theme-contrast.test.mjs` 从 `sessionStore` 提取全部 20 套 `Yo` 主题逐一断言
  20 组颜色对（含主/警告按钮常规与悬停边框）；`renderer-ui.test.mjs` 覆盖 light→dark 热切换与 CSS 变量输出。

## Phase 2A 合入 work/ 的落点

| 类型 | 路径 |
|---|---|
| 新增 | `work/dist/main/engineering/*.js`（10 个文件，与 `lib/` 同源） |
| 新增 | `work/dist/renderer/assets/solidworks-setup-ui.mjs`（框架无关的全局弹窗 + 面板卡） |
| 修改 | `work/dist/main/ipc/handlers/system.js`（5 个 IPC + 进度转发 + did-finish-load 启动检测） |
| 修改 | `work/dist/main/preload.js`（engineering 命名空间新增 7 个方法） |
| 修改 | `work/dist/renderer/assets/index-Bvvul4zH.js`（顶部 import/init + `section` 的 `ref`，仅 2 处） |

`index-Bvvul4zH.js` 的改动可逐字节还原为基线（移除 import/init 行与 `ref:attachSolidWorksPanel,` 后与
`baseline_dist` 完全一致），因此 `nN`/`Iee` 与其它 React 锚点未受影响。

## 已知边界

- 目标平台 Windows（SolidWorks COM）；模块本身可在非 Windows 单测。
- Python 依赖安装需要网络与可用 pip；失败会保留已有 venv 并返回 `PIP_INSTALL_FAILED`。
- 配置后需新会话生效（agent 启动时读取 MCP 配置）。
- `agy` / `codex` CLI 的路径探测优先使用已知安装位置，再回退 `where.exe`。
- Codex 校验优先使用 `codex mcp list --json`；CLI 不可用时退回文件回读。
