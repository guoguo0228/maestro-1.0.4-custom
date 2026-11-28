# solidworks-mcp（Maestro 随包精简运行时）

本目录是随 Maestro 1.0.4 定制版分发的 **SolidWorks MCP 运行时**，供“工程软件 → SOLIDWORKS”面板使用。
它不包含 Python 解释器或虚拟环境：安装器/首次启动时由 Maestro 在
`%LOCALAPPDATA%\Maestro\solidworks-mcp-venv` 创建 venv，并按 `mcp-server/requirements.txt`（核心档）安装依赖。

- 上游版本：`solidworks-automation-v2.2.0`（`package.json` v2.2.0）
- 打包版本：`1.0.1`
- 平台：Windows only（SolidWorks COM + pywin32/comtypes）
- 入口：`mcp-server/server.py`（stdio，默认 `SW_MCP_DISCOVERY=search`，暴露 3 个发现入口，69 个原生工具按需检索）

## 目录布局

```
solidworks-mcp/
├─ capabilities.yaml                     # scripts/capabilities.py 读取
├─ mcp-server/
│  ├─ server.py                          # MCP 入口
│  ├─ approval.py / gate.py / policy.py  # 审批与策略
│  ├─ discovery.py                       # 工具发现目录
│  ├─ artifact_access.py                 # 产物取回（依赖 apps/.../artifact_ledger）
│  ├─ document_identity.py / http_transport.py
│  └─ requirements.txt                   # mcp/httpx/pydantic/pywin32/comtypes/jsonschema
├─ scripts/                              # 86 个运行期 Python 模块 + sw_native_wire.ps1/.cs
├─ apps/desktop/cad_workbench/           # 仅运行期被 import 的模块（artifact/queue/orchestrator 等）
├─ profiles/drc/*.json                   # 内置设计规则包
├─ subskills/solidworks-engineering-drawing/schemas/*.json  # 图纸/GTol 校验 schema
├─ requirements.txt                      # 完整功能依赖（含 ezdxf/matplotlib/Pillow/PyMuPDF）
├─ requirements-occt.txt                 # OCP / trimesh / numpy（cad_doctor 引用）
├─ requirements-pdf.txt                  # PyMuPDF（cad_doctor 引用）
├─ requirements-mesh.txt                 # 网格导入依赖
├─ manifest.json                         # 文件清单 + 每文件 SHA-256
└─ manifest.sha256                       # manifest.json 自身的 SHA-256
```

## 已剔除（与运行无关）

`.git`、`.github`、`docs/`、`tests/`、`examples/`、`assets/`、`references/`、`apps/` 的 GUI/样式代码、
`install.js`、构建/发布脚本（`build_*.py`、`release_check.py`、`validate_*.py`、
`sync_bundled_skill.py`、`stability_regression.py`）、`__pycache__`/`*.pyc`、`.env*`、密钥与输出目录。

`apps/desktop/cad_workbench/` 仅保留运行期实际被 `server.py` / `artifact_access.py` /
`queue_worker.py` 引用到的模块（`app.py`、`style.py` 为 GUI，已剔除）。

## 依赖档位（全新电脑）

| 档位 | 命令 | 覆盖能力 |
|---|---|---|
| 核心（Maestro 自动创建 venv 时使用） | `pip install -r mcp-server/requirements.txt` | 服务启动、SolidWorks COM 连接/建模/导出、工具发现 |
| 完整 | `pip install -r requirements.txt` | 追加 DXF（ezdxf）、PDF（PyMuPDF）、图表（matplotlib）、图片（Pillow） |
| OCCT / 网格（按需） | `pip install -r requirements-occt.txt` 或 `requirements-mesh.txt` | OCP/trimesh/numpy 无头几何与网格 |

`cad_doctor.py` 给出的 `requirements-occt.txt` / `requirements-pdf.txt` 安装命令需在**本 bundle 根目录**执行；
这两个文件已随包提供。`uvicorn` 仍为仅 `streamable-http` 传输的可选依赖。

## 启动方式（与 Codex / Antigravity 配置一致）

```powershell
<venv>\Scripts\python.exe <bundle>\mcp-server\server.py
```

必需环境变量：`PYTHONUTF8=1`（中文输出与路径）。Codex 侧建议同时保留
`startup_timeout_sec = 60`、`tool_timeout_sec = 300`。Maestro 生成配置时还会写入
`PYTHONDONTWRITEBYTECODE=1`，避免只读安装目录下的字节码写入尝试。可选：

| 变量 | 默认 | 说明 |
|---|---|---|
| `SW_MCP_DISCOVERY` | `search` | `search` 3 个发现入口；`full` 暴露 69 个原生工具 |
| `SW_MCP_APPROVAL` | `auto` | `task`/`server`/`client`/`elicit`/`off` |
| `SW_MCP_OUTPUT_ROOT` | 临时目录 | 允许客户端取回产物的目录 |

## 打包校验（可在任意机器执行）

```powershell
# 1) 校验每个文件与 manifest 记录一致
$m = Get-Content .\manifest.json -Raw | ConvertFrom-Json
foreach ($f in $m.files) {
  $p = Join-Path $PWD ($f.path -replace '/', '\')
  if ((Get-FileHash $p -Algorithm SHA256).Hash.ToLower() -ne $f.sha256) { throw "hash mismatch: $($f.path)" }
}
# 2) 校验 manifest 自身
(Get-FileHash .\manifest.json -Algorithm SHA256).Hash.ToLower() -eq ((Get-Content .\manifest.sha256) -split '\s+')[0]
```

## 本机已完成的冒烟验证

使用 `D:\Codex\tools\solidworks-mcp-venv\Scripts\python.exe`（Python 3.13.5）在本目录执行：

- `python -B mcp-server\server.py --help` → 正常输出 `--transport/--host/--port/--allow-host/--output-root`
- 真实 stdio MCP 握手（`initialize` + `notifications/initialized` + `tools/list`）→ 返回 3 个发现工具
- `import server` → `tools/list` 注册 3 个入口：`sw_search_tools`、`sw_describe_tool`、`sw_call_tool`
- 延迟导入 `scripts.sw_delivery`、`scripts.design_rule_check`、`scripts.sw_review`、
  `scripts.headless_cad_writer`、`scripts.fea_analysis`、`scripts.dfm_review`、
  `scripts.routing_review`、`scripts.sw_native_wire` 全部成功
- `scripts.design_rule_profiles.list_rule_packs()` → 4 个规则包
- `capabilities.yaml`、`subskills/.../gdt_copy_spec.schema.json` 均存在
- 全目录无 `__pycache__`（验证时使用 `-B` / `PYTHONDONTWRITEBYTECODE=1`）

> 注意：SolidWorks 原生操作需要本机已安装 SolidWorks 且至少启动过一次以完成 COM 注册；
> 本运行时面向 SolidWorks 2026 验收，SolidWorks 2025 建议在目标机做一次 `solidworks_connect` 冒烟。

开发工作区可用 `staging_f1/tools/verify-runtime.js` 一次性完成“manifest 哈希 + 全文件哈希 +
真实 MCP 握手”三项校验（需传入可用的 Python 解释器）。
