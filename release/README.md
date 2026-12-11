# Maestro 1.0.4 定制版发布包部署指南

当前 Windows ZIP 使用 `Install-Candidate.cjs`。本页下方保留早期 PowerShell 部署流程；custom.7 的下载、安装与回滚步骤见仓库首页。[当前版本说明](../README.md)

本发布目录（`release\`）包含面向 **Maestro 1.0.4（Windows）** 的定制归档与随包 SolidWorks MCP 运行时，支持在本机升级，也可整目录复制到**其他已安装 Maestro 1.0.4 的 Windows 电脑**上离线部署。

## 1. 发布包内容

| 文件 / 目录 | 说明 |
|---|---|
| `app.asar` | 集成两项定制功能的 Maestro 1.0.4 主程序归档（保留原包 `node_modules/` 与 `app.asar.unpacked` 约定） |
| `resources\solidworks-mcp\` | 随包分发的精简版 SolidWorks MCP 运行时（v2.2.0 / bundle 1.0.1），含核心与按需扩展依赖清单 |
| `manifest.json` | 发布包完整性校验清单（记录 `app.asar` 与全部随包文件的大小与 SHA-256） |
| `Install-MaestroCustom.ps1` | 自动探测安装目录、备份原包、原子替换 `app.asar` 并部署 `resources\solidworks-mcp\` |
| `Verify-MaestroCustom.ps1` | 核验已安装 `app.asar`、`app.asar.unpacked` 与全部 `solidworks-mcp` 文件哈希 |
| `Rollback-MaestroCustom.ps1` | 从备份恢复原 `app.asar`（可选清理附加资源） |

### 已集成定制功能
1. **自动检测 SolidWorks 并弹窗引导配置 MCP**：自动探测本机 SolidWorks 与兼容智能体客户端（Codex / Antigravity），配置前弹窗询问并支持「立即配置 / 稍后提醒（7 天）/ 不再提示」；首次配置会自动使用本机 Python 3.10+ 在 `%LOCALAPPDATA%\Maestro\solidworks-mcp-venv` 创建虚拟环境并安装核心依赖，同时安全合并写入 `~/.codex/config.toml` 与 `~/.gemini/config/mcp_config.json`（保留备份与 `PYTHONUTF8=1`、`PYTHONDONTWRITEBYTECODE=1`）。
2. **建群直选与群内直加智能体**：新建群聊弹窗支持直接多选「初始群聊成员」；群聊右侧「群聊成员」面板支持直接点击「添加智能体」将可用会话加入群聊，无需通过主持人，并拦截同名成员冲突。

---

## 2. 安装前置要求（重要）

1. **完全退出 Maestro**：部署或回滚前必须关闭所有 Maestro 窗口及后台 `Maestro.exe` 进程（安装脚本会主动检查并在运行中拒绝覆写，**不会**强杀进程）。
2. **管理员权限**：若目标目录位于 `C:\Program Files\Maestro 1.0.4` 或 `C:\Program Files\Maestro` 等受保护路径，请右键点击 **PowerShell / 终端** 选择 **「以管理员身份运行」** 后再执行脚本。
3. **仅支持 Maestro 1.0.4**：脚本会自动校验目标目录 `app.asar` 内的版本为 `1.0.4`，防止误覆盖其他版本（如 `1.1.2-RC`）。

---

## 3. 部署、校验与回滚步骤

将整个 `release\` 目录（必须同时包含 `app.asar`、`manifest.json`、`resources\solidworks-mcp\` 与 3 个 `.ps1` 脚本）复制到目标 Windows 电脑后，在**外部管理员 PowerShell**（不要在 Maestro 内置终端中执行）进入 `release\` 目录：

### 安装 / 升级

```powershell
# 自动探测本机 Maestro 1.0.4 目录并安装（推荐）
powershell -NoProfile -ExecutionPolicy Bypass -File .\Install-MaestroCustom.ps1

# 若安装在自定义路径，可显式指定 -MaestroDir，并可选安装后启动 Maestro
powershell -NoProfile -ExecutionPolicy Bypass -File .\Install-MaestroCustom.ps1 -MaestroDir "D:\Apps\Maestro 1.0.4" -StartMaestro
```

安装脚本会自动完成：
1. 校验发布包自身 `app.asar` 与 `resources\solidworks-mcp\` 全部文件 SHA-256；
2. 定位并检查目标 Maestro 1.0.4 目录权限与进程是否全部退出；
3. 首次安装时将原 `app.asar` 备份为 `<MaestroDir>\resources\app.asar.before-sw-groupselect`（并记录 `.meta.json` 校验信息，重复运行不会覆盖初始原包备份）；
4. 原子替换 `app.asar`，并将 `solidworks-mcp\` 与 `maestro-custom-manifest.json` 部署到 `<MaestroDir>\resources\` 后复验全部哈希。

### 安装后校验

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Verify-MaestroCustom.ps1

# 需要机器可读输出时可加 -Json
powershell -NoProfile -ExecutionPolicy Bypass -File .\Verify-MaestroCustom.ps1 -Json
```

### 回滚恢复

先退出全部 Maestro 进程，再以管理员权限执行：

```powershell
# 恢复原 app.asar（默认保留 resources\solidworks-mcp\）
powershell -NoProfile -ExecutionPolicy Bypass -File .\Rollback-MaestroCustom.ps1

# 恢复原 app.asar 并一并删除随包部署的 resources\solidworks-mcp\ 与清单
powershell -NoProfile -ExecutionPolicy Bypass -File .\Rollback-MaestroCustom.ps1 -RemoveResources -StartMaestro
```

---

## 4. 跨电脑自动配置 SolidWorks 的运行前置条件

将定制版部署到一台**新 Windows 电脑**后，各环节满足如下条件即可自动检测并配置 SolidWorks MCP：

| 前置条件 | 说明 |
|---|---|
| **已安装 SolidWorks 且至少启动过一次** | Maestro 通过 Windows 注册表（`HKCR\SldWorks.Application\CLSID` 等）探测本机 SolidWorks；首次安装后需启动过一次以完成 COM 注册。 |
| **Python 3.10+（仅首次建 venv 需要）** | 若新电脑已有 Python 3.10+，Maestro 会在 `%LOCALAPPDATA%\Maestro\solidworks-mcp-venv` 自动建 venv 并执行 `pip install -r mcp-server/requirements.txt`（此步骤需能访问 PyPI / 镜像源）；若未装 Python，界面会提供明确引导或一键 `winget install --id Python.Python.3.12 -e`。 |
| **已安装目标客户端（至少其一）** | 本机需存在 Codex（`codex` CLI 或 `~/.codex`）或 Antigravity（`agy` CLI 或 `~/.gemini`），配置写入后才可供相应智能体调用。 |
| **注意勿被自动更新覆盖** | 若 Maestro 官方自动更新器覆盖了 `resources\app.asar`，重新运行一次 `Install-MaestroCustom.ps1` 即可恢复定制功能。 |
