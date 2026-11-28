"use strict";
/**
 * Notifications, Updates & Crash Reporting, Web Interface, and SSH settings metadata.
 *
 * Part of the settingsMetadata.ts domain-file split, mirroring the
 * settingsStore.ts slice decomposition (see settingsAnnotatorSlice.ts
 * for that pattern).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONNECTIVITY_SETTINGS_METADATA = void 0;
exports.CONNECTIVITY_SETTINGS_METADATA = {
    // --- Notifications ---
    messagePopupsEnabled: {
        description: '收到单聊或群聊回复时显示弹窗。', type: 'boolean', default: true, category: 'notifications',
    },
    messageSoundsEnabled: {
        description: '收到单聊或群聊回复时播放「暖木琴」提示音。', type: 'boolean', default: true, category: 'notifications',
    },
    osNotificationsEnabled: {
        description: "当任务完成或出现错误时，显示操作系统级别的通知。",
        type: 'boolean',
        default: true,
        category: 'notifications',
    },
    audioFeedbackEnabled: {
        description: "任务完成时播放音频反馈",
        type: 'boolean',
        default: false,
        category: 'notifications',
    },
    audioFeedbackCommand: {
        description: "任务完成时运行的Shell命令；摘要会被管道传输到stdin。在Shell中运行（管道/链式操作）。Maestro上下文通过环境变量暴露：MAESTRO_NOTIFY_AGENT、MAESTRO_NOTIFY_TAB、MAESTRO_NOTIFY_GROUP、MAESTRO_NOTIFY_TASK。示例：在macOS上使用say，在Linux上使用espeak。",
        type: 'string',
        default: 'say',
        category: 'notifications',
    },
    toastDuration: {
        description: "toast通知在屏幕上显示的时间长度，以秒为单位。",
        type: 'number',
        default: 20,
        category: 'notifications',
    },
    toastDurationBeforeOff: {
        description: "在从铃铛弹出窗口或命令面板关闭提示功能之前，Toast的显示时间会生效；重新开启提示功能后，此显示时间会恢复。",
        type: 'number',
        default: 20,
        category: 'internal',
    },
    notificationCenterLarge: {
        description: "使用更宽、更高的收件箱，同时将其保持在窗口内",
        type: 'boolean',
        default: false,
        category: 'notifications',
    },
    notificationCenterDetails: {
        description: "阅读收件箱内的完整源名称、标题和消息",
        type: 'boolean',
        default: false,
        category: 'notifications',
    },
    notificationCenterKeyboardNavigation: {
        description: "当收件箱打开时，聚焦收件箱，使用箭头键浏览条目。",
        type: 'boolean',
        default: false,
        category: 'notifications',
    },
    notificationHistoryQueuedReplies: {
        description: "将每个已完成的排队回复保存在通知历史中。默认情况下，只记录最后的回复。",
        type: 'boolean',
        default: false,
        category: 'notifications',
    },
    notificationHistoryAutoRunTasks: {
        description: "将每个完成的自动执行任务保存在通知历史记录中。默认情况下，运行结果、警告和错误都会被记录下来。",
        type: 'boolean',
        default: false,
        category: 'notifications',
    },
    idleNotificationEnabled: {
        description: "当所有智能体和自动执行任务完成且Maestro变得空闲时，运行一个自定义命令。",
        type: 'boolean',
        default: false,
        category: 'notifications',
    },
    idleNotificationCommand: {
        description: "当Maestro变得空闲时（没有智能体或自动执行任务在运行）执行shell命令。",
        type: 'string',
        default: 'say Maestro is idle',
        category: 'notifications',
    },
    // --- Updates & Crash Reporting ---
    checkForUpdatesOnStartup: {
        description: "在启动时以及运行过程中每天会自动检查Maestro的更新。同时还会发送一个匿名检查信息（包括随机的安装ID、应用程序版本、操作系统和主题），以便我们可以统计活跃的安装数量。关闭此功能会禁用这两项功能。",
        type: 'boolean',
        default: true,
        category: 'updates',
    },
    autoResumeOnLimit: {
        description: "一旦服务提供方的窗口重新打开，暂停的智能体将自动恢复，无论是因为令牌、API还是信用限制而暂停。",
        type: 'boolean',
        default: true,
        category: 'advanced',
    },
    autoResumeCheckIntervalHours: {
        description: "在暂停智能体之前，多久探测一次信用/限制可用性。",
        type: 'number',
        default: 2,
        category: 'advanced',
    },
    autoResumeGiveUpDays: {
        description: "在重复限制这么多天后，停止自动恢复暂停的智能体。探测成本较低，因此此设置设置得较长。",
        type: 'number',
        default: 7,
        category: 'advanced',
    },
    enableBetaUpdates: {
        description: "选择加入测试版频道，以便尽早体验新功能。",
        type: 'boolean',
        default: false,
        category: 'updates',
    },
    crashReportingEnabled: {
        description: "通过Sentry发送匿名崩溃报告以协助改进Maestro。",
        type: 'boolean',
        default: true,
        category: 'updates',
    },
    // --- Web Interface ---
    webAuthEnabled: {
        description: "使用网络/移动接口时需要认证令牌。",
        type: 'boolean',
        default: false,
        category: 'web',
    },
    webAuthToken: {
        description: "用于网页/移动界面的认证令牌。",
        type: 'string',
        default: null,
        sensitive: true,
        category: 'web',
    },
    persistentWebLink: {
        description: "在应用程序重新启动时重复使用相同的网页链接令牌。",
        type: 'boolean',
        default: false,
        category: 'web',
    },
    webInterfaceAutoStart: {
        description: "当Maestro启动时，自动开启完整的网络界面",
        type: 'boolean',
        default: false,
        category: 'web',
    },
    webInterfaceUseCustomPort: {
        description: "使用自定义端口来连接网络界面，而不是使用自动分配的端口",
        type: 'boolean',
        default: false,
        category: 'web',
    },
    webInterfaceCustomPort: {
        description: "当webInterfaceUseCustomPort为true时，用于网络界面的自定义端口号。",
        type: 'number',
        default: 8080,
        category: 'web',
    },
    // --- SSH ---
    sshRemotes: {
        description: "已配置用于远程智能体执行的SSH远程主机。",
        type: 'array',
        default: [],
        category: 'ssh',
    },
    defaultSshRemoteId: {
        description: "用于新智能体的默认SSH远程服务器ID。",
        type: 'string',
        default: null,
        category: 'ssh',
    },
    sshRemoteIgnorePatterns: {
        description: "在SSH远程设备上排除文件索引的glob模式。",
        type: 'array',
        default: ['.git', '.*cache*'],
        category: 'ssh',
    },
    sshRemoteHonorGitignore: {
        description: "在SSH远程服务器上索引文件时，请遵循.gitignore文件的规定。",
        type: 'boolean',
        default: false,
        category: 'ssh',
    },
};
