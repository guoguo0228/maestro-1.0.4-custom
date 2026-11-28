"use strict";
/**
 * Maestro Symphony Constants
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_CONTRIBUTOR_STATS = exports.DOCUMENT_PATH_PATTERNS = exports.SYMPHONY_CATEGORIES = exports.BRANCH_TEMPLATE = exports.SYMPHONY_REPOS_DIR = exports.SYMPHONY_CACHE_PATH = exports.SYMPHONY_STATE_PATH = exports.ISSUE_COUNTS_CACHE_TTL_MS = exports.STARS_CACHE_TTL_MS = exports.ISSUES_CACHE_TTL_MS = exports.REGISTRY_CACHE_TTL_MS = exports.SYMPHONY_BLOCKING_LABEL = exports.SYMPHONY_ISSUE_LABEL = exports.GITHUB_API_BASE = exports.SYMPHONY_REGISTRY_URL = void 0;
// Registry URL (hosted in Maestro repo)
exports.SYMPHONY_REGISTRY_URL = 'https://raw.githubusercontent.com/RunMaestro/Maestro/main/symphony-registry.json';
// GitHub API base
exports.GITHUB_API_BASE = 'https://api.github.com';
// Issue label to look for
exports.SYMPHONY_ISSUE_LABEL = 'runmaestro.ai';
// Label that marks an issue as blocked (grayed out in UI)
exports.SYMPHONY_BLOCKING_LABEL = 'blocking';
// Cache settings
exports.REGISTRY_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
exports.ISSUES_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (issues change frequently)
exports.STARS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (star counts change slowly)
exports.ISSUE_COUNTS_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes (just counts, not full issues)
// Local storage paths (relative to app data dir)
exports.SYMPHONY_STATE_PATH = 'symphony-state.json';
exports.SYMPHONY_CACHE_PATH = 'symphony-cache.json';
exports.SYMPHONY_REPOS_DIR = 'symphony-repos';
// Branch naming
exports.BRANCH_TEMPLATE = 'symphony/issue-{issue}-{timestamp}';
// Categories with display info
// New categories can be added here without changing the SymphonyCategory type.
// Unknown categories in the registry fall back to title-cased name with 📦 emoji.
exports.SYMPHONY_CATEGORIES = {
    'ai-ml': { label: 'AI & ML', emoji: '🤖' },
    'developer-tools': { label: 'Developer Tools', emoji: '🛠️' },
    infrastructure: { label: 'Infrastructure', emoji: '🏗️' },
    documentation: { label: 'Documentation', emoji: '📚' },
    web: { label: 'Web', emoji: '🌐' },
    mobile: { label: 'Mobile', emoji: '📱' },
    desktop: { label: 'Desktop', emoji: '🖥️' },
    data: { label: 'Data', emoji: '📊' },
    productivity: { label: 'Productivity', emoji: '⚡' },
    security: { label: 'Security', emoji: '🔒' },
    automation: { label: 'Automation', emoji: '🔄' },
    cli: { label: 'CLI', emoji: '💻' },
    design: { label: 'Design', emoji: '🎨' },
    education: { label: 'Education', emoji: '🎓' },
    fintech: { label: 'Fintech', emoji: '💰' },
    gaming: { label: 'Gaming', emoji: '🎮' },
    healthcare: { label: 'Healthcare', emoji: '🏥' },
    iot: { label: 'IoT', emoji: '📡' },
    media: { label: 'Media', emoji: '🎬' },
    networking: { label: 'Networking', emoji: '🔗' },
    science: { label: 'Science', emoji: '🔬' },
    testing: { label: 'Testing', emoji: '🧪' },
    other: { label: 'Other', emoji: '📦' },
};
// Document path regex patterns (to extract from issue body)
// Note: These patterns are designed to prevent ReDoS attacks by:
// 1. Using bounded repetition where possible
// 2. Avoiding nested quantifiers
// 3. Limiting whitespace matching
exports.DOCUMENT_PATH_PATTERNS = [
    // Markdown list items: - `path/to/doc.md` or - path/to/doc.md
    // Limited leading whitespace to 20 chars to prevent ReDoS
    /^[ \t]{0,20}[-*][ \t]{1,4}`?([^\s`]+\.md)`?[ \t]*$/gm,
    // Numbered list: 1. `path/to/doc.md`
    /^[ \t]{0,20}\d{1,4}\.[ \t]{1,4}`?([^\s`]+\.md)`?[ \t]*$/gm,
    // Bare paths on their own line
    /^[ \t]{0,20}([a-zA-Z0-9_\-./]{1,200}\.md)[ \t]*$/gm,
];
// Default stats for new users
exports.DEFAULT_CONTRIBUTOR_STATS = {
    totalContributions: 0,
    totalMerged: 0,
    totalIssuesResolved: 0,
    totalDocumentsProcessed: 0,
    totalTasksCompleted: 0,
    totalTokensUsed: 0,
    totalTimeSpent: 0,
    estimatedCostDonated: 0,
    repositoriesContributed: [],
    uniqueMaintainersHelped: 0,
    currentStreak: 0,
    longestStreak: 0,
};
