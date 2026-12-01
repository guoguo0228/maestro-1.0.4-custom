# Windows 本地托管启动后端的选择

**建议本次发布保留 A。** 四个厂商 CLI 的本地托管启动继续在派发前拒绝。B 可以单独承载输入、依赖和文件权限都由 Maestro 控制的负载。C 会改变产品向用户承诺的保护范围，须单独决策。本文只讨论本地托管入口，SSH 的授权由远端决定，手工终端按自己的权限运行。

## 能据此作出决定的实测

| 已有记录 | 实测范围及结果 |
|---|---|
| 工作副本启动门禁 | 普通 Node 执行 `maestro-cli send`，四个厂商各测 standard、readonly、full，12/12 退出码为 1，候选程序均未启动。桌面同样 12/12 拒绝，派发记录为 0。Cue、跨智能体、群聊标准与只读合计 16 个用例被拒绝。桌面及委派路径使用真实策略和测试接收端。 |
| Windows 10.0.26300 x64，零能力 AppContainer + Job Object + 宿主代理 | 受控子进程、孙进程和本地 stdio MCP 测试服务均核验了自己的令牌。它们就绪后宿主才创建 `.env`。六种目录条件覆盖 owner/SYSTEM、Users 低/中完整性、Authenticated Users 与 Everyone 可写、两个默认继承目录。在 standard 与 readonly 下，对普通文件和新建 `.env` 的 **144/144 次直接读写**均返回 Win32 错误 5。代理允许普通文件按模式访问，并拒绝 `.env`。六次取消、六次超时均将 Job 内进程从 3 个清至 0。MCP 服务和文件为合成数据，Windows 令牌、文件访问和进程终止均为真实执行。 |
| 两组包组读取授权对照 | 宿主目录向 `ALL APPLICATION PACKAGES` 授读权时，三个进程在两种模式下都能直接读到新建 `.env`，直接写入仍被拒绝。只读能约束写入，但敏感内容的保密性已失效。更早的受限令牌加代理实验在普通 Users 可读目录即出现直接读取。 |
| 真实可启动负载的边界 | 系统 `cmd.exe` 和 Node 内联程序都成功操作 scratch。Node 读取了 scratch 中的原始文件字节，但加载本地模块时对卷根的 `lstat` 返回 `EPERM`，外部模块也未能加载。继承 ACL 的合成独立 EXE 创建了进程，12 秒内未提交完成标记，根因未定。四个厂商的真实认证、联网、恢复会话及第三方 MCP 工具链均未在此容器中验收。 |

原始记录可在验收机的临时目录中按下列文件名与 SHA-256 核对。仓内另保留了较早的受限令牌记录。[受限令牌结果](./windows-isolation-result.json)

| 相对验收机 `%TEMP%` 的文件名 | SHA-256 |
|---|---|
| `maestro-appc-473458636a31-evidence.json` | `3f567665a6eb6275b0ceaf5edbba86b30d0f8207b07ef7d07822113e28a071a2` |
| `maestro-broker-proof-94605a8a4b5c/result.json` | `ddee9de605044a0c60fb51c4588de64c0a1f4ab7239ee16bf3218e83f36f68b4` |
| `maestro-22b-audit-9456df7466-results.json` | `f2a780351d65eb5bfa0539756524c0699b696ef5178b1945ce8b37d5da4e02ad` |

## 三种方案的保护范围

| 方案 | 能执行的约束 | 动态文件、后代和 MCP 的边界 |
|---|---|---|
| A · 保持全部拒绝 | Maestro 在创建本地托管进程前返回失败。适用于 standard、readonly、full，以及恢复、转发和非交互发起的同类请求。 | 此次启动没有子孙进程或本地 MCP，因而不会借此读到后来创建的 `.env`，与目录是否允许包组读取无关。用户自己启动的进程、现有远端会话不在此门禁范围内。代价是四个本地 CLI 均不可用。 |
| B · AppContainer 加宿主代理，仅限受控负载 | 负载只持有经筛选的通信句柄，代理按实际访问时的策略处理文件，普通文件按 standard/readonly 放行。固定子孙进程、合成 MCP、取消和超时已有上述原生证据。 | 宿主工作区的可访问性由 Windows 对每次打开文件的权限检查决定。包组可读的宿主文件仍可直读，过滤镜像或一次启动前扫描都不能覆盖后来创建、移动或重新授权的文件。适用范围限于能持续保证宿主资源对该负载不可直达的部署。未知 ACL、外置 MCP、非受控后代或无法约束的凭据访问均应拒绝。 |
| C · 每个厂商单独选择厂商沙箱、Guardian 审查及宿主 fsGuard | 四个开关各自默认关闭。用户显式选择后，厂商按自己的沙箱处理已支持的操作，Guardian 审查收到的请求，fsGuard 审查经 Maestro 文件 IPC 发起的操作。审查记录可追溯。 | 厂商工具自己打开文件、委派给后代或启动本地 MCP 时，操作可能不经过两层宿主审查。对新建 `.env`、包组已可读的文件及凭据目录，没有统一的 OS 级动态拒绝证明。ACL 对照是 B 的实测，C 的四个厂商未做同等验收。 |

若考虑 C，开关旁、启动前和审计中均应显示实际保护等级。建议文案为「仅启用厂商沙箱与 Maestro 审查。子进程和本地 MCP 可能直接访问宿主文件，包括启动后新建的敏感文件。此模式不提供操作系统级动态红线保护。」授权应绑定厂商和本次选择的等级。切换厂商、恢复或委派时重新核对。严格隔离请求、缺少授权、厂商沙箱未就绪或所需中继不可用时维持拒绝。不得把较低等级登记为 `filesystemBoundary: true`。会关闭厂商沙箱的 full 模式不符合 C 的定义。

## 四个 CLI 的适用性

| CLI | A · 当前 | B · 受控负载 | C · 可能支持的范围及前提 |
|---|---|---|---|
| Codex | 新会话和恢复均拒绝。 | 原生启动能力尚未覆盖 Codex 可执行文件及依赖、`CODEX_HOME`、认证与会话写入。临时 profile 中的探针结果无法替代这些验收。 | 候选。分别验收交互与批处理、Windows 沙箱就绪、工作区范围、恢复及 MCP。厂商只读模式须独立验证。工具审批或沙箱就绪本身不能证明动态红线。 |
| Claude Code | API、交互托管入口均维持拒绝。 | API 模式需要可用的权限中继。订阅交互模式还依赖 `maestro-p`、PTY 与 Claude 子进程。两者均有认证及 `CLAUDE_CONFIG_DIR` 状态依赖，现有受控负载没有覆盖。 | API standard 可以从已接入的权限请求开始验收。交互路径需单独验证沙箱和中继覆盖，中继缺失时拒绝。单次权限提示不覆盖进程树里所有文件操作。 |
| DeepSeek Harness | 本地 headless 新会话及恢复均拒绝。 | `run.mjs` 要从 Harness 安装位置解析 `@deepseek-ai/dsh-headless`，还要访问 `DSH_HOME` 的配置与状态。受控 Node 内联执行没有验证此依赖链。 | 候选只覆盖厂商声明并实测的模式。Windows standard 将授权工作区限于 cwd，不能承诺额外目录。read-only 及第三方工具另验。当前没有禁用全部工具的接口。 |
| Antigravity | 本地托管入口均维持拒绝。 | `agy` 可执行文件、登录及会话状态、工具运行时和取消整棵进程树仍需成套验收。容器内的 MCP 替身不能代表厂商工具。 | `--mode auto --sandbox` 已通过空提示词参数实验。headless print 缺少逐工具审批，ACP 初始化只证明协议握手。原生只读能力不足，readonly 继续拒绝。standard 须通过实际厂商沙箱验收才有启用依据。 |

## 工程范围与工作量

以下为人日估算，按一名熟悉现有入口的工程师、一个 Windows 构建和一次回归估算。四厂商的登录、供应商升级兼容和真实账户验收需另排期。以下路径以项目根为基准。

| 方案 | 可能涉及的文件 | 预计投入与交付边界 |
|---|---|---|
| A | 生产文件零改动。回归关注 `work/dist/main/utils/agent-args.js`、`work/dist/main/ipc/handlers/process/handle-spawn.js`、`work/dist/cli/maestro-cli.js` 和 `staging_security/guardian/test/`。 | **0.5–1 人日**复核拒绝和用户提示。以候选进程未启动、派发为零验收。 |
| B | 在 `work/dist/main/security/` 增加原生启动器与宿主代理，用 `runtime.js` 提供绑定到本次请求的 `prepareSecurityLaunch`。修改 `security/guardian/agent-launch-adapter.js`（相对 `work/dist/main/`）区分受控负载。沿共同入口接入并验证实际派发、退出和进程树清理。 | **8–15 人日**，限一个固定负载，包括部署依赖、代理协议、权限与生命周期验收。包组可读目录的持续隔离、四个通用 CLI 适配均不计入。解决前不对普通宿主工作区宣称强隔离。 |
| C | 在 `work/dist/main/security/policy/path-boundary.js` 和 `maestro-adapter/security-ipc-handlers.js`（后者相对 `work/dist/main/security/`）持久化逐厂商授权。通过 `work/dist/main/preload.js`、`work/dist/renderer/assets/security-review-ui.mjs` 展示并撤销授权。调整 `runtime.js`、`guardian/agent-launch-adapter.js`、`maestro-adapter/security-relay-bridge.js`、`maestro-adapter/fs-guard-wrapper.js` 和 `guardian/review-gateway.js`（均相对 `work/dist/main/security/`），记录实际审查覆盖与等级。 | **4–7 人日**完成权限模型、UI、审计和入口契约，**每个厂商另 2–4 人日**做启动、恢复、工具、后代与 MCP 验收，共 **12–23 人日**。厂商不能满足其声明等级时，该项继续关闭。 |

B 或 C 若进入实施，桌面、群聊、Cue、跨智能体、外置 CLI 五个入口都要按相同的等级分流。对应文件为 `work/dist/main/ipc/handlers/process/handle-spawn.js`、`work/dist/main/group-chat/group-chat-router.js`、`work/dist/main/cue/cue-spawn-builder.js`、`work/dist/main/cross-agent/cross-agent-router.js` 和 `work/dist/cli/maestro-cli.js`。独立 CLI 通过普通 Node 验收。桌面与委派路径覆盖取消、恢复以及未选择后端时派发为零的情形。

**本次发布建议继续使用 A。** 需要提供受控离线工具时，按 B 为单一工作负载独立验收。只有产品明确接受较低保护等级、用户能逐厂商辨认并撤销授权时，才将 C 列入实现计划。
