"use strict";
/**
 * Symphony Runner Service
 *
 * Orchestrates contributions using Auto Run with draft PR claiming.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.startContribution = startContribution;
exports.finalizeContribution = finalizeContribution;
exports.cancelContribution = cancelContribution;
const path_1 = __importDefault(require("path"));
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../utils/logger");
const execFile_1 = require("../utils/execFile");
const symphony_fork_1 = require("../utils/symphony-fork");
const cliDetection_1 = require("../utils/cliDetection");
const maestro_paths_1 = require("../../shared/maestro-paths");
const sentry_1 = require("../utils/sentry");
const fetchWithTimeout_1 = require("../utils/fetchWithTimeout");
const shared_1 = require("../ipc/handlers/symphony/shared");
const LOG_CONTEXT = '[SymphonyRunner]';
/**
 * Clean up local repository directory on failure.
 *
 * No provenance check here, unlike symphony:cancel: this runner clones into
 * localPath itself earlier in the same call, so the directory is known to be
 * ours, and a half-finished clone still has to be removable.
 */
async function cleanupLocalRepo(localPath) {
    try {
        await promises_1.default.rm(localPath, { recursive: true, force: true });
        logger_1.logger.info('Cleaned up local repository', LOG_CONTEXT, { localPath });
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn('Failed to cleanup local repository', LOG_CONTEXT, { localPath, error });
    }
}
/**
 * Clone repository to local path (shallow clone for speed).
 */
async function cloneRepo(repoUrl, localPath) {
    logger_1.logger.info('Cloning repository', LOG_CONTEXT, { repoUrl, localPath });
    const result = await (0, execFile_1.execFileNoThrow)('git', ['clone', '--depth=1', repoUrl, localPath]);
    return result.exitCode === 0;
}
/**
 * Create and checkout a new branch.
 */
async function createBranch(localPath, branchName) {
    const result = await (0, execFile_1.execFileNoThrow)('git', ['checkout', '-b', branchName], localPath);
    return result.exitCode === 0;
}
/**
 * Configure git user for commits (required for users without global git config).
 */
async function configureGitUser(localPath) {
    const nameResult = await (0, execFile_1.execFileNoThrow)('git', ['config', 'user.name', 'Maestro Symphony'], localPath);
    if (nameResult.exitCode !== 0) {
        logger_1.logger.warn('Failed to set git user.name', LOG_CONTEXT, { error: nameResult.stderr });
        return false;
    }
    const emailResult = await (0, execFile_1.execFileNoThrow)('git', ['config', 'user.email', 'symphony@runmaestro.ai'], localPath);
    if (emailResult.exitCode !== 0) {
        logger_1.logger.warn('Failed to set git user.email', LOG_CONTEXT, { error: emailResult.stderr });
        return false;
    }
    return true;
}
/**
 * Create an empty commit to enable pushing without changes.
 */
async function createEmptyCommit(localPath, message) {
    const result = await (0, execFile_1.execFileNoThrow)('git', ['commit', '--allow-empty', '-m', message], localPath);
    return result.exitCode === 0;
}
/**
 * Push branch to origin.
 */
async function pushBranch(localPath, branchName) {
    const result = await (0, execFile_1.execFileNoThrow)('git', ['push', '-u', 'origin', branchName], localPath);
    return result.exitCode === 0;
}
/**
 * Create a draft PR using GitHub CLI.
 */
async function createDraftPR(localPath, issueNumber, issueTitle, upstreamSlug, forkOwner) {
    const title = `[WIP] Symphony: ${issueTitle}`;
    const body = `## Symphony Contribution

This draft PR was created via Maestro Symphony.

Closes #${issueNumber}

---

*Work in progress - will be updated when Auto Run completes*`;
    const args = ['pr', 'create', '--draft', '--title', title, '--body', body];
    if (upstreamSlug) {
        args.push('--repo', upstreamSlug);
    }
    if (upstreamSlug && forkOwner) {
        // For cross-fork PRs, --head must specify the fork owner and branch
        const branchResult = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--abbrev-ref', 'HEAD'], localPath);
        const branchName = branchResult.stdout.trim();
        if (!branchName || branchResult.exitCode !== 0) {
            return { success: false, error: 'Failed to determine current branch name' };
        }
        args.push('--head', `${forkOwner}:${branchName}`);
    }
    const ghCommand = await (0, cliDetection_1.resolveGhPath)();
    const result = await (0, execFile_1.execFileNoThrow)(ghCommand, args, localPath);
    if (result.exitCode !== 0) {
        return { success: false, error: `PR creation failed: ${result.stderr}` };
    }
    const prUrl = result.stdout.trim();
    const prNumberMatch = prUrl.match(/\/pull\/(\d+)/);
    return {
        success: true,
        prUrl,
        prNumber: prNumberMatch ? parseInt(prNumberMatch[1], 10) : undefined,
    };
}
/**
 * Download a file from a URL.
 */
async function downloadFile(url, destPath) {
    try {
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(url, {}, shared_1.SYMPHONY_DOCUMENT_FETCH_TIMEOUT_MS);
        if (!response.ok) {
            logger_1.logger.error('Failed to download file', LOG_CONTEXT, { url, status: response.status });
            return false;
        }
        const buffer = await response.arrayBuffer();
        await promises_1.default.writeFile(destPath, Buffer.from(buffer));
        return true;
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.error('Error downloading file', LOG_CONTEXT, { url, error });
        return false;
    }
}
/**
 * Copy or download Auto Run documents to local Auto Run Docs folder.
 * Handles both repo-relative paths and external URLs (GitHub attachments).
 */
async function setupAutoRunDocs(localPath, documentPaths) {
    const autoRunPath = path_1.default.posix.join(localPath, maestro_paths_1.PLAYBOOKS_DIR);
    await promises_1.default.mkdir(autoRunPath, { recursive: true });
    // Names already written in this batch, so two references that reduce to the
    // same file name do not overwrite each other.
    const usedFileNames = new Set();
    for (const doc of documentPaths) {
        // The name is link text from the issue body, so reduce it to a bare file
        // name before joining it onto the Auto Run docs directory.
        const safeFileName = (0, shared_1.toSafeDocumentFileName)(doc.name);
        if (!safeFileName) {
            logger_1.logger.warn('Skipping document with unusable name', LOG_CONTEXT, { name: doc.name });
            continue;
        }
        const uniqueFileName = (0, shared_1.uniqueDocumentFileName)(safeFileName, usedFileNames);
        if (!uniqueFileName) {
            logger_1.logger.warn('Skipping document, cannot find a free file name', LOG_CONTEXT, {
                name: doc.name,
            });
            continue;
        }
        if (uniqueFileName !== safeFileName) {
            logger_1.logger.info('Renamed document to avoid a name collision', LOG_CONTEXT, {
                name: doc.name,
                to: uniqueFileName,
            });
        }
        const destPath = path_1.default.posix.join(autoRunPath, uniqueFileName);
        if (doc.isExternal) {
            // Download external file (GitHub attachment)
            logger_1.logger.info('Downloading external document', LOG_CONTEXT, { name: doc.name, url: doc.path });
            const success = await downloadFile(doc.path, destPath);
            if (!success) {
                logger_1.logger.warn('Failed to download document, skipping', LOG_CONTEXT, { name: doc.name });
            }
        }
        else {
            // Copy from repo using Node.js fs API
            const sourcePath = path_1.default.posix.join(localPath, doc.path);
            try {
                await promises_1.default.copyFile(sourcePath, destPath);
            }
            catch (error) {
                logger_1.logger.warn('Failed to copy document', LOG_CONTEXT, {
                    name: doc.name,
                    source: sourcePath,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        }
    }
    return autoRunPath;
}
/**
 * Start a Symphony contribution.
 *
 * Flow:
 * 1. Clone the repository (shallow)
 * 2. Create a new branch
 * 3. Create an empty commit
 * 4. Push the branch
 * 5. Create a draft PR (claims the issue via "Closes #N")
 * 6. Set up Auto Run documents
 */
async function startContribution(options) {
    const { repoSlug, repoUrl, localPath, branchName, issueNumber, issueTitle, documentPaths, onStatusChange, } = options;
    try {
        // 1. Clone
        onStatusChange?.('cloning');
        if (!(await cloneRepo(repoUrl, localPath))) {
            return { success: false, error: 'Clone failed' };
        }
        // 2. Create branch
        onStatusChange?.('setting_up');
        if (!(await createBranch(localPath, branchName))) {
            await cleanupLocalRepo(localPath);
            return { success: false, error: 'Branch creation failed' };
        }
        // 2.5. Fork setup - detect if user needs a fork for push access
        logger_1.logger.info('Checking fork requirements', LOG_CONTEXT, { repoSlug });
        const forkResult = await (0, symphony_fork_1.ensureForkSetup)(localPath, repoSlug);
        if (forkResult.error) {
            await cleanupLocalRepo(localPath);
            return { success: false, error: `Fork setup failed: ${forkResult.error}` };
        }
        if (forkResult.isFork) {
            logger_1.logger.info('Using fork for contribution', LOG_CONTEXT, {
                forkSlug: forkResult.forkSlug,
                upstreamSlug: repoSlug,
            });
        }
        else {
            logger_1.logger.info('User has push access, no fork needed', LOG_CONTEXT, { repoSlug });
        }
        // 2.6. Configure git user for commits
        await configureGitUser(localPath);
        // 3. Empty commit
        const commitMessage = `[Symphony] Start contribution for #${issueNumber}`;
        if (!(await createEmptyCommit(localPath, commitMessage))) {
            await cleanupLocalRepo(localPath);
            return { success: false, error: 'Empty commit failed' };
        }
        // 4. Push branch
        if (!(await pushBranch(localPath, branchName))) {
            await cleanupLocalRepo(localPath);
            return { success: false, error: 'Push failed' };
        }
        // 5. Create draft PR (cross-fork if needed)
        const forkOwner = forkResult.isFork && forkResult.forkSlug ? forkResult.forkSlug.split('/')[0] : undefined;
        if (forkResult.isFork) {
            logger_1.logger.info('Creating cross-fork draft PR', LOG_CONTEXT, {
                upstreamSlug: repoSlug,
                forkSlug: forkResult.forkSlug,
                branchName,
            });
        }
        const prResult = await createDraftPR(localPath, issueNumber, issueTitle, forkResult.isFork ? repoSlug : undefined, forkOwner);
        if (!prResult.success) {
            await cleanupLocalRepo(localPath);
            return { success: false, error: prResult.error };
        }
        // 6. Setup Auto Run docs
        const autoRunPath = await setupAutoRunDocs(localPath, documentPaths);
        // Ready - actual Auto Run processing happens via session
        onStatusChange?.('running');
        return {
            success: true,
            draftPrUrl: prResult.prUrl,
            draftPrNumber: prResult.prNumber,
            autoRunPath,
            isFork: forkResult.isFork,
            forkSlug: forkResult.forkSlug,
        };
    }
    catch (error) {
        await cleanupLocalRepo(localPath);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error',
        };
    }
}
/**
 * Finalize a contribution by converting draft PR to ready for review.
 */
async function finalizeContribution(localPath, prNumber, issueNumber, issueTitle, upstreamSlug) {
    // Configure git user for commits (in case not already configured)
    await configureGitUser(localPath);
    // Commit all changes
    await (0, execFile_1.execFileNoThrow)('git', ['add', '-A'], localPath);
    const commitMessage = `[Symphony] Complete contribution for #${issueNumber}

Processed all Auto Run documents for: ${issueTitle}`;
    const commitResult = await (0, execFile_1.execFileNoThrow)('git', ['commit', '-m', commitMessage], localPath);
    if (commitResult.exitCode !== 0 && !commitResult.stderr.includes('nothing to commit')) {
        return { success: false, error: `Commit failed: ${commitResult.stderr}` };
    }
    // Push changes (origin points to fork if ensureForkSetup ran)
    const pushResult = await (0, execFile_1.execFileNoThrow)('git', ['push'], localPath);
    if (pushResult.exitCode !== 0) {
        return { success: false, error: `Push failed: ${pushResult.stderr}` };
    }
    // Convert draft to ready for review
    const ghCommand = await (0, cliDetection_1.resolveGhPath)();
    const readyArgs = ['pr', 'ready', prNumber.toString()];
    if (upstreamSlug)
        readyArgs.push('--repo', upstreamSlug);
    const readyResult = await (0, execFile_1.execFileNoThrow)(ghCommand, readyArgs, localPath);
    if (readyResult.exitCode !== 0) {
        return { success: false, error: `Failed to mark PR ready: ${readyResult.stderr}` };
    }
    // Update PR body with completion summary
    const body = `## Symphony Contribution

This PR was created via Maestro Symphony.

Closes #${issueNumber}

---

**Task:** ${issueTitle}

*Contributed by the Maestro Symphony community* 🎵`;
    const editArgs = ['pr', 'edit', prNumber.toString(), '--body', body];
    if (upstreamSlug)
        editArgs.push('--repo', upstreamSlug);
    await (0, execFile_1.execFileNoThrow)(ghCommand, editArgs, localPath);
    // Get final PR URL
    const viewArgs = ['pr', 'view', prNumber.toString(), '--json', 'url', '-q', '.url'];
    if (upstreamSlug)
        viewArgs.push('--repo', upstreamSlug);
    const prInfoResult = await (0, execFile_1.execFileNoThrow)(ghCommand, viewArgs, localPath);
    return {
        success: true,
        prUrl: prInfoResult.stdout.trim(),
    };
}
/**
 * Cancel a contribution by closing the draft PR and cleaning up.
 */
async function cancelContribution(localPath, prNumber, cleanup = true, upstreamSlug) {
    // Close the draft PR
    const ghCommand = await (0, cliDetection_1.resolveGhPath)();
    const closeArgs = ['pr', 'close', prNumber.toString()];
    if (!upstreamSlug) {
        // Only delete branch for non-fork PRs - cross-fork delete-branch fails due to permissions
        closeArgs.push('--delete-branch');
    }
    else {
        closeArgs.push('--repo', upstreamSlug);
    }
    const closeResult = await (0, execFile_1.execFileNoThrow)(ghCommand, closeArgs, localPath);
    if (closeResult.exitCode !== 0) {
        logger_1.logger.warn('Failed to close PR', LOG_CONTEXT, { prNumber, error: closeResult.stderr });
        return {
            success: false,
            error: `Failed to close PR #${prNumber}: ${closeResult.stderr || closeResult.stdout}`,
        };
    }
    // Clean up local directory using Node.js fs API
    if (cleanup) {
        await cleanupLocalRepo(localPath);
    }
    return { success: true };
}
