"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureForkSetup = ensureForkSetup;
const execFile_1 = require("./execFile");
const logger_1 = require("./logger");
const path_prober_1 = require("../agents/path-prober");
const cliDetection_1 = require("./cliDetection");
const LOG_CONTEXT = '[SymphonyFork]';
/**
 * Ensures the user has push access to the repo, forking if necessary.
 * Reconfigures git remotes so `origin` points to the user's fork
 * and `upstream` points to the original repo.
 */
async function ensureForkSetup(repoPath, repoSlug) {
    const env = (0, path_prober_1.getExpandedEnv)();
    const ghCommand = await (0, cliDetection_1.resolveGhPath)();
    // 1. Get authenticated GitHub user
    logger_1.logger.info('Checking GitHub authentication', LOG_CONTEXT);
    const userResult = await (0, execFile_1.execFileNoThrow)(ghCommand, ['api', 'user', '--jq', '.login'], undefined, env);
    if (userResult.exitCode !== 0) {
        logger_1.logger.error('GitHub CLI not authenticated', LOG_CONTEXT, { stderr: userResult.stderr });
        return { isFork: false, error: 'GitHub CLI not authenticated' };
    }
    const ghUser = userResult.stdout.trim();
    // 2. Check if user owns the repo
    const [owner, repoName] = repoSlug.split('/');
    if (owner === ghUser) {
        logger_1.logger.info('User owns the repo, no fork needed', LOG_CONTEXT);
        return { isFork: false };
    }
    // 3. Check push access
    logger_1.logger.info(`Checking push access to ${repoSlug}`, LOG_CONTEXT);
    const accessResult = await (0, execFile_1.execFileNoThrow)(ghCommand, ['api', `repos/${repoSlug}`, '--jq', '.permissions.push'], undefined, env);
    if (accessResult.exitCode === 0 && accessResult.stdout.trim() === 'true') {
        logger_1.logger.info('User has push access, no fork needed', LOG_CONTEXT);
        return { isFork: false };
    }
    // 4. Fork the repo (idempotent)
    logger_1.logger.info(`Forking ${repoSlug}`, LOG_CONTEXT);
    const forkResult = await (0, execFile_1.execFileNoThrow)(ghCommand, ['repo', 'fork', repoSlug, '--clone=false'], undefined, env);
    if (forkResult.exitCode !== 0) {
        // gh repo fork returns non-zero if fork already exists but prints to stderr - check for that
        const alreadyExists = forkResult.stderr.includes('already exists');
        if (!alreadyExists) {
            logger_1.logger.error('Failed to fork repo', LOG_CONTEXT, { stderr: forkResult.stderr });
            return { isFork: false, error: `Failed to fork repo: ${forkResult.stderr}` };
        }
        logger_1.logger.info('Fork already exists', LOG_CONTEXT);
    }
    // 5. Get fork clone URL
    const forkSlug = `${ghUser}/${repoName}`;
    logger_1.logger.info(`Getting clone URL for ${forkSlug}`, LOG_CONTEXT);
    const urlResult = await (0, execFile_1.execFileNoThrow)(ghCommand, ['api', `repos/${forkSlug}`, '--jq', '.clone_url'], undefined, env);
    if (urlResult.exitCode !== 0) {
        logger_1.logger.error('Failed to get fork clone URL', LOG_CONTEXT, { stderr: urlResult.stderr });
        return { isFork: false, error: `Failed to get fork clone URL: ${urlResult.stderr}` };
    }
    const forkCloneUrl = urlResult.stdout.trim();
    // 6. Reconfigure remotes
    logger_1.logger.info('Reconfiguring git remotes', LOG_CONTEXT);
    const renameResult = await (0, execFile_1.execFileNoThrow)('git', ['remote', 'rename', 'origin', 'upstream'], repoPath);
    if (renameResult.exitCode !== 0) {
        // Fallback: upstream already exists, just set origin URL
        logger_1.logger.warn('Could not rename origin to upstream, trying set-url fallback', LOG_CONTEXT, {
            stderr: renameResult.stderr,
        });
        const setUrlResult = await (0, execFile_1.execFileNoThrow)('git', ['remote', 'set-url', 'origin', forkCloneUrl], repoPath);
        if (setUrlResult.exitCode !== 0) {
            logger_1.logger.error('Failed to set origin URL', LOG_CONTEXT, { stderr: setUrlResult.stderr });
            return { isFork: false, error: `Failed to reconfigure remotes: ${setUrlResult.stderr}` };
        }
    }
    else {
        const addResult = await (0, execFile_1.execFileNoThrow)('git', ['remote', 'add', 'origin', forkCloneUrl], repoPath);
        if (addResult.exitCode !== 0) {
            logger_1.logger.error('Failed to add origin remote', LOG_CONTEXT, { stderr: addResult.stderr });
            return { isFork: false, error: `Failed to add origin remote: ${addResult.stderr}` };
        }
    }
    // Set HEAD for origin so getDefaultBranch() works correctly with fork remotes
    await (0, execFile_1.execFileNoThrow)('git', ['remote', 'set-head', 'origin', '-a'], repoPath);
    logger_1.logger.info(`Fork setup complete: ${forkSlug}`, LOG_CONTEXT);
    return { isFork: true, forkSlug };
}
