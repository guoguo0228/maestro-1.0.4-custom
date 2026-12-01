"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerContributionStartHandlers = registerContributionStartHandlers;
const electron_1 = require("electron");
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const logger_1 = require("../../../utils/logger");
const safe_send_1 = require("../../../utils/safe-send");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const execFile_1 = require("../../../utils/execFile");
const symphony_fork_1 = require("../../../utils/symphony-fork");
const fetchWithTimeout_1 = require("../../../utils/fetchWithTimeout");
const symphony_constants_1 = require("../../../../shared/symphony-constants");
const shared_1 = require("./shared");
/**
 * Sanitize repository name to prevent path traversal attacks.
 * Removes any characters that could be used for path traversal.
 */
function sanitizeRepoName(repoName) {
    // Only allow alphanumeric, dashes, underscores, and dots (not leading)
    return repoName
        .replace(/\.\./g, '') // Remove path traversal sequences
        .replace(/[^a-zA-Z0-9_\-]/g, '-') // Replace unsafe chars with dashes
        .replace(/^\.+/, '') // Remove leading dots
        .substring(0, 100); // Limit length
}
/**
 * Validate that a URL is a GitHub repository URL.
 * Only allows HTTPS URLs to github.com.
 */
function validateGitHubUrl(url) {
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') {
            return { valid: false, error: 'Only HTTPS URLs are allowed' };
        }
        if (parsed.hostname !== 'github.com' && parsed.hostname !== 'www.github.com') {
            return { valid: false, error: 'Only GitHub repositories are allowed' };
        }
        // Check for valid repo path format (owner/repo)
        const pathParts = parsed.pathname.split('/').filter(Boolean);
        if (pathParts.length < 2) {
            return { valid: false, error: 'Invalid repository path' };
        }
        return { valid: true };
    }
    catch {
        return { valid: false, error: 'Invalid URL format' };
    }
}
/**
 * Validate repository slug format (owner/repo).
 */
function validateRepoSlug(slug) {
    if (!slug || typeof slug !== 'string') {
        return { valid: false, error: 'Repository slug is required' };
    }
    const parts = slug.split('/');
    if (parts.length !== 2) {
        return { valid: false, error: 'Invalid repository slug format (expected owner/repo)' };
    }
    const [owner, repo] = parts;
    if (!owner || !repo) {
        return { valid: false, error: 'Owner and repository name are required' };
    }
    // GitHub username/repo name rules
    if (!/^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(owner)) {
        return { valid: false, error: 'Invalid owner name' };
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(repo)) {
        return { valid: false, error: 'Invalid repository name' };
    }
    return { valid: true };
}
/**
 * Validate contribution start parameters.
 */
function validateContributionParams(params) {
    // Validate repo slug
    const slugValidation = validateRepoSlug(params.repoSlug);
    if (!slugValidation.valid) {
        return slugValidation;
    }
    // Validate URL
    const urlValidation = validateGitHubUrl(params.repoUrl);
    if (!urlValidation.valid) {
        return urlValidation;
    }
    // Validate repo name
    if (!params.repoName || typeof params.repoName !== 'string') {
        return { valid: false, error: 'Repository name is required' };
    }
    // Validate issue number
    if (!Number.isInteger(params.issueNumber) || params.issueNumber <= 0) {
        return { valid: false, error: 'Invalid issue number' };
    }
    // Validate document paths (check for path traversal in repo-relative paths)
    for (const doc of params.documentPaths) {
        if (doc.isExternal) {
            // Validate external URLs are from trusted domains (GitHub)
            try {
                const parsed = new URL(doc.path);
                if (parsed.protocol !== 'https:') {
                    return { valid: false, error: `External document URL must use HTTPS: ${doc.path}` };
                }
                // Allow GitHub domains for external documents (attachments, raw content, etc.)
                const allowedHosts = [
                    'github.com',
                    'www.github.com',
                    'raw.githubusercontent.com',
                    'user-images.githubusercontent.com',
                    'camo.githubusercontent.com',
                ];
                if (!allowedHosts.includes(parsed.hostname)) {
                    return { valid: false, error: `External document URL must be from GitHub: ${doc.path}` };
                }
            }
            catch {
                return { valid: false, error: `Invalid external document URL: ${doc.path}` };
            }
        }
        else {
            // Check repo-relative paths for path traversal
            if (doc.path.includes('..') || doc.path.startsWith('/')) {
                return { valid: false, error: `Invalid document path: ${doc.path}` };
            }
        }
    }
    return { valid: true };
}
/**
 * Generate a unique contribution ID.
 */
function generateContributionId() {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 8);
    return `contrib_${timestamp}_${random}`;
}
/**
 * Generate branch name from template.
 */
function generateBranchName(issueNumber) {
    const timestamp = Date.now().toString(36);
    return symphony_constants_1.BRANCH_TEMPLATE.replace('{issue}', String(issueNumber)).replace('{timestamp}', timestamp);
}
/**
 * Clone a repository to a local path.
 */
async function cloneRepository(repoUrl, targetPath) {
    logger_1.logger.info('Cloning repository', shared_1.LOG_CONTEXT, { repoUrl, targetPath });
    const result = await (0, execFile_1.execFileNoThrow)('git', ['clone', '--depth=1', repoUrl, targetPath]);
    if (result.exitCode !== 0) {
        return { success: false, error: result.stderr };
    }
    return { success: true };
}
/**
 * Create a new branch for contribution work.
 */
async function createBranch(repoPath, branchName) {
    const result = await (0, execFile_1.execFileNoThrow)('git', ['checkout', '-b', branchName], repoPath);
    if (result.exitCode !== 0) {
        return { success: false, error: result.stderr };
    }
    return { success: true };
}
/**
 * Register contribution-kickoff Symphony IPC handlers: start, cloneRepo,
 * startContribution. Handlers that begin a new contribution, as opposed to
 * contributionFinish.ts which handles wrapping one up.
 */
function registerContributionStartHandlers({ app, getMainWindow, }) {
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    /**
     * Start a new contribution.
     */
    electron_1.ipcMain.handle('symphony:start', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('start'), async (params) => {
        // Validate input parameters
        const validation = validateContributionParams({
            repoSlug: params.repoSlug,
            repoUrl: params.repoUrl,
            repoName: params.repoName,
            issueNumber: params.issueNumber,
            documentPaths: params.documentPaths,
        });
        if (!validation.valid) {
            return { error: validation.error };
        }
        // Check gh CLI authentication before starting
        const authCheck = await (0, shared_1.checkGhAuthentication)();
        if (!authCheck.authenticated) {
            return { error: authCheck.error };
        }
        const { repoSlug, repoUrl, repoName, issueNumber, issueTitle, documentPaths, agentType, sessionId, } = params;
        const contributionId = generateContributionId();
        const state = await (0, shared_1.readState)(app);
        // Check if already working on this issue
        const existing = state.active.find((c) => c.repoSlug === repoSlug && c.issueNumber === issueNumber);
        if (existing) {
            return {
                error: `Already working on this issue (contribution: ${existing.id})`,
            };
        }
        // Sanitize repo name for local path
        const sanitizedRepoName = sanitizeRepoName(repoName);
        // Determine local path
        const reposDir = (0, shared_1.getReposDir)(app);
        await promises_1.default.mkdir(reposDir, { recursive: true });
        const localPath = path_1.default.join(reposDir, `${sanitizedRepoName}-${contributionId}`);
        // Generate branch name
        const branchName = generateBranchName(issueNumber);
        // Clone repository
        const cloneResult = await cloneRepository(repoUrl, localPath);
        if (!cloneResult.success) {
            return { error: `Clone failed: ${cloneResult.error}` };
        }
        // Detect default branch (don't rely on hardcoded 'main')
        const baseBranch = params.baseBranch || (await (0, shared_1.getDefaultBranch)(localPath));
        // Create branch
        const branchResult = await createBranch(localPath, branchName);
        if (!branchResult.success) {
            // Cleanup
            await promises_1.default
                .rm(localPath, { recursive: true, force: true })
                .catch((err) => logger_1.logger.warn(`Failed to clean up directory ${localPath}: ${err}`, shared_1.LOG_CONTEXT));
            return { error: `Branch creation failed: ${branchResult.error}` };
        }
        // Set up fork if user doesn't have push access
        logger_1.logger.info('Checking fork requirements', shared_1.LOG_CONTEXT, { repoSlug });
        const forkResult = await (0, symphony_fork_1.ensureForkSetup)(localPath, repoSlug);
        if (forkResult.error) {
            await promises_1.default
                .rm(localPath, { recursive: true, force: true })
                .catch((err) => logger_1.logger.warn(`Failed to clean up directory ${localPath}: ${err}`, shared_1.LOG_CONTEXT));
            return { error: `Fork setup failed: ${forkResult.error}` };
        }
        if (forkResult.isFork) {
            logger_1.logger.info('Using fork for contribution', shared_1.LOG_CONTEXT, {
                forkSlug: forkResult.forkSlug,
                upstreamSlug: repoSlug,
            });
        }
        else {
            logger_1.logger.info('User has push access, no fork needed', shared_1.LOG_CONTEXT, { repoSlug });
        }
        // Create draft PR to claim the issue
        const prTitle = `[WIP] Symphony: ${issueTitle} (#${issueNumber})`;
        const prBody = `## Maestro Symphony Contribution

Closes #${issueNumber}

Contributed via [Maestro Symphony](https://runmaestro.ai).

**Status:** In Progress
**Started:** ${new Date().toISOString()}

---

This PR will be updated automatically when the Auto Run completes.`;
        const forkOwner = forkResult.isFork ? forkResult.forkSlug?.split('/')[0] : undefined;
        if (forkResult.isFork) {
            logger_1.logger.info('Creating cross-fork draft PR', shared_1.LOG_CONTEXT, {
                upstreamSlug: repoSlug,
                forkSlug: forkResult.forkSlug,
                branchName,
            });
        }
        const prResult = await (0, shared_1.createDraftPR)(localPath, baseBranch, prTitle, prBody, forkResult.isFork ? repoSlug : undefined, forkOwner);
        if (!prResult.success) {
            // Cleanup
            await promises_1.default
                .rm(localPath, { recursive: true, force: true })
                .catch((err) => logger_1.logger.warn(`Failed to clean up directory ${localPath}: ${err}`, shared_1.LOG_CONTEXT));
            return { error: `PR creation failed: ${prResult.error}` };
        }
        // Create active contribution entry
        const contribution = {
            id: contributionId,
            repoSlug,
            repoName,
            issueNumber,
            issueTitle,
            localPath,
            branchName,
            draftPrNumber: prResult.prNumber,
            draftPrUrl: prResult.prUrl,
            startedAt: new Date().toISOString(),
            status: 'running',
            progress: {
                totalDocuments: documentPaths.length,
                completedDocuments: 0,
                totalTasks: 0,
                completedTasks: 0,
            },
            tokenUsage: {
                inputTokens: 0,
                outputTokens: 0,
                estimatedCost: 0,
            },
            timeSpent: 0,
            sessionId,
            agentType,
            isFork: forkResult.isFork,
            ...(forkResult.isFork && {
                forkSlug: forkResult.forkSlug,
                upstreamSlug: repoSlug,
            }),
        };
        // Save state
        state.active.push(contribution);
        await (0, shared_1.writeState)(app, state);
        logger_1.logger.info('Contribution started', shared_1.LOG_CONTEXT, {
            contributionId,
            repoSlug,
            issueNumber,
            prNumber: prResult.prNumber,
        });
        (0, shared_1.broadcastSymphonyUpdate)(safeSend);
        return {
            contributionId,
            draftPrUrl: prResult.prUrl,
            draftPrNumber: prResult.prNumber,
        };
    }));
    /**
     * Clone a repository for a new Symphony session.
     * This is a simpler version of the start handler for the session creation flow.
     */
    electron_1.ipcMain.handle('symphony:cloneRepo', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('cloneRepo'), async (params) => {
        const { repoUrl, localPath } = params;
        // Validate GitHub URL
        const urlValidation = validateGitHubUrl(repoUrl);
        if (!urlValidation.valid) {
            return { success: false, error: urlValidation.error };
        }
        // Ensure parent directory exists
        const parentDir = path_1.default.dirname(localPath);
        await promises_1.default.mkdir(parentDir, { recursive: true });
        // Clone with depth=1 for speed
        const result = await cloneRepository(repoUrl, localPath);
        if (!result.success) {
            return { success: false, error: `Clone failed: ${result.error}` };
        }
        logger_1.logger.info('Repository cloned for Symphony session', shared_1.LOG_CONTEXT, { localPath });
        return { success: true };
    }));
    /**
     * Start the contribution workflow after session is created.
     * Creates branch and sets up Auto Run documents.
     * Draft PR will be created on first real commit (deferred to avoid "no commits" error).
     */
    electron_1.ipcMain.handle('symphony:startContribution', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('startContribution'), async (params) => {
        const { contributionId, sessionId, repoSlug, issueNumber, issueTitle, localPath, documentPaths, } = params;
        // Validate inputs
        const idValidation = (0, shared_1.validateContributionId)(contributionId);
        if (!idValidation.valid) {
            return { success: false, error: idValidation.error };
        }
        const slugValidation = validateRepoSlug(repoSlug);
        if (!slugValidation.valid) {
            return { success: false, error: slugValidation.error };
        }
        if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
            return { success: false, error: 'Invalid issue number' };
        }
        // Validate document paths
        for (const doc of documentPaths) {
            if (doc.isExternal) {
                // Validate external URLs are from trusted domains (GitHub)
                try {
                    const parsed = new URL(doc.path);
                    if (parsed.protocol !== 'https:') {
                        return {
                            success: false,
                            error: `External document URL must use HTTPS: ${doc.path}`,
                        };
                    }
                    // Allow GitHub domains for external documents (attachments, raw content, etc.)
                    const allowedHosts = [
                        'github.com',
                        'www.github.com',
                        'raw.githubusercontent.com',
                        'user-images.githubusercontent.com',
                        'camo.githubusercontent.com',
                    ];
                    if (!allowedHosts.includes(parsed.hostname)) {
                        return {
                            success: false,
                            error: `External document URL must be from GitHub: ${doc.path}`,
                        };
                    }
                }
                catch {
                    return { success: false, error: `Invalid external document URL: ${doc.path}` };
                }
            }
            else {
                // Check repo-relative paths for path traversal
                if (doc.path.includes('..') || doc.path.startsWith('/')) {
                    return { success: false, error: `Invalid document path: ${doc.path}` };
                }
            }
        }
        // Check gh CLI authentication (needed later for PR creation)
        const authCheck = await (0, shared_1.checkGhAuthentication)();
        if (!authCheck.authenticated) {
            return { success: false, error: authCheck.error };
        }
        try {
            // 1. Create branch and checkout
            const branchName = generateBranchName(issueNumber);
            const branchResult = await createBranch(localPath, branchName);
            if (!branchResult.success) {
                logger_1.logger.error('Failed to create branch', shared_1.LOG_CONTEXT, {
                    localPath,
                    branchName,
                    error: branchResult.error,
                });
                return { success: false, error: `Failed to create branch: ${branchResult.error}` };
            }
            // 1b. Capture upstream default branch before fork setup rewrites origin
            const upstreamDefaultBranch = await (0, shared_1.getDefaultBranch)(localPath);
            // 1c. Set up fork if user doesn't have push access
            logger_1.logger.info('Checking fork requirements', shared_1.LOG_CONTEXT, { repoSlug });
            const forkResult = await (0, symphony_fork_1.ensureForkSetup)(localPath, repoSlug);
            if (forkResult.error) {
                return { success: false, error: `Fork setup failed: ${forkResult.error}` };
            }
            if (forkResult.isFork) {
                logger_1.logger.info('Using fork for contribution', shared_1.LOG_CONTEXT, {
                    forkSlug: forkResult.forkSlug,
                    upstreamSlug: repoSlug,
                });
            }
            else {
                logger_1.logger.info('User has push access, no fork needed', shared_1.LOG_CONTEXT, { repoSlug });
            }
            // 2. Set up Auto Run documents directory
            // External docs (GitHub attachments) go to cache dir to avoid polluting the repo
            // Repo-internal docs are referenced in place
            const symphonyDocsDir = path_1.default.join((0, shared_1.getSymphonyDir)(app), 'contributions', contributionId, 'docs');
            await promises_1.default.mkdir(symphonyDocsDir, { recursive: true });
            // Track resolved document paths for Auto Run
            const resolvedDocs = [];
            // Names already written in this batch, so two references that reduce
            // to the same file name do not overwrite each other.
            const usedFileNames = new Set();
            for (const doc of documentPaths) {
                if (doc.isExternal) {
                    // Download external file (GitHub attachment) to cache directory.
                    // The name is link text from the issue body, so reduce it to a
                    // bare file name before joining it onto the cache directory.
                    const safeFileName = (0, shared_1.toSafeDocumentFileName)(doc.name);
                    if (!safeFileName) {
                        logger_1.logger.warn('Skipping document with unusable name', shared_1.LOG_CONTEXT, {
                            name: doc.name,
                        });
                        continue;
                    }
                    const uniqueFileName = (0, shared_1.uniqueDocumentFileName)(safeFileName, usedFileNames);
                    if (!uniqueFileName) {
                        logger_1.logger.warn('Skipping document, cannot find a free file name', shared_1.LOG_CONTEXT, {
                            name: doc.name,
                        });
                        continue;
                    }
                    if (uniqueFileName !== safeFileName) {
                        logger_1.logger.info('Renamed document to avoid a name collision', shared_1.LOG_CONTEXT, {
                            name: doc.name,
                            to: uniqueFileName,
                        });
                    }
                    const destPath = path_1.default.join(symphonyDocsDir, uniqueFileName);
                    try {
                        logger_1.logger.info('Downloading external document', shared_1.LOG_CONTEXT, {
                            name: doc.name,
                            url: doc.path,
                        });
                        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(doc.path, {}, shared_1.SYMPHONY_DOCUMENT_FETCH_TIMEOUT_MS);
                        if (!response.ok) {
                            logger_1.logger.warn('Failed to download document', shared_1.LOG_CONTEXT, {
                                name: doc.name,
                                status: response.status,
                            });
                            continue;
                        }
                        const buffer = await response.arrayBuffer();
                        await promises_1.default.writeFile(destPath, Buffer.from(buffer));
                        logger_1.logger.info('Downloaded document to cache', shared_1.LOG_CONTEXT, {
                            name: doc.name,
                            to: destPath,
                        });
                        resolvedDocs.push({ name: doc.name, path: destPath, isExternal: true });
                    }
                    catch (e) {
                        logger_1.logger.warn('Failed to download document', shared_1.LOG_CONTEXT, {
                            name: doc.name,
                            error: e instanceof Error ? e.message : String(e),
                        });
                    }
                }
                else {
                    // Repo-internal doc - verify it exists and reference in place
                    const resolvedSource = path_1.default.resolve(localPath, doc.path);
                    if (!resolvedSource.startsWith(localPath)) {
                        logger_1.logger.error('Attempted path traversal in document path', shared_1.LOG_CONTEXT, {
                            docPath: doc.path,
                        });
                        continue;
                    }
                    try {
                        await promises_1.default.access(resolvedSource);
                        logger_1.logger.info('Using repo document', shared_1.LOG_CONTEXT, {
                            name: doc.name,
                            path: resolvedSource,
                        });
                        resolvedDocs.push({ name: doc.name, path: resolvedSource, isExternal: false });
                    }
                    catch (e) {
                        logger_1.logger.warn('Document not found in repo', shared_1.LOG_CONTEXT, {
                            docPath: doc.path,
                            error: e instanceof Error ? e.message : String(e),
                        });
                    }
                }
            }
            // 3. Write contribution metadata for later PR creation
            const metadataPath = path_1.default.join(symphonyDocsDir, '..', 'metadata.json');
            await promises_1.default.writeFile(metadataPath, JSON.stringify({
                contributionId,
                sessionId,
                repoSlug,
                issueNumber,
                issueTitle,
                branchName,
                localPath,
                resolvedDocs,
                startedAt: new Date().toISOString(),
                prCreated: false,
                upstreamDefaultBranch,
                isFork: forkResult.isFork,
                ...(forkResult.isFork && {
                    forkSlug: forkResult.forkSlug,
                    upstreamSlug: repoSlug,
                }),
            }, null, 2));
            // 4. Determine Auto Run path (use cache dir if we have external docs, otherwise repo path)
            const hasExternalDocs = resolvedDocs.some((d) => d.isExternal);
            const autoRunPath = hasExternalDocs
                ? symphonyDocsDir
                : resolvedDocs[0]?.path
                    ? path_1.default.dirname(resolvedDocs[0].path)
                    : localPath;
            // 5. Create empty commit, push branch, and open draft PR to claim the issue
            let draftPrNumber;
            let draftPrUrl;
            const baseBranch = upstreamDefaultBranch;
            const commitMsg = `[Symphony] Start contribution for #${issueNumber}`;
            const emptyCommitResult = await (0, execFile_1.execFileNoThrow)('git', ['commit', '--allow-empty', '-m', commitMsg], localPath);
            if (emptyCommitResult.exitCode === 0) {
                const prTitle = `[WIP] Symphony: ${issueTitle} (#${issueNumber})`;
                const prBody = `## Maestro Symphony Contribution

Closes #${issueNumber}

Contributed via [Maestro Symphony](https://runmaestro.ai).

**Status:** In Progress
**Started:** ${new Date().toISOString()}

---

This PR will be updated automatically when the Auto Run completes.`;
                const forkOwner = forkResult.isFork ? forkResult.forkSlug?.split('/')[0] : undefined;
                if (forkResult.isFork) {
                    logger_1.logger.info('Creating cross-fork draft PR', shared_1.LOG_CONTEXT, {
                        upstreamSlug: repoSlug,
                        forkSlug: forkResult.forkSlug,
                        branchName,
                    });
                }
                const prResult = await (0, shared_1.createDraftPR)(localPath, baseBranch, prTitle, prBody, forkResult.isFork ? repoSlug : undefined, forkOwner);
                if (prResult.success) {
                    draftPrNumber = prResult.prNumber;
                    draftPrUrl = prResult.prUrl;
                    // Update metadata with PR info
                    const metaContent = JSON.parse(await promises_1.default.readFile(metadataPath, 'utf-8'));
                    metaContent.prCreated = true;
                    metaContent.draftPrNumber = draftPrNumber;
                    metaContent.draftPrUrl = draftPrUrl;
                    await promises_1.default.writeFile(metadataPath, JSON.stringify(metaContent, null, 2));
                }
                else {
                    logger_1.logger.warn('Failed to create draft PR, continuing without claim', shared_1.LOG_CONTEXT, {
                        contributionId,
                        error: prResult.error,
                    });
                }
            }
            else {
                logger_1.logger.warn('Empty commit failed, continuing without draft PR', shared_1.LOG_CONTEXT, {
                    contributionId,
                    error: emptyCommitResult.stderr,
                });
            }
            // 6. Broadcast status update
            safeSend('symphony:contributionStarted', {
                contributionId,
                sessionId,
                branchName,
                autoRunPath,
                draftPrNumber,
                draftPrUrl,
            });
            logger_1.logger.info('Symphony contribution started', shared_1.LOG_CONTEXT, {
                contributionId,
                sessionId,
                branchName,
                documentCount: resolvedDocs.length,
                hasExternalDocs,
                draftPrNumber,
            });
            return {
                success: true,
                branchName,
                autoRunPath,
                draftPrNumber,
                draftPrUrl,
            };
        }
        catch (error) {
            logger_1.logger.error('Symphony contribution failed', shared_1.LOG_CONTEXT, { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
            };
        }
    }));
}
