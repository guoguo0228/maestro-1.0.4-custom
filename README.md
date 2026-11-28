# Maestro v1.0.4 定制版（SolidWorks MCP 自动配置 + 全主题适配 + 群聊直选成员）

> **衍生声明与开源协议**：本项目基于上游 **[RunMaestro/Maestro](https://github.com/RunMaestro/Maestro)** 官方 **`v1.0.4`**（作者：Pedram Amini，提交 `508ef120`）修改定制而来，定制修改者为 **Liyuan**（`2026-11-28`）。本项目整体继续遵循并继承上游的 **GNU Affero General Public License v3.0（`AGPL-3.0`）** 开源协议，完整协议文本见根目录 [LICENSE](LICENSE)。

---

## 一、相对原版 Maestro `v1.0.4` 的新增与增强功能

1. **SolidWorks 自动检测与 MCP 一键配置**
   - 主进程在窗口就绪后异步探测 Windows 本机 SolidWorks 安装状态、年份版本，以及兼容智能体客户端（`Codex` 与 `Antigravity`）；
   - 提供完整全局引导弹窗与 `solidworksSetup` 提示状态机（支持「立即配置 / 稍后提醒（7 天）/ 不再提示」，当 SolidWorks 年份变化、检测到未配置的新客户端或已有配置失效时重新提示，并具 30 s 单飞锁防重复弹窗）；
   - 首次配置若缺少虚拟环境，自动探测本机 Python 3.10+ 并在 `%LOCALAPPDATA%\Maestro\solidworks-mcp-venv` 自动创建 venv 且异步流式安装核心依赖（未安装 Python 时提供明确引导及 `winget install --id Python.Python.3.12 -e` 一键命令）；
   - 安全合并写入用户级客户端配置：Codex 写入 `~/.codex/config.toml`（表级合并 `[mcp_servers.solidworks]`，保留已有注释、顺序与自定义超时），Antigravity 写入 `~/.gemini/config/mcp_config.json`，均附带 `.bak` 备份、原子写、回读校验、失败自动回滚及 `PYTHONUTF8=1`、`PYTHONDONTWRITEBYTECODE=1` 环境变量；
   - 工程软件面板同步展示状态卡片，支持随时重新配置与安全移除连接器条目（仅移除 `solidworks` 项，不误删用户手工配置）。

2. **随包精简版 SolidWorks MCP 运行时**
   - 随包发布于 [`release/resources/solidworks-mcp/`](release/resources/solidworks-mcp/)（衍生自 MIT 协议的 `solidworks-automation-v2.2.0` / bundle `1.0.1`），仅保留核心 MCP 运行闭包（`122` 个运行时文件 / `1,815,077` 字节，加上 `manifest.json` 与 `manifest.sha256` 共 `124` 个随包文件），并附带核心及按需扩展依赖清单（`requirements*.txt`）；
   - 默认以低上下文占用的 `search` 模式启动，暴露 `sw_search_tools`、`sw_describe_tool`、`sw_call_tool` 3 个元工具，按需发现并调用全部 69 个原生 SolidWorks 工具；`staging_f1/tools/verify-runtime.js` 可独立验证清单哈希与真实 stdio 握手。

3. **全 20 套 Maestro 背景风格与字体自适应**
   - 移除硬编码深色配色、`system-ui` 与固定 `13px/14px` 字号，改用 `font-family: inherit` 与相对 `rem` 字号，跟随 Maestro 全局字体及缩放设置；
   - 接入 Maestro `:root` 主题 CSS 变量（`--bg-main`、`--surface-elevated`、`--border`、`--text-main`、`--text-dim`、`--accent-color`、`--success`、`--warning`、`--error` 等）与 `data-theme-mode`（`light` / `dark` / `vibe`）；
   - 内置 `buildThemePalette` / `ensureContrast` 运行时 WCAG 对比度校准（文本、次要文字、状态色、徽章与按钮前景 ≥ `4.5:1`，边框与主/警告按钮边框 ≥ `3.05:1`），并通过 `MutationObserver` 实现运行期主题切换即时热更新；
   - 弹窗接入 `window.__maestroLayerStack`（priority `1065`、`Escape` 层级归属与焦点陷阱/恢复），叠加在新建群聊或添加智能体弹窗上方时互不穿透。

4. **建群直选初始成员与群内直加智能体**
   - **创建群聊时直选成员**：新建群聊弹窗新增「初始群聊成员」多选列表，复用与扩展 `groupChat:create` 第 6 个参数 `initialParticipantIds`，无需建群后再逐个呼出主持人添加；
   - **群聊内直接添加智能体**：群聊右侧「群聊成员」面板直接提供「添加智能体」弹窗入口，通过新增 IPC `groupChat:addParticipantsByAgentIds` 将已配置的非终端智能体会话直接加入群聊；
   - 在持久化写入队列内部执行同源 ID 去重与重名冲突拦截，支持批量部分成功提示与仅重试失败成员。

5. **Windows ASAR 增量重打包、校验与部署/回滚工具链**
   - [`scripts/`](scripts/) 提供基线提取（`extract_baseline.js`）、保留官方 `node_modules/`（`32,023` packed / `204` unpacked）的增量构建（`build_release_asar.js`）、基于 `@electron/asar` 的全量块级 SHA-256 校验（`verify_release_asar.js`）及清单生成（`generate_release_manifest.js`）；
   - [`release/`](release/) 提供兼容 Windows PowerShell 5.1 与 PowerShell 7 的 `Install-MaestroCustom.ps1`、`Verify-MaestroCustom.ps1`、`Rollback-MaestroCustom.ps1`，内置 `1.0.4` 版本保护、Maestro 运行进程检查、首次原包备份（`app.asar.before-sw-groupselect`）、原子替换与双模式回滚。

---

## 二、相对原版 Maestro `v1.0.4` 的变更文件清单与目录结构

### 1. 相对官方 `v1.0.4` `app.asar` 的差异文件（共 `13` 个新增、`9` 个修改、`0` 个删除）

- **新增文件（13 个）**
  - `dist/main/engineering/cache.js` — TTL 缓存与 single-flight 并发控制
  - `dist/main/engineering/clients.js` — Codex / Antigravity 探测、写入、校验与回滚
  - `dist/main/engineering/codex-toml.js` — `~/.codex/config.toml` 表级安全合并与卸载
  - `dist/main/engineering/env-detect.js` — SolidWorks、MCP 服务与 Python 路径探测
  - `dist/main/engineering/exec.js` — 异步子进程与 Windows `.cmd` 含空格参数执行包装
  - `dist/main/engineering/fs-utils.js` — 原子写入、备份与恢复工具
  - `dist/main/engineering/index.js` — 工程设置后端模块导出入口
  - `dist/main/engineering/python-env.js` — venv 创建、核心依赖检查与异步安装进度推送
  - `dist/main/engineering/settings-state.js` — `solidworksSetup` 提醒/忽略/版本追踪状态机
  - `dist/main/engineering/solidworks-setup.js` — SolidWorks 检测、配置、移除与弹窗协调门面
  - `dist/main/group-chat/group-chat-membership.js` — 群聊批量加人、同源去重、重名校验与部分成功处理
  - `dist/renderer/assets/group-chat-members.mjs` — 建群直选与群内添加智能体共用 UI 组件
  - `dist/renderer/assets/solidworks-setup-ui.mjs` — SolidWorks 连接器面板卡、引导弹窗、Toast 与全主题适配样式

- **修改文件（9 个）**
  - `dist/main/preload.js` — 暴露 `engineering` 安装/检测 API 与扩展 `groupChat` 建群/加人桥接
  - `dist/main/ipc/handlers/system.js` — 注册 5 个 `engineering:setup*` IPC 通道与窗口就绪检测竞态修复
  - `dist/main/ipc/handlers/groupChat.js` — `groupChat:create` 透传 `initialParticipantIds` 并注册 `groupChat:addParticipantsByAgentIds`
  - `dist/main/group-chat/group-chat-agent.js` — `addParticipant` 返回可选写入插入状态
  - `dist/main/group-chat/group-chat-router.js` — 按真实插入结果发送系统入群通知与直加参与者调度
  - `dist/main/group-chat/group-chat-storage.js` — 在写入队列 `enqueueWrite` 内按来源 ID 去重并拒绝跨来源重名冲突
  - `dist/renderer/assets/index-Bvvul4zH.js` — 接入 SolidWorks 设置初始化/面板锚点与建群/群内选人界面
  - `dist/renderer/assets/Modal-MwE3lmzN.js` — 新建群聊回调传递初始成员列表并保留部分成功可重试状态
  - `dist/renderer/assets/useModalLayer-MYwpmS_x.js` — 暴露 `window.__maestroLayerStack` 层级管理桥接与就绪事件

### 2. 仓库目录说明

```text
maestro-1.0.4-custom/
├─ work/                   # 已集成两项定制功能的 Maestro 1.0.4 完整 dist/ 与 package.json
├─ staging_f1/             # 功能 1（SolidWorks MCP 检测/配置/全主题 UI）源码、集成与离线测试
├─ staging_f2/             # 功能 2（群聊直选成员）补丁脚本、overlay 覆盖件与回归测试
├─ scripts/                # 基线提取、ASAR 增量打包、完整性校验、manifest 生成与沙盒部署测试
├─ release/                # PowerShell 部署/校验/回滚脚本、manifest.json 与 solidworks-mcp 运行时
├─ LICENSE                 # GNU AGPL-3.0 完整协议原文
└─ README.md
```

---

## 三、获取 `release/app.asar` 与本机部署方法

> **说明**：由于 GitHub 单文件上传限制为 `100 MB`，预构建的 `release/app.asar`（约 `495 MB` / `518,934,019` 字节）未直接提交到 Git 对象库，可通过以下任意一种方式获取后再执行部署。
>
> - **仓库主页**：[https://github.com/guoguo0228/maestro-1.0.4-custom](https://github.com/guoguo0228/maestro-1.0.4-custom)
> - **最新发布页**：[https://github.com/guoguo0228/maestro-1.0.4-custom/releases/tag/v1.0.4-custom.1](https://github.com/guoguo0228/maestro-1.0.4-custom/releases/tag/v1.0.4-custom.1)

### 方式 A：直接从 GitHub Releases 下载预构建包

1. 从本仓库 **[`v1.0.4-custom.1` Release 页面](https://github.com/guoguo0228/maestro-1.0.4-custom/releases/tag/v1.0.4-custom.1)** 下载预构建附件 [`app.asar`](https://github.com/guoguo0228/maestro-1.0.4-custom/releases/download/v1.0.4-custom.1/app.asar)（以及同步校验清单 [`manifest.json`](https://github.com/guoguo0228/maestro-1.0.4-custom/releases/download/v1.0.4-custom.1/manifest.json)）；
2. 将 `app.asar` 放入本仓库的 `release\app.asar` 位置；
3. （可选）核对其文件大小与 SHA-256 与 [`release/manifest.json`](release/manifest.json) 中的 `releaseAppAsar` 字段一致（`518934019` 字节，`8e871dd76d019ea72396544626e2e2186655de48382b32999645f30c4009cf13`）。

### 方式 B：基于官方 Maestro 1.0.4 本地重建 `release/app.asar`

若本机已安装未修改的官方 Maestro `1.0.4`（默认路径 `C:\Program Files\Maestro 1.0.4\resources\app.asar`，基线 SHA-256 前缀 `36dec301`），可直接在仓库根目录执行以下命令从零重建：

```powershell
# 1. 提取官方 1.0.4 dist/ 与 package.json 到临时基线目录（若已备份原包，请把 --source 指向原包）
node .\scripts\extract_baseline.js --source "C:\Program Files\Maestro 1.0.4\resources\app.asar" --force

# 2. 保留官方 node_modules 并将本仓库 work/ 增量重打包至 release/app.asar
node .\scripts\build_release_asar.js --source "C:\Program Files\Maestro 1.0.4\resources\app.asar" --work .\work --output .\release\app.asar

# 3. 校验归档结构、全部 SHA-256 块与 dist 差异（需要已安装或通过 npx 缓存提供 @electron/asar）
npx -y @electron/asar --version
node .\scripts\verify_release_asar.js --target .\release\app.asar --baseline "C:\Program Files\Maestro 1.0.4\resources\app.asar" --work .\work --allow-dist-changes

# 4. 如需刷新本地 manifest.json
node .\scripts\generate_release_manifest.js --release-dir .\release --require-app-asar --require-solidworks-mcp
```

### 部署、校验与回滚命令

部署前请**完全退出所有 Maestro 窗口与后台进程**；若安装目录位于 `C:\Program Files\Maestro 1.0.4`，请**以管理员身份运行 PowerShell**：

```powershell
# 安装或从旧定制版本升级（首次安装会自动备份原包为 app.asar.before-sw-groupselect）
powershell -NoProfile -ExecutionPolicy Bypass -File ".\release\Install-MaestroCustom.ps1" -StartMaestro

# 若安装在自定义路径，可显式指定 -MaestroDir
powershell -NoProfile -ExecutionPolicy Bypass -File ".\release\Install-MaestroCustom.ps1" -MaestroDir "D:\Apps\Maestro 1.0.4" -StartMaestro

# 安装后完整性校验（核对 app.asar 与 124 个 solidworks-mcp 文件哈希）
powershell -NoProfile -ExecutionPolicy Bypass -File ".\release\Verify-MaestroCustom.ps1"

# 回滚恢复官方 app.asar（默认保留 solidworks-mcp；加 -RemoveResources 一并清理）
powershell -NoProfile -ExecutionPolicy Bypass -File ".\release\Rollback-MaestroCustom.ps1" -RemoveResources -StartMaestro
```

> **使用提示**
> - 点击配置连接器后，界面提示 **「配置已写入用户级配置文件；当前会话不会热加载，请开启新会话。」** —— 表示 SolidWorks MCP 配置已分别写入当前 Windows 用户的全局 `~/.codex/config.toml` 或 `~/.gemini/config/mcp_config.json`，**已有运行中的对话不会热重载新 MCP 工具，请在完成配置后新开对话会话使用**；
> - 当前连接器原生支持的客户端为 **`Codex`** 与 **`Antigravity`**。
