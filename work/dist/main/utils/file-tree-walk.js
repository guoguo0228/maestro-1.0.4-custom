'use strict';

const { LOCAL_IGNORE_DEFAULTS, shouldIgnore, parseGitignoreContent } = require('../../shared/globUtils');
const { walkGuardedFileTree } = require('../security/maestro-adapter/tree-walk-guard');
const { createTreeReadEvaluator } = require('../security/policy');

async function walkLocalFileTree(rootPath, options = {}) {
  return walkGuardedFileTree(rootPath, {
    ...options,
    ignorePatterns: options.ignorePatterns ?? LOCAL_IGNORE_DEFAULTS,
    createReadEvaluator: createTreeReadEvaluator,
    shouldIgnore,
    parseGitignoreContent,
  });
}

// A window can supersede its own request without cancelling another window's
// view of the same scan. Only identical in-flight views share a result.
function createFileTreeRequestHandler(walk = walkLocalFileTree) {
  const byWindow = new Map();
  const scans = new Map();

  return function readDirTree(event, root, options = {}) {
    const sender = event.sender;
    const id = sender.id;
    const view = {
      maxDepth: options.maxDepth,
      maxEntries: options.maxEntries,
      expandedPaths: options.expandedPaths,
      ignorePatterns: options.ignorePatterns,
      honorGitignore: options.honorGitignore,
    };
    const key = JSON.stringify([root, view]);
    const previous = byWindow.get(id);
    if (previous?.key === key) return previous.result;
    previous?.cancel();

    let scan = scans.get(key);
    if (!scan) {
      const controller = new AbortController();
      const result = Promise.resolve().then(() => walk(root, { ...view, signal: controller.signal }));
      scan = { controller, result, clients: 0 };
      scans.set(key, scan);
    }
    scan.clients++;
    let rejectClient;
    const cancelled = new Promise((_, reject) => { rejectClient = reject; });
    function release() {
      if (byWindow.get(id) !== client) return;
      byWindow.delete(id);
      sender.removeListener?.('destroyed', cancel);
      if (--scan.clients === 0) {
        if (scans.get(key) === scan) scans.delete(key);
        scan.controller.abort();
      }
    }
    function cancel() {
      release();
      const error = new Error('File tree request superseded or window closed');
      error.name = 'AbortError';
      rejectClient(error);
    }
    const client = { key, cancel, result: Promise.race([scan.result, cancelled]).finally(release) };
    byWindow.set(id, client);
    sender.once?.('destroyed', cancel);
    return client.result;
  };
}

module.exports = { walkLocalFileTree, createFileTreeRequestHandler };
