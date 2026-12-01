# Maestro Security Policy — Module A

纯 CommonJS 的目录边界、工具分级、一次性审批账本与原子审计日志。  
不依赖 Electron，主进程、`maestro-cli` 与 `node:test` 可直接 `require`。

## 文件

| 文件 | 职责 |
|---|---|
| `atomic-write.js` | 原子替换、Windows EPERM/EBUSY/EACCES 退避重试、`wx` 临时文件、PID 文件锁 |
| `audit-log.js` | 滚动 JSONL 审计日志（64 KiB/条、5,000 条、4 MiB），追加/读取/清空/压缩 |
| `path-boundary.js` | `D:\` + Desktop 工作区、硬红线、软保护、物理路径解析、junction/8.3/大小写防绕过、自动审核配置持久化 |
| `tool-classifier.js` | 文件/命令/网络/MCP 工具分级，参数敏感升级，未知工具默认 `UNKNOWN` |
| `approval-ledger.js` | HMAC 一次性授权（`maxUses:1`、15 分钟 TTL、digest+subject 绑定） |
| `session-boundary.js` | 会话目录合并/去重、硬红线过滤、软保护降级、CLI `--add-dir` 视图、启动前边界检查 |
| `index.js` | 统一导出 |

## 主要接口

```js
const {
  DEFAULT_POLICY_CONFIG,
  evaluateFileOperation,       // { allowed, decision, tier, zone, reason, resolvedTarget, resolvedDest?, redlineMatch? }
  classifyToolAction,          // { tier, paths, commands, canonicalDigest, summary, requiresReview, reason }
  canonicalDigest,
  createApprovalLedger,        // request / approve / deny / consume / getRequest / listPending / listDecisions
  createAuditLog,              // appendAuditEntry / readAuditEntries / clearAuditLog / compactAuditLog
  withFileLock, writeFileAtomic,
  resolveEffectiveSessionDirs, // { promptDirs, cliAddDirs, filteredRedlines, downgradedSoftProtected, warnings, policyConfig }
  evaluateCliSpawnBoundary,    // { blocked, decision, requiresConfirmation, resolvedCwd, warnings, effectiveDirs? }
} = require('./staging_security/policy');
```

### 目录策略

- 默认工作区：`D:\`、`C:\Users\<user>\Desktop`；可追加自定义工作目录。
- 硬红线：`C:\Windows`、`C:\Program Files*`、Maestro 安装/数据目录、`.ssh`/`.codex`/`.gemini`/浏览器数据/`.env`/密钥文件等；读/写都拒绝。
- 软保护：`maestro_104_custom`、`maestro-1.0.4-custom`；读允许，写/删/改名/移动 `ask`。
- 工作区外 `ask`；未知操作 `deny`；删除等破坏性动作在工作区内也 `ask`。
- 所有路径先经 `realpathSync.native` 的最深存在祖先解析，再做 8.3/大小写/junction 防护；copy/move/rename 同时检查源和目标。

### 会话与启动边界

`resolveEffectiveSessionDirs` 合并：

1. 方案 A 默认 `D:\` + Desktop；
2. `policyConfig.workDirs`；
3. `cwd`；
4. `sessionAdditionalDirectories`（字符串或 `{path,read,write,description}`，支持 `~`/相对路径）；
5. `groupWorkspaceDir` / `groupChatFolder`。

输出：

- `promptDirs`：完整读写语义，供 `formatAdditionalDirectoriesForPrompt`；
- `cliAddDirs`：仅写权限目录对象，供原生 `--add-dir`；软保护目录永不进入；
- `filteredRedlines`：被硬红线过滤的物理路径；
- `downgradedSoftProtected`：被降级为只读的软保护路径；
- `warnings` 与规范化后的 `policyConfig`。

`evaluateCliSpawnBoundary`：

- `isSshEnabled === true` 时跳过本地路径检查；
- 本地 `cwd` 为空/相对/含 NUL → `blocked:true, deny`；
- 硬红线 `cwd` → `blocked:true, deny`（只读模式也拒绝）；
- 软保护或工作区外、非只读 → `requiresConfirmation:true, ask`；
- 软保护/工作区外、只读 → `allow`；
- `additionalDirs` 中的硬红线过滤、软保护降级，只产生 `warnings`，不阻断有效 `cwd`。

> `dsh 0.2.2-rc.1` 没有 `--tools`/`--no-tools`/`--disallowed-tools`；`read-only` 仍保留只读工具，因此 `deepseek-harness` 的 `supportsNoTools` 必须保持 `false`。

### 审批账本

- `request` 绑定 `toolName + canonicalDigest(args) + subject`；
- `approve` 生成一次性 grant（`maxUses:1`、TTL 15 分钟）；
- `consume` 在跨进程锁内核销，重复调用返回 `null`；
- HMAC-SHA256 签名；非法/篡改记录失败关闭；`approved: true` 参数无效。

### 自动审核运行配置

`security-policy.json` 持久化以下字段（旧文件缺失时使用默认值）：

| 字段 | 默认 | 规范化 |
|---|---|---|
| `autoReviewEnabled` | `true` | 布尔 |
| `guardianEnabled` | `true` | 布尔 |
| `guardianAgentId` | `''` | 字符串，空表示自动选择 |
| `guardianModelId` | `''` | 字符串，空表示自动选择 |
| `guardianTimeoutMs` | `30000` | 1000–300000 |
| `recycleBinEnabled` | `true` | 布尔 |
| `directorySizeMaxDepth` | `20` | 1–20 |
| `compressionMaxBytes` | `1073741824` | 1–1 GiB |
| `compressionMaxFiles` | `50000` | 1–50000 |
| `failClosedMode` | `'deny'` | `deny` / `ask` |

`saveSecurityPolicy` 保留未修改的字段；硬红线目录和模式始终与默认值取并集，不能被关闭。

### 文件管理器操作映射

`fs:readDirTree`、`fs:countItems`、`fs:directorySize`、`fs:tree`、`fs:count`、`fs:size` → `read`；  
`fs:compressFolder`、`fs:compress`、`fs:archive`、`fs:zip`、`fs:writeImageFile` → `write`。

### 审计日志

- 每条上限 64 KiB；文件上限 5,000 条 / 4 MiB；
- JSONL，append 与 compaction 均走文件锁 + 原子替换；
- `readAuditEntries` 默认最新优先，可 `limit/offset/newestFirst/withMeta`。

### Windows 瞬态锁错误

`atomic-write` 在 `open` / `stat` / `readFile` / `rename` / `unlink` 上对 `EPERM`、`EACCES`、`EBUSY` 按退避重试到调用方的 `waitMs` 截止时间；并发写者或杀毒/索引器短暂占用文件不会直接让审批或审计失败。

## 测试

```powershell
cd .\staging_security\policy
node --test
```

当前 58 个测试全部通过，覆盖：盘符/桌面放行、8.3/junction 防绕过、硬红线、软保护 `ask`、双路径 copy/rename、文件管理器 tree/count/compress 映射、自动审核配置持久化/向后兼容/钳制、会话目录合并/去重/过滤/降级、启动参数边界（含 SSH 跳过）、Windows 瞬态锁错误退避、未知工具拒绝、一次性核销/过期/篡改、并发锁、审计滚动与 64 KiB 上限。

## 注意

- 这是**可信代码中的策略栅栏**，不是内核沙箱；最终写入应使用 `resolvedTarget`，并配合主进程/原生沙箱。
- `approval-ledger` 的 HMAC 只能防伪造/篡改记录，不能隔离同 OS 用户权限的恶意进程；必须保护数据目录。
- `audit-log` 的 `maxEntries` 触发依赖记录最小字节阈值；正常审计记录远大于该阈值。
