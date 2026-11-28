"use strict";
/**
 * Codex `visualize` content references, rendered inline.
 *
 * Codex's bundled `visualize` plugin (OpenAI, `openai-bundled/visualize`) has
 * the model write an HTML FRAGMENT to disk and then emit
 * `U+E200 visualize U+E202 {"path": ...} U+E201` in its reply. The Codex app
 * wraps that fragment in the skill's own stylesheet, component kit, and host
 * bridge, and runs it in a sandboxed frame.
 *
 * This is the same wrapping, done the way the skill's `scripts/render.py` does
 * it: the assets are read from the user's OWN Codex install at render time,
 * never shipped with Maestro (they are OpenAI's, and they move with the plugin
 * version the model was prompted against). The result is registered as a
 * Concerto document on the `visualization` surface, which serves it under its
 * own scheme and CSP - see `CODEX_VISUALIZATION_CSP`.
 *
 * Local agents only. An SSH agent's fragment and its Codex install both live on
 * the remote host, and the renderer falls back to the file chip there.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_CODEX_VISUALIZATION_FRAGMENT_BYTES = void 0;
exports.findVisualizeAssetsDir = findVisualizeAssetsDir;
exports.readVisualizeAssets = readVisualizeAssets;
exports.defaultVisualizationTitle = defaultVisualizationTitle;
exports.buildCodexVisualizationDocument = buildCodexVisualizationDocument;
exports.loadCodexVisualization = loadCodexVisualization;
const crypto_1 = require("crypto");
const fsp = __importStar(require("fs/promises"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const provider_account_dirs_1 = require("./agents/provider-account-dirs");
const concerto_html_1 = require("./concerto-html");
const instances_1 = require("./stores/instances");
const getters_1 = require("./stores/getters");
/** Same cap as the skill's `render.py`; the skill tells the model about it. */
exports.MAX_CODEX_VISUALIZATION_FRAGMENT_BYTES = 1000000;
const DOCUMENT_MARKUP = /<!doctype\s|<\s*(?:html|head|body)(?:\s|>)/i;
const FRAGMENT_PLACEHOLDER = '<!--__INLINE_VISUALIZATION_FRAGMENT__-->';
const VISUALIZE_PLUGIN_DIR = path.join('plugins', 'cache', 'openai-bundled', 'visualize');
const ASSETS_SUBDIR = path.join('skills', 'visualize', 'assets');
function compareVersions(a, b) {
    const pa = a.split('.').map((part) => Number.parseInt(part, 10) || 0);
    const pb = b.split('.').map((part) => Number.parseInt(part, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
        const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (diff !== 0)
            return diff;
    }
    return 0;
}
/** The newest installed visualize plugin's asset dir under one Codex home. */
async function findVisualizeAssetsDir(codexHome) {
    const pluginRoot = path.join(codexHome, VISUALIZE_PLUGIN_DIR);
    let versions;
    try {
        versions = await fsp.readdir(pluginRoot);
    }
    catch {
        return null;
    }
    for (const version of versions.sort(compareVersions).reverse()) {
        const dir = path.join(pluginRoot, version, ASSETS_SUBDIR);
        try {
            await fsp.access(path.join(dir, 'visualize.css'));
            return dir;
        }
        catch {
            // Partially extracted or a different layout; try the next version.
        }
    }
    return null;
}
async function readVisualizeAssets(dir) {
    const read = (name) => fsp.readFile(path.join(dir, name), 'utf8');
    const [stylesheet, kit, hostBridge, calendar] = await Promise.all([
        read('visualize.css'),
        read('visualize.html'),
        read('standalone-host-bridge.js'),
        read('calendar.js').catch(() => null),
    ]);
    return { stylesheet, kit, hostBridge, calendar };
}
function escapeHtml(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
/** A script body that cannot close its own `<script>` element early. */
function inlineScript(source) {
    return `<script>${source.replace(/<\/script/gi, '<\\/script')}</script>`;
}
/** `dropdown-hints.html` -> `Dropdown Hints`, as `render.py` titles it. */
function defaultVisualizationTitle(fragmentPath) {
    const stem = path.basename(fragmentPath, path.extname(fragmentPath));
    const words = stem.replace(/[-_]/g, ' ').split(/\s+/).filter(Boolean);
    return (words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ') ||
        'Visualization');
}
/**
 * The inner frame document `render.py` builds, minus its standalone shell:
 * Maestro's renderer IS the shell, so it answers the bridge's MessageChannel
 * itself. Widget state is reported as non-persistent, which the bridge treats
 * as a normal mode rather than an error.
 *
 * Every substitution uses a function replacer: a fragment is agent-authored
 * and full of `$`, and a string replacer would expand `$&` and `$'` inside it.
 */
function buildCodexVisualizationDocument(fragment, title, assets) {
    const calendar = assets.calendar && /\bviz-calendar\b/i.test(fragment) ? inlineScript(assets.calendar) : '';
    const body = assets.kit.replace(FRAGMENT_PLACEHOLDER, () => calendar + fragment);
    const widgetState = JSON.stringify({ widgetState: null, statePersistence: 'none' }).replace(/</g, '\\u003c');
    return [
        '<!doctype html>',
        '<html lang="en" data-visualize-standalone>',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<meta name="referrer" content="no-referrer">',
        `<title>${escapeHtml(title)}</title>`,
        `<style>${assets.stylesheet.replace(/<\/style/gi, '<\\/style')}\nhtml>body{padding:0}</style>`,
        '</head>',
        '<body>',
        `<script type="application/json" id="codex-visualization-widget-state">${widgetState}</script>`,
        inlineScript(assets.hostBridge),
        body,
        '</body>',
        '</html>',
        '',
    ].join('\n');
}
/** Read a fragment under the same rules `render.py` enforces. */
async function readFragment(fragmentPath) {
    const stat = await fsp.lstat(fragmentPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error('The visualization path is not a regular file');
    }
    if (stat.size > exports.MAX_CODEX_VISUALIZATION_FRAGMENT_BYTES) {
        throw new Error('The visualization exceeds the 1 MB size limit');
    }
    const fragment = await fsp.readFile(fragmentPath, 'utf8');
    if (DOCUMENT_MARKUP.test(fragment)) {
        throw new Error('The visualization is a complete HTML document, not a fragment');
    }
    return fragment;
}
function storedSession(sessionId) {
    if (!sessionId || !(0, instances_1.isInitialized)())
        return undefined;
    const sessions = (0, getters_1.getSessionsStore)().get('sessions', []);
    return sessions.find((s) => s?.id === sessionId);
}
/** The agent's own CODEX_HOME first, then the default, deduplicated. */
function candidateCodexHomes(sessionId) {
    const homes = new Set();
    const own = sessionId ? (0, provider_account_dirs_1.resolveAgentAccountDir)(sessionId) : undefined;
    if (own)
        homes.add(own);
    homes.add(path.join(os.homedir(), '.codex'));
    return [...homes];
}
async function loadCodexVisualization(request) {
    const { sessionId, path: fragmentPath, title } = request;
    if (typeof fragmentPath !== 'string' || !path.isAbsolute(fragmentPath)) {
        return { ok: false, reason: 'invalid', message: 'The visualization path is not absolute' };
    }
    const session = storedSession(sessionId);
    const ssh = session?.sessionSshRemoteConfig;
    if (ssh?.enabled) {
        return {
            ok: false,
            reason: 'remote',
            message: 'Visualizations from agents on an SSH remote are not rendered inline',
        };
    }
    let assetsDir = null;
    for (const home of candidateCodexHomes(sessionId)) {
        assetsDir = await findVisualizeAssetsDir(home);
        if (assetsDir)
            break;
    }
    if (!assetsDir) {
        return {
            ok: false,
            reason: 'no-runtime',
            message: "Codex's visualize plugin was not found in this agent's CODEX_HOME",
        };
    }
    let fragment;
    try {
        fragment = await readFragment(fragmentPath);
    }
    catch (error) {
        const code = error.code;
        return {
            ok: false,
            reason: code === 'ENOENT' ? 'not-found' : 'invalid',
            message: code === 'ENOENT'
                ? 'The visualization file no longer exists'
                : String(error.message),
        };
    }
    const assets = await readVisualizeAssets(assetsDir);
    const html = buildCodexVisualizationDocument(fragment, title?.trim() || defaultVisualizationTitle(fragmentPath), assets);
    // Keyed by path so every message pointing at one file shares a document.
    const id = (0, crypto_1.createHash)('sha256').update(fragmentPath).digest('hex').slice(0, 32);
    const revision = (0, concerto_html_1.registerCodexVisualizationDocument)(id, html);
    return { ok: true, id, revision };
}
