# Maestro 1.0.4 定制版（Windows · v1.0.4-custom.6）

> **衍生声明与开源协议**：本项目基于上游 **[RunMaestro/Maestro](https://github.com/RunMaestro/Maestro)** 官方 **`v1.0.4`**（作者：Pedram Amini，提交 `508ef120`）修改定制而来，定制修改者为 **Liyuan**（`2026-11-28`）。本项目整体继续遵循并继承上游的 **GNU Affero General Public License v3.0（`AGPL-3.0`）** 开源协议，完整协议文本见根目录 [LICENSE](LICENSE)。

## 安装 v1.0.4-custom.6（Windows）

本版用于已有的 Maestro 1.0.4 Windows 桌面安装。完整 ZIP 包含桌面 ASAR、外置 CLI 运行文件、3 份提示词及 Node.js 安装助手。[正式发布页](https://github.com/guoguo0228/maestro-1.0.4-custom/releases/tag/v1.0.4-custom.6) · [下载 ZIP](https://github.com/guoguo0228/maestro-1.0.4-custom/releases/download/v1.0.4-custom.6/maestro-1.0.4-custom.6-win-package.zip)

| 实物 | 字节数 | SHA-256 |
|---|---:|---|
| `maestro-1.0.4-custom.6-win-package.zip` | 132,390,834 | `dee4c4c4830d65a1273b0d63c9deb3f4394e586518387abfeba72486410c2a20` |
| ZIP 内的 `app.asar` | 519,902,832 | `5943816a899752c012c01d5754101458a4bd402f1645d31a5affb2785a7774a9` |
| ZIP 内的 `maestro-cli.js` | 5,469,165 | `3f1d065e5f90da541c7f087f88d49e081dcfe97b883e03f6d4a259794597aa65` |

下载后用 `Get-FileHash -Algorithm SHA256 .\maestro-1.0.4-custom.6-win-package.zip` 核对摘要，完整解压。退出 Maestro（包括后台进程），在解压目录以同一 Windows 用户的管理员 PowerShell 执行以下命令。需要可用的 Node.js，发布验证使用 Node.js 26。

```powershell
node .\Install-Candidate.cjs
```

默认只安装程序资源并回读校验，保留现有安全策略。目标是 `%ProgramFiles%\Maestro 1.0.4\resources`。如需加入自动审核目录，可在执行安装助手时显式指定。目录必须已经存在，`--add-work-dir` 可重复使用，`--add-desktop` 读取 Windows 实际桌面位置。

```powershell
node .\Install-Candidate.cjs --help
node .\Install-Candidate.cjs --add-work-dir (Resolve-Path '..\MyProject').Path --add-desktop
```

如需授权整块非系统盘的可用目录，可传入该盘的根路径。助手沿用 Maestro 的路径校验，保留原有工作目录和 DSH 放宽选项。备份位于 `%LOCALAPPDATA%\MaestroCandidateBackups\maestro-1.0.4-*`。安装失败时助手自动按相反顺序回滚。成功后如需手动恢复，先退出 Maestro，再按对应 `backup.json` 的 `saved`、`target` 和 SHA-256 恢复已备份文件。没有 `saved` 的条目表示该目标在安装前不存在。

ZIP 是程序资源更新包。首次使用 SolidWorks MCP 且原安装缺少配套资源时，将本标签 `release/resources/solidworks-mcp/` 的 124 个文件按相同目录结构复制到 Maestro 的 `resources/solidworks-mcp/`。本标签对 SolidWorks 说明文档和来源清单做了路径脱敏，仓库内的配套摘要已更新。ZIP 内构建清单的 SolidWorks 摘要记录原验收快照。已有配套资源可继续使用。[SolidWorks 随包文件](release/resources/solidworks-mcp)

## custom.6 的变更

- **左侧智能体栏 Codex & Antigravity 额度仪表**：
  - 在左侧智能体栏「群聊」正上方新增 Codex 与 Antigravity 两枚紧凑环形额度仪表，Antigravity 中心「A」字标设为纯黑色（`#000000`）；
  - 采用正圆左右对称双弧设计（顶部 5 小时额度 184° 优弧、底部周额度 132° 劣弧，两侧保留 22° 对称空隙），两段弧的剩余额度统一从左端填充、消耗时从右端回退，满额时严格左右对称；
  - Antigravity 弧段只读取 `Gemini Models`，350 ms 悬浮提示同时展示 `Gemini Models` 与 `Claude and GPT models` 并高亮当前窗口，点击打开 260 px 详情弹层并支持一键跳转「管理用量」；
  - Antigravity 与 Codex 的悬浮提示和点击弹层均统一显示**重置剩余时间（倒计时）**，细节窗口打开期间每 30 秒自动刷新。
- **Windows 原生任务栏未读红点角标**：通过 Electron 原生 `setOverlayIcon()` 为单聊与群聊主持人最终回复显示未读红点角标，窗口聚焦或切换查看对应会话后自动清除。
- **订阅额度仪表板与群聊体验增强**：汇总同步自 `custom.5` 以来的多项运行时改进，包括 Codex / Antigravity 订阅额度读取与定时刷新、群聊会话恢复与用量统计、群聊手动上下文压缩、直连群聊讨论与主持人选择器、长对话切换性能优化，以及桌面端与 Web 端菜单动效与 `prefers-reduced-motion` 适配。

## custom.5 的变更

群聊右侧的 Antigravity 成员卡片现在会在收起模型选择器后分别显示模型名称与思考强度。例如，选择 `gemini-4-hydrogen` 的 `high` 档后，卡片显示 `gemini-4-hydrogen · high`。旧配置在打开时也按这个格式显示。点击“保存”后，Maestro 保留厂商的完整模型 ID，并清除旧配置中重复保存的强度。

成员卡片使用当前本机或 SSH 主机的模型目录。目录中没有的自定义模型 ID 按原文显示，切换主机时各自的目录独立刷新。

## custom.4 的变更

- **Codex 快速模式（Fast Mode / `service_tier="fast"`）全链路支持**：覆盖单聊（宽屏/窄屏）、排队消息编辑、群聊主持人与成员配置、智能体新建/编辑/全局配置、Auto Run、Cue、Web Server 与外置 CLI；基于本地/SSH 模型目录动态校验快速模式能力，按规范 TOML 覆写下发并清理冲突参数。
- **统一模型与思考强度选择器主题化与流畅滑块动画**：将模型选择卡片全面接入 Maestro 全部 20 套明/暗内置主题色系，消除硬编码蓝紫/纯白色并自动维持文字与控件对比度；思考强度滑块新增 Pointer Events 跟手拖拽与缓动吸附动画，同时保留键盘无障碍导航。
- **Antigravity 模型名称与思考强度智能拆分**：新增 `agents:getAntigravityModelCatalog` 双列解析与本地/SSH 隔离缓存；单聊输入栏、排队编辑、群聊成员侧栏、快捷弹窗、智能体配置与 Auto Run 弹窗均去重展示纯基础模型 ID，滑块随所选模型动态过滤可用思考强度并在切换模型时自动就近保守吸附；底层原子落盘完整厂商模型 ID 并抑制冲突 `--effort`，同步补齐外置 CLI 参数去重与 Cue/Auto Run 通用强度映射，旧会话打开无损回显且零写入兼容。

## custom.3 的变更

- 修复点击“新建群聊”时因 `ReferenceError: _msrHostRef is not defined` 显示“应用程序错误”的问题。创建与编辑弹窗均已补充回归测试，覆盖空闲派发开关和初始成员选择区。
- 统一“安全与自动审核”设置页与 Maestro 原生设置的布局。移除面板和目录行的外框与卡片底色，开关采用无框轨道。20 套内置配色均通过文字对比度校验（至少 4.5∶1）。

## custom.2 的变更

- 自动审核增加统一的路径策略、安全网关与高风险确认。单聊、群聊和外置 CLI 使用同一套有效目录，设置页支持选择文件夹和添加实际桌面。
- 非系统盘根作为全局可写范围时，Codex 和 Antigravity 在每轮启动前展开安全的顶层子目录，排除活动存储、系统卷目录及不安全的联接点。盘根散文件不在这组附加目录中。
- Windows 上的 DeepSeek Harness / DSH GPT 默认保留 `workspace-write`。用户在设置中主动放宽后，进程以 `danger-full-access` 运行。此时系统、凭据与 Maestro 存储的红线依赖 Maestro 规则及提示词，Windows 厂商沙箱不再提供磁盘或终端隔离。
- 恢复自定义存储位置下的既有会话与工作目录，修复窄窗口输入工具栏重叠。保留汉化、SolidWorks MCP、Keil、DeepSeek Harness，以及本地 DeepSeek 主持人 `--patch moderator`。
- 已验收运行时共 8 套 511 项，506 通过、0 失败、5 项真实厂商 CLI 测试跳过。公开版另外运行了脚本与测试夹具回归，并在模拟 Windows 安装目录验证默认安装、显式目录、存储红线和失败回滚。

## 从公开基线重建与校验

本项目从上游 Maestro `v1.0.4` 派生。custom.2 至 custom.6 验收时读取的前序定制基线 SHA-256 为 `b914d228e93bbc7cb445034079fafd54ba7c0bebb636bfb847e92bab1aa0d1cd`。公开的 custom.1 附件整体摘要不同，其 `node_modules` 目录元数据与 347,092,543 字节保留区已核实一致，保留区 SHA-256 为 `d1778013f1e0cb9dfedadf85bfa5a17d8aeda91c261edb4416fd664bd00ecdce`。构建器从基线保留这部分数据，归档内的 `dist/` 和 `package.json` 则由本标签的 `work/` 生成。

在本标签的仓库根目录运行。先下载旧版公开 ASAR 并校验其完整 SHA-256，再进行构建。`@electron/asar` 是离线回读校验用的开发依赖。

```powershell
gh release download v1.0.4-custom.1 -R guoguo0228/maestro-1.0.4-custom --pattern app.asar --output .\custom.1-baseline.asar
node .\scripts\build_release_asar.js --source .\custom.1-baseline.asar --expected-source-prefix 8e871dd76d019ea72396544626e2e2186655de48382b32999645f30c4009cf13 --work .\work --output .\release-build\app.asar
npm install --no-save --package-lock=false @electron/asar@4.3.4
node .\scripts\verify_release_asar.js --target .\release-build\app.asar --baseline .\custom.1-baseline.asar --work .\work --allow-dist-changes
node .\scripts\stage-external-cli.js --source .\work --out .\release-build\external-cli
node .\scripts\preflight-external-cli.js --source .\work --resources .\release-build\external-cli\resources
Get-FileHash -Algorithm SHA256 .\release-build\app.asar
```

三份外置提示词位于 `work/prompts/core/`。Git 标签中的助手位于 `release/Install-Candidate.cjs`，正式 ZIP 已将它与提示词、外置 CLI 和本版校验清单放在所需位置。`release/manifest.json` 及旧 PowerShell 安装脚本属于前序发布流程。[上版说明](https://github.com/guoguo0228/maestro-1.0.4-custom/tree/v1.0.4-custom.2)

## custom.1 开始提供的基础功能：相对原版 Maestro `v1.0.4` 的新增与增强功能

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

### 1. custom.1 相对官方 `v1.0.4` `app.asar` 的差异文件（共 `13` 个新增、`9` 个修改、`0` 个删除）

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
