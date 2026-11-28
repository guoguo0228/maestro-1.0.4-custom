# Maestro 1.0.4 群聊成员选择补丁

Phase 2B 已合入联合工作树。最终文件清单及基线、Phase 2A 与联合产物的 SHA-256 见 `phase-2b-changes.json`。在本目录可直接回归已合入的文件：

```powershell
$env:MAESTRO_F2_TEST_WORK = (Resolve-Path '..\work').Path
node --test membership.test.cjs renderer.test.cjs joint-work.test.cjs
```

`joint-work.test.cjs` 核实两个共享文件逐字节保留两项功能，并检查全部 21 个改动文件的哈希和语法。以下重建命令用于生成补丁；`--from` 应指向尚未合入功能 2 的输入树。

本目录供 Phase 2 集成。目标包为定制版 `1.0.4`（提交 `508ef120`），基线文件和各项变更的 SHA-256 记录在 `overlay-manifest.json`。`overlay/` 内保留安装包的相对路径。

## 重建和验证

在本目录运行以下命令。构建只读指定 ASAR，输出固定在本目录；测试使用本目录下的临时数据目录和独立的无头 Edge 用户配置。

```powershell
node patch.cjs
node --test membership.test.cjs renderer.test.cjs
```

如果 Phase 2 已将功能 1 合入其他暂存树，可指定该树作为**只读输入**重新生成覆盖文件。此命令支持路径中含空格。输入文件中每个修改锚点都必须恰好出现一次，锚点缺失或歧义会在写输出前报错。若同名新增模块已存在，也会报错。

```powershell
node patch.cjs --from "..\work"
```

集成方应按 `overlay-manifest.json` 的 `files` 列表合入。已有文件应先与 `inputSha256` 比对，新增项的 `inputSha256` 为 `null`。合入后按 `outputSha256` 校验。两个功能都可能改 `dist/main/preload.js` 和桌面首页资源，其他补丁先改动这两个文件时，使用 `--from` 基于该树重建，可以保留其他功能的改动。

## 桌面接口

- `window.maestro.groupChat.create(name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath?, initialParticipantIds?)` 对应 `groupChat:create`。旧四参和五参形式照常可用。未设工作区但选了成员时，必须传 `undefined` 作为第 5 项，第 6 项为来源智能体 ID 数组。
- `window.maestro.groupChat.addParticipantsByAgentIds(chatId, sources)` 对应 `groupChat:addParticipantsByAgentIds`。`sources` 可以是单个字符串或字符串数组，使用 Maestro 来源会话的 `id`。批内去除重复 ID，逐个返回结果，保留每项身份和错误。
- 批量接口返回 `{ results, refreshError? }`。每项带 `id`，`status` 为 `added`、`alreadyMember` 或 `failed`，成功项带 `name`，失败项带 `error`。若存储已确认成员存在，但后续通知等操作失败，返回 `alreadyMember` 并附 `warning`。建群有初始成员时，在群对象上额外返回 `initialParticipantResult`，只供调用方显示，不写入群元数据。群内列表继续订阅 `groupChat:participantsChanged(chatId, participants)`。
- 新建群之后逐个添加成员，若某项失败，会保留群、已成功成员和可读错误。聊天回合、主持人问答和模型推理均无需启动。重试只需提交未加入的来源 ID。界面选项来自已配置的非终端会话。两个来源同名时，选中其中一个会禁用另一个，群中已存在同名成员时也会提示。存储层在原有写入队列内部再次验证身份，可以处理 CLI、自动加入和界面同时提交的情况。

## 安装包内的修改点

| 相对路径 | 精确定位与用途 |
|---|---|
| `dist/main/preload.js` | `createGroupChatApi().create` 透传第 5、6 项；新增 `addParticipantsByAgentIds` |
| `dist/main/ipc/handlers/groupChat.js` | `registerGroupChatHandlers` 注册 GUID 接口，并在 `groupChat:create` 内接入批处理 |
| `dist/main/group-chat/group-chat-router.js` | `addParticipantByAgentId` 与 `addParticipantFromSession` 以实际写入结果判断是否发送系统入群通知 |
| `dist/main/group-chat/group-chat-agent.js` | `addParticipant` 保留原返回类型，可选返回本次插入状态 |
| `dist/main/group-chat/group-chat-storage.js` | `addParticipantToChat` 在 `enqueueWrite` 内按来源 ID 去重，并拒绝不同来源的同名记录 |
| `dist/main/group-chat/group-chat-membership.js` | 新增。批处理、ID 和重名检查、部分成功与名单刷新 |
| `dist/renderer/assets/index-Bvvul4zH.js` | `nN` 是建群弹窗，`Iee` 是成员面板，`JP` 已透传 `onCreate`。新增 `F2MemberList` / `F2MemberModal` 接入既有 `Q`、`Y`、`lp`、`wd` 和弹窗层级 |
| `dist/renderer/assets/Modal-MwE3lmzN.js` | `handleCreateGroupChat` 的压缩回调把第 5、6 项送入 preload，部分成功时保留群并提示可重试的成员 |
| `dist/renderer/assets/group-chat-members.mjs` | 新增。两个入口共用的名单、多选、冲突提示及群内确认弹窗 |

`membership.test.cjs` 执行安装包中经转换的创建、preload、路由、成员与存储函数，并读取临时群的落盘结果。`renderer.test.cjs` 在无头 Edge 加载安装包自带的 React、桌面 CSS，以及转换后的 `nN`、`Iee` 和创建回调；测试用桥接代替 Electron IPC。它覆盖复选框、全选与清空、两个加人入口、已入群与重名禁用、部分失败和重试。可通过 `MAESTRO_TEST_BROWSER` 指定兼容 Chromium 的浏览器路径。

