# Custom 7 验证摘要

## 版本与测试范围

Windows x64。已实装验收的 ASAR 为 519,927,612 字节，SHA-256 为 `4b034a61bec89112ed694ee03421b84f6c2c2b4249fa813ff4ce7a7849aabbfb`。从公开 Custom 6 和本标签源码重建得到相同字节。与 Custom 6 对比，13 个运行成员修改、2 个新增，依赖差异为 0。最终归档包含 34,757 个内置成员及 204 个外置引用。

## 界面与性能

测试使用隔离配置及合成消息。长回复包含标题、分隔线、强调、链接、行内代码、PowerShell 代码块、多张表格及 301×10 表格。单聊和群聊的普通阅读与搜索均保留语义格式，另验证了单聊全文选取。目标区域的纯文本预览节点和 260 px 占位均为 0。标题到邻接表格的间距为单聊 10.1 px、群聊 8.9 px。

以下为同机 12 场景测试中重点场景的重复测量摘要。耗时单位为 ms。两列冷耗时取各版本三组中位数。对照为前序表格候选 `ad4980a1`。

| 场景 | 对照冷切换 | Custom 7 冷切换 |
|---|---:|---:|
| 单聊 301×10 纯文本大表 | 310.8 | 287.7 |
| 长文单列表 | 160.2 | 224.6 |
| 长文分章节表格（单聊） | 198.5 | 242.4 |
| 长文分章节表格（群聊） | 126.5 | 154.7 |

单聊大表暖切换中位数为 231.9 → 214.5 ms。长对话滚动中可视反向跳动为 0 px，CLS 为 0，目标激活后旧内容残留为 0 ms。冷滚动曾出现 37.3–37.5 ms 的帧间隔。测试覆盖的 8 项功能与既有定制全部通过。不同主机的绝对切换耗时会变化。

## 运行回归

先将 Custom 7 的发布 ZIP 解压到 `.\unpacked`，保留其中的 `app.asar` 文件。下面四个测试文件覆盖排序、历史消息读取、虚拟视口、富文本格式、表格语义及大表单元格完整性，共 26 项。示例中的 `.\unpacked` 为解压目录。

~~~powershell
$env:MAESTRO_TEST_ASAR = (Resolve-Path .\unpacked\app.asar).Path
node --test scripts/test/group-order.test.cjs scripts/test/transcript-viewport.test.mjs scripts/test/compact-chat-table.test.mjs scripts/test/transcript-format.test.mjs
~~~

## 公开安装包

公开安装助手支持已有的 Maestro 1.0.4 Windows x64；本地候选演练用的 `ad4980a1` 单一升级限制仅适用于内部 PowerShell 安装包。公开 ZIP 保留 Custom 6 的 326 个条目布局。安装助手部署并回读 322 个程序资源，另核对官方 x64 发行物中的 204 个外置 ASAR 成员。官方原版及 Custom 6 的隔离副本均完成首次安装、重复安装、原文件备份回读。

下列复测需要已解出的官方 Windows x64 安装器资源目录、Custom 6 与 Custom 7 公开 ZIP，以及可写的短路径临时目录。官方 `Maestro-Setup-1.0.4-x64.exe` 的 SHA-256 为 `a6ad66a85e800a18eac01891620ff0b1be05e90d133cbaf630d097e9df0cebbf`，其中 `resources/app.asar` 为 `28ecd0b6c38f4e121f3a9b406154bf0457e40a9279521427701ccc2b5970686e`。安装试验在临时副本上运行公开 ZIP 的默认命令。[官方 v1.0.4](https://github.com/RunMaestro/Maestro/releases/tag/v1.0.4)

~~~powershell
python -B scripts/test/transcript-release-install.py --stock-resources .\stock\resources --previous-zip .\maestro-1.0.4-custom.6-win-package.zip --release-zip .\release-build\maestro-1.0.4-custom.7-win-package.zip --scratch .\tmp
~~~
