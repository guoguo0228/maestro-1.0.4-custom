# 方案 C（逐智能体显式启用厂商沙箱与 Maestro 审查）立项设计章程

> **定位声明**：本文档仅作为 **第 2.2b 步之后的独立后续版本立项草案**，依据 [launch-backend-options.md](./launch-backend-options.md) 的实测证据与现网 [agent-launch-adapter.js](../../work/dist/main/security/guardian/agent-launch-adapter.js)、[handle-spawn.js](../../work/dist/main/ipc/handlers/process/handle-spawn.js) 等模块契约编写。**当前发布继续严格执行方案 A（四个厂商 CLI 本地托管启动一律在派发前拒绝），本立项不解除当前版本的 A 门禁，也不替代方案 B 对受控负载的操作系统级隔离承诺。**

---

## 1. 背景、实测基线与立项前提

根据 `launch-backend-options.md` 已冻结的原生实测结论：

1. **受限令牌与 AppContainer 均无法对普通历史工作区保证启动后新建敏感文件的保密性**：
   - 在 Windows 10.0.26300 x64 下，零能力 AppContainer + Job Object + 宿主代理在 6 种目录 ACL（owner/SYSTEM、Users 低/中完整性、Authenticated Users、Everyone 与默认继承目录）中取得了 **144/144** 次对直接读写新建 `.env` 的 Win32 Error 5 阻断（`maestro-appc-473458636a31-evidence.json`）；
   - 但对照组表明，一旦工作区向 `ALL APPLICATION PACKAGES`（AppContainer）或普通 `BUILTIN\Users`（受限令牌）授予读权限，子进程、孙进程与本地 MCP 服务仍可直接绕过宿主代理读取启动后才新建的 `.env`。
2. **四厂商通用 CLI 无法直接纳入强受限零能力容器**：Claude Code、Codex、DeepSeek Harness（DSH）、Antigravity 分别依赖用户凭据目录、`CODEX_HOME`/`CLAUDE_CONFIG_DIR`/`DSH_HOME`、局部包解析（如 `@deepseek-ai/dsh-headless`）与外部 MCP 工具链，未在强容器下通过完整可运行验收。
3. **当前默认策略（A）代价**：四个智能体 CLI 在本地托管模式下均以 `0` 派发返回拒绝（`maestro-cli send` `12/12`、`process:spawn` `12/12`、Cue/跨智能体/群聊 `16/16`），仅保留 SSH 远端与手工终端，本立项评估如何在**不向用户做虚假强隔离承诺**的前提下，按产品明确许可引入可选的方案 C。

**立项刚性前提**：产品方必须明确接受「C 属于较低保护等级（Best-Effort 厂商沙箱 + Maestro 宿主审查），无法提供系统级动态红线保证」，并通过独立 UI 开关、启动前确认与可追溯审计向用户充分揭示风险；否则本立项不得进入排期。

---

## 2. 保护等级模型与 `filesystemBoundary` 边界区分

### 2.1 `protectionLevel` 枚举模型

在策略、启动计划、审查上下文与审计日志中引入统一字段 `protectionLevel`（不得复用或混淆布尔值 `filesystemBoundary`）：

| `protectionLevel` 取值 | 对应方案 | 含义与适用边界 | `guards.filesystemBoundary` |
|---|---|---|---|
| `none_blocked` | **A（默认/当前发布）** | 本地托管派发门禁直接拒绝，不创建任何智能体或 MCP 子进程 | `false` |
| `host_isolated` | **B（受控负载专用）** | 原生容器/受限宿主代理且工作区对负载不可直达，经原生与生命期完整验收的单一固定负载 | 仅验收通过的受控负载可置 `true` |
| `provider_sandbox` | **C（本立项范围）** | 用户逐厂商显式启用；使用厂商自身沙箱（非 `full`）+ Maestro Guardian 审查 + 宿主 `fsGuard` | **必须恒为 `false`，严禁置 `true`** |
| `unprotected_user_full` | 显式绕过 | 使用 `full` / YOLO / `--dangerously-*` 跳过厂商沙箱，**不属于 C** | `false` |
| `remote_ssh` | SSH 远端 | 授权边界与进程运行位于远端主机，由 SSH 目标侧控制 | 本地 `false`（走 `remoteFilesystemBoundary` 独立链路） |

### 2.2 与 `filesystemBoundary` 的强制隔离契约

1. **绝不伪造 `filesystemBoundary: true`**：
   - 在现网 `handle-spawn.js`（`execution?.guards?.filesystemBoundary !== true`）与 `agent-launch-adapter.js` 中，`filesystemBoundary: true` 严格代表“启动端已证明子进程、后代及 MCP 均受宿主目录红线物理/唯一入口约束”。
   - 方案 C 中厂商工具自建文件访问、未知子进程派发与第三方本地 MCP **均可能不经过 Maestro**，因此 C 在运行时和日志中必须永远保持 `filesystemBoundary: false`。
   - 统一入口必须显式区分两条校验路径：请求「严格隔离（Strict Isolation）」或未授权 C 时，必须因 `filesystemBoundary !== true` 继续执行 A 类拒绝；只有显式满足 C 全部前提且未要求严格隔离时，才允许进入 `provider_sandbox` 放行分支。
2. **中继宿主上下文标志收敛**：
   - 当前 [security-relay-bridge.js](../../work/dist/main/security/maestro-adapter/security-relay-bridge.js) 默认使用 `sessionCtx.toolBoundaryEnforced ?? true`、`sessionCtx.descendantsGuarded ?? true`、`sessionCtx.networkBoundaryEnforced ?? true`。
   - 落地 C 时必须取消对上述布尔值的隐式 `true` 默认兜底：当 `protectionLevel === 'provider_sandbox'` 时，仅能就**实际已接入且受宿主/已验中继控制的能力**置位（如纯 IPC `fsGuard` 文件通道），对于进程树后代与外部 MCP 必须明确标记为 `false` / `partial`，防止下游网关错误视同全树受控。

---

## 3. 逐厂商显式授权模型

### 3.1 策略持久化结构（默认全关）

在 `security-policy.json`（由 [path-boundary.js](../../work/dist/main/security/policy/path-boundary.js) 的 `normalizePolicy` / `loadSecurityPolicy` / `saveSecurityPolicy` 规范化管理）中新增受严格白名单校验的 `providerSandboxConsents` 节点：

- 仅允许受审厂商键：`claude-code`、`codex`、`deepseek-harness`、`antigravity`；
- **出厂默认值全部关闭**：`enabled: false`，`allowedModes: []`；
- **严禁提供“全局一键开启全部厂商”开关或隐式跟随开关**：每一个厂商的开启、降级或撤销必须单独持久化并写审计日志；
- **独立记录字段**：
  - `enabled`（boolean，默认 `false`）
  - `protectionLevel`（固定 `'provider_sandbox'`）
  - `allowedModes`（子集限定：只允许 `'standard'`，或经独立验证确认的厂商 `'readonly'`）
  - `acknowledgedNoticeVersion` & `acknowledgedAt`（确认已知悉「无 OS 级动态红线保护」告知的摘要与时间戳）
  - `requireConfirmOnResumeAndDelegation`（默认 `true`，强制重确认开关不可设为隐式全跳过）

### 3.2 `full` 模式与严格隔离请求明确排除

- 任何包含 `permissionMode === 'full'`、`yoloMode === true`，或通过 `customArgs` / `baseArgs` 注入 `--dangerously-bypass-approvals-and-sandbox`、`--dangerously-skip-permissions` 的启动，**完全不属于方案 C**。即使该厂商开启了 C 开关，`full` 模式仍禁止归入 C 授权范围，并由 `stripConflictingSecurityCustomArgs` 继续拦截冲突参数。
- 任何携带严格隔离诉求的调用（或要求 `filesystemBoundary: true` 的受控工作流）**不得降级落入 C**，继续维持拒绝。

### 3.3 状态切换与重确认机制

即使某厂商已处于 `enabled: true`，在以下 4 类边界切换时**必须重新核对并要求重新确认授权**，不得凭旧状态静默放行：

1. **切换智能体厂商**：会话变更 `toolType`、群聊更换主持人、或从 A 厂商切换至 B 厂商时，仅核验新厂商自身授权状态与就绪前提；
2. **恢复既有会话（`resume` / `agentSessionId`）**：恢复历史会话时必须按当前最新 `security-policy.json` 重验授权与厂商沙箱状态，同时展示「恢复后可能延续原有会话上下文与工具历史」的风险重确认（若用户在期间已关闭 C 开关或沙箱失活，立即阻断恢复）；
3. **跨上下文委派（群聊 / Cue / Cross-Agent `@mention`）**：
   - 群聊主持人切换启用 `allowModeratorDirectEdits` 不得自动等同于已允许委派参与者在本地运行（主持人与每个被 `@` 的参与者各自按其厂商核验 C 授权）；
   - 非交互后台入口（`Cue` / `Cross-Agent` / `maestro-cli send`）若缺少针对目标厂商和当前动作的已持久化有效授权，或无法弹窗取得必需的重确认，**一律 Fail-Closed 拒绝且零派发**；
4. **策略重存与撤权**：用户在设置页关闭某厂商开关或修改关键红线/工作区配置后，后续所有新启动、恢复与委派立即按最新配置重新拦截。

---

## 4. 自动审核系统（Gateway / Guardian / ExecPolicy / Audit）的适配改造

### 4.1 审计日志必须完整标明保护等级与覆盖盲区

所有在 C 下产生的审计条目（经 [audit-log.js](../../work/dist/main/security/policy/audit-log.js)、[review-gateway.js](../../work/dist/main/security/guardian/review-gateway.js)、[security-relay-bridge.js](../../work/dist/main/security/maestro-adapter/security-relay-bridge.js) 与 [fs-guard-wrapper.js](../../work/dist/main/security/maestro-adapter/fs-guard-wrapper.js) 写入）除既有字段外，必须强制补充：

- `protectionLevel: 'provider_sandbox'`
- `filesystemBoundary: false`
- `providerAgentId`（明确具体厂商 ID）
- `coverageScope`（结构化说明本次判决仅覆盖的范围：例如 `['maestro_fs_ipc']` 或 `['relay_tool_hook', 'guardian_review']`，以及明确标注 `unverifiedLocalChildAndMcpBypassPossible: true`）

### 4.2 更保守的自动放行规则

在 `review-gateway.js` 及关联策略引擎收到 `ctx.protectionLevel === 'provider_sandbox'`（`ctx.filesystemBoundary !== true`）时，收敛自动放行阈值：

1. **缩小 `boundary` 与 `execpolicy` 静默直放范围**：
   - `WRITE` 类与含模糊命令片段、环境变量读写、文件重定向、通配符或外部 URL 传参的请求，不再仅凭宽泛目录匹配就给出静默 `allow`，优先升格为 `ask`（需人工点击确认）或交由无工具 Guardian 从严复审；
   - 只有确定位于工作区、不触碰 `protectedName` / 敏感文件名且语义单义的纯只读工具或精确匹配的受控只读指令，才允许走低风险规则直放。
2. **禁止 Guardian 对盲区做乐观背书**：Guardian 系统提示词与 `guardian-reviewer.js` 规则须获知当前处于“无 OS 级动态红线保证”的 C 降级环境；当证据不足以排除间接读取新建敏感文件或外部 MCP 旁路时，倾向返回 `ask` 或 `deny`。
3. **严格维持既有 Fail-Closed 红线**：
   - 压缩操作遇到 `.env`、凭据文件或符号链接仍整包拒绝（不改既有降级过滤约定）；
   - 审计写入失败、Guardian 超时/解析异常、中继断连、厂商沙箱未就绪时，一律返回拒绝或退回未批准错误。

---

## 5. 强制界面提示与文案规范

以下 **3 处界面位置** 必须同步落地清晰、不可静默折叠的保护等级提示文案：

| 展示位置 | 所属文件锚点 | 强制展示文案与信息要点 |
|---|---|---|
| **1. 设置页开关旁** | `SettingsModal` 安全页签 · [security-review-ui.mjs](../../work/dist/renderer/assets/security-review-ui.mjs) | 紧邻每个厂商独立开关展示警示框：<br>**「仅启用厂商沙箱与 Maestro 审查。子进程和本地 MCP 可能直接访问宿主文件，包括启动后新建的敏感文件。此模式不提供操作系统级动态红线保护。」**<br>同时附注：「仅适用于该厂商的非 `full` 受限模式；默认关闭，可随时撤销；不包含 Antigravity 的 `readonly`。」 |
| **2. 启动前 / 切换 / 恢复 / 委派确认弹框** | `security-review-ui.mjs` · 审批与启动确认框 | 每次开启后首次启动，或切换厂商、恢复会话、跨上下文委派重确认时提示：<br>**「即将以【厂商沙箱（非强隔离）】模式启动/恢复 `{{agentName}}`（模式：`{{permissionMode}}`）。该模式依赖厂商自身沙箱及 Maestro 权限审查，无法在系统层面阻断子进程或本地 MCP 直接读取启动后新建的 `.env` 等敏感文件。是否继续？」** |
| **3. 审计记录与详情视图** | `security:getAuditLog` · `security-review-ui.mjs` 审计面板 | 每条在 C 模式下记录的日志行均展示醒目标签：<br>**`[非 OS 级红线 · 厂商沙箱 (provider_sandbox)]`**，详情面板明确标注 `filesystemBoundary: false` 及 `实际审查覆盖：仅经过 Maestro fsGuard / 权限中继的请求，不含旁路直访`。 |

---

## 6. 分厂商验收顺序与逐家验收清单

> **顺序原则**：按“中继钩子完备度高 → 沙箱能力已探明但须补齐真实状态 → 存在工具/目录制约 → 只读能力明确缺失”推进。任何一家未全项通过当前清单时，其开关保持物理锁定/关闭，不影响此前已验收厂商。

### 阶段 0：公共模型与基础设施先决（前置验收，4–7 人日）

- [ ] 四厂商开关默认全关时，桌面 / 群聊 / Cue / 跨智能体 / `maestro-cli send` 行为与 A 完全一致（0 派发，返回可读拒绝说明）。
- [ ] C 开关开启后，`guards.filesystemBoundary` 仍恒为 `false`；审计日志真实写入 `protectionLevel: 'provider_sandbox'`、`filesystemBoundary: false` 与 `coverageScope`。
- [ ] `full` / YOLO / `--dangerously-*` 全部保持排除或剔除，严格隔离请求继续拒绝。
- [ ] 切换厂商、会话恢复（`resume`）、跨上下文委派与撤销开关的重确认流程端到端可验且无遗留内存授权。

### 第 1 顺位：Claude Code（优先验收 API `standard` 模式，再另验交互路径，2–4 人日）

- [ ] **API `standard`**：实测 `--permission-prompt-tool mcp__maestro_permissions__approve` + `--strict-mcp-config` 权限中继全链路可用（工具拦截、Guardian/弹窗审批、一次性账本核销、退出清理）。
- [ ] **中继缺失/异常阻断**：人为阻断或超时中继通信时，必须 Fail-Closed 拒绝启动或拦截执行，不得无中继裸跑。
- [ ] **模式与边界约束**：核验 `--permission-mode plan`（`readonly`）与工作区 `--add-dir`、恢复 `--resume`、`CLAUDE_CONFIG_DIR` 与认证可用性；明确记录单次权限提示不覆盖未走中继的后代进程与第三方工具。
- [ ] **订阅交互模式**：`maestro-p` + PTY + Claude 子进程路径单独排期实测沙箱与中继覆盖，未验证完成前不得随 API `standard` 一并启用。

### 第 2 顺位：Codex（2–4 人日）

- [ ] **真实运行时探针与执行**：使用本机真实 `codex.exe` 与真实 `CODEX_HOME` 账号配置（而非空白临时目录桩），分别实测交互与 `exec --json --skip-git-repo-check` 批处理模式。
- [ ] **Windows 沙箱与 `standard` 验收**：验证 `--approve-for-me`、额外 `--add-dir` 在 `resume` 前顺序（含含空格路径）、`execpolicy` 静态规则与 Guardian 审查交互，及本地 MCP 加载行为。
- [ ] **`readonly` 单独验证**：实测 `-s read-only -c approval_policy="never"` 在真实 Windows 沙箱未就绪时必须拒绝启动，沙箱就绪状态下确实阻止目标文件写入；明确在 UI/日志中记录工具审批或探针就绪不等于动态 `.env` 保密保护。

### 第 3 顺位：DeepSeek Harness（DSH）（2–4 人日）

- [ ] **依赖闭包与声明模式**：实测发布环境下 `run.mjs` / `@deepseek-ai/dsh-headless` 解析与 `DSH_HOME` 账户/配置读取；仅允许厂商声明且通过实机验证的模式。
- [ ] **Windows 目录范围限制**：实测 Windows `standard` 下仅授权 `cwd`（不承诺额外 `--add-dir` 目录写入沙箱）；验证 `readonly`（`--permission-mode read-only --approval-policy never`）实际阻写表现。
- [ ] **第三方工具与无工具禁区保持**：实测内置与外置工具行为及进程终止清理；保留 `supportsNoTools: false`，严禁 DSH 充当 Guardian 无工具审核代理。

### 第 4 项特例：Antigravity（`readonly` 继续明确拒绝，2–4 人日）

- [ ] **`readonly` 明确保持拒绝**：依据现网实测（`supportsReadOnlyMode: false`、`supportsNoTools: false`、`readOnlyCliEnforced: false`），方案 C 中 **`antigravity` 的 `readonly` 模式必须继续一律拒绝，UI 明确标示不可启用**。
- [ ] **`standard` 独立准入门槛**：仅评估批处理 `--mode auto --sandbox`（及若后续验证通过的 `acp --stdio --sandbox`）；必须完成真实账户登录、沙箱对工作区外写入实际拦截、`--print-timeout` 超时回收整个进程树、恢复 `--conversation` 实机验收。
- [ ] **无逐工具回调降级约束**：由于 Antigravity headless print 不提供逐工具 MCP/Relay 审批回调，在未取得受信任逐工具代理前，启动前确认为必选且网关保守边界不得放宽；未完检验前开关继续保持锁定关闭。

---

## 7. 修改范围、工作量估算与风险边界

### 7.1 可能涉及的文件与模块

- **策略与运行时**：[path-boundary.js](../../work/dist/main/security/policy/path-boundary.js)、[audit-log.js](../../work/dist/main/security/policy/audit-log.js)、[runtime.js](../../work/dist/main/security/runtime.js)、[index.js](../../work/dist/main/security/index.js)
- **网关、沙箱与适配器**：[review-gateway.js](../../work/dist/main/security/guardian/review-gateway.js)、[agent-launch-adapter.js](../../work/dist/main/security/guardian/agent-launch-adapter.js)、[security-ipc-handlers.js](../../work/dist/main/security/maestro-adapter/security-ipc-handlers.js)、[security-relay-bridge.js](../../work/dist/main/security/maestro-adapter/security-relay-bridge.js)、[fs-guard-wrapper.js](../../work/dist/main/security/maestro-adapter/fs-guard-wrapper.js)
- **5 条统一启动/路由入口**：[handle-spawn.js](../../work/dist/main/ipc/handlers/process/handle-spawn.js)、[group-chat-router.js](../../work/dist/main/group-chat/group-chat-router.js)、[cue-spawn-builder.js](../../work/dist/main/cue/cue-spawn-builder.js)、[cross-agent-router.js](../../work/dist/main/cross-agent/cross-agent-router.js)、[maestro-cli.js](../../work/dist/cli/maestro-cli.js)
- **Preload 与渲染层 UI**：[preload.js](../../work/dist/main/preload.js)、[security-review-ui.mjs](../../work/dist/renderer/assets/security-review-ui.mjs)、`SettingsModal-CC6gkmfW.js`、`index-Bvvul4zH.js`
- **专项回归测试**：`staging_security/policy/test/`、`staging_security/guardian/test/`、`staging_security/maestro-adapter/test/`

### 7.2 工作量估算（总计 **12–23 人日**）

按 **1 名熟悉上述 5 条入口的工程师 + 1 套 Windows 构建环境 + 1 轮全量回归** 估算（四厂商真实账号体系、登录状态切换与厂商 CLI 版本升级兼容另排期）：

| 阶段 | 工作内容 | 预计投入 |
|---|---|---:|
| 阶段 0 | `protectionLevel` 模型、逐厂商开关持久化与重确认、网关保守放行与审计覆盖标注、3 处 UI 文案、5 条入口分流及撤销/测试 | **4–7 人日** |
| 阶段 1 | Claude Code 验收（API `standard` 与中继先验、交互路径另验） | **2–4 人日** |
| 阶段 2 | Codex 验收（交互/批处理、Windows 沙箱、只读与 MCP） | **2–4 人日** |
| 阶段 3 | DeepSeek Harness 验收（依赖闭包、cwd 局限、`readonly` 与工具表现） | **2–4 人日** |
| 阶段 4 | Antigravity 验收（保持 `readonly` 拒绝；单独验证 `standard` 沙箱、超时清理与恢复） | **2–4 人日** |
| **合计** | **阶段 0 + 四厂商逐家验收** | **12–23 人日** |

### 7.3 核心风险与显式“不做”清单（Non-Goals）

**主要风险**：
1. **安全心智落差**：用户打开开关后误以为“已受 Maestro 全盘保护”，在含敏感 `.env` 或开放 ACL 的目录下执行未知仓库或外部 MCP 导致数据泄露；
2. **厂商行为漂移**：厂商 CLI 静默升级改变默认权限、跳过 `--sandbox` 或变更内部子进程启动方式，导致历史验收结论失效；
3. **跨入口状态裂痕**：独立 `maestro-cli`、后台 `Cue` 或群聊参与者漏做授权/重确认检查而偷跑；
4. **遗留权限膨胀**：切换厂商或 `resume` 旧会话时，意外继承上一轮权限设定。

**本立项明确不做的范围（Non-Goals）**：
1. **不改造 Windows 系统目录 ACL、不安装内核/文件系统过滤驱动或全局用户态 API Hook DLL**；
2. **不支持 `full` / YOLO / `--dangerously-*` 免沙箱绕过模式进入 C**；
3. **不支持 Antigravity `readonly` 模式**（继续强制拒绝）；
4. **不将未经逐家实机测试的交互式/外置 MCP 旁路默认放开**，亦不破坏或削弱方案 A/B 既有硬红线与 `filesystemBoundary` 强隔离边界定义。
