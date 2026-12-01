"use strict";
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
exports.dshPatch = dshPatch;
exports.queryDshCatalog = queryDshCatalog;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const crypto_1 = require("crypto");
const js_yaml_1 = require("js-yaml");
const execFile_1 = require("../utils/execFile");
let scratch;
const patchFiles = new Map();
const inFlight = new Map();
const plainSchema = js_yaml_1.CORE_SCHEMA.extend([
    new js_yaml_1.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: () => undefined }),
]);
function fields(value, names) {
    return Object.fromEntries(names.filter((k) => Object.prototype.hasOwnProperty.call(value, k)).map((k) => [k, value[k]]));
}
/** Copy only official route metadata. The Harness itself resolves the credential reference. */
function desktopOpenAI(home) {
    const file = path.join(home, 'profiles', 'desktop', 'cordis.patch.yml');
    if (!fs.existsSync(file))
        return undefined;
    const rows = (0, js_yaml_1.load)(fs.readFileSync(file, 'utf8'), { schema: plainSchema });
    let route;
    if (Array.isArray(rows))
        for (const row of rows)
            if (row?.id === 'llm-pi-ai')
                route = row.config?.providers?.openai;
    if (!route)
        return undefined;
    const url = route.baseUrl ?? route.baseURL;
    if (url && new URL(String(url)).origin !== 'https://api.openai.com')
        return undefined;
    if (route.apiKeyEnv && !/^[A-Z_][A-Z0-9_]*$/i.test(String(route.apiKeyEnv)))
        return undefined;
    const profile = fields(route, [
        'displayName',
        'apiKeyEnv',
        'reasoning',
        'defaultInput',
        'defaultContextWindow',
        'defaultMaxTokens',
    ]);
    if (Array.isArray(route.models))
        profile.models = route.models.map((m) => fields(m, ['id', 'name', 'input', 'contextWindow', 'maxTokens', 'reasoningEfforts']));
    return profile;
}
function dshPatch(mode, openai = false, home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')) {
    const route = openai ? desktopOpenAI(home) : undefined;
    const digest = (0, crypto_1.createHash)('sha256')
        .update(JSON.stringify(route ?? null))
        .digest('hex')
        .slice(0, 24);
    const key = mode + '-' + digest;
    const existing = patchFiles.get(key);
    if (existing)
        return existing;
    if (!scratch) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-dsh-'));
        for (const helper of ['catalog.mjs', 'run.mjs'])
            fs.copyFileSync(path.join(__dirname, 'deepseek-harness', helper), path.join(dir, helper));
        scratch = dir;
        process.once('exit', () => {
            try {
                fs.rmSync(dir, { recursive: true, force: true });
            }
            catch { }
        });
    }
    let body;
    if (mode === 'moderator') {
        // Maestro schedules each moderator turn. A Harness goal would enqueue another
        // turn while its one-shot runner is finalizing the requested reply.
        body = '- id: goal-round-driver\n  disabled: true\n- id: tool-goal\n  disabled: true\n';
    }
    else {
        const plugin = JSON.stringify(path.join(scratch, mode + '.mjs').replace(/\\/g, '/'));
        body =
            '- id: headless-runner\n  disabled: true\n- insert:\n    - id: maestro-dsh-' +
                mode +
                '\n      name: ' +
                plugin +
                '\n';
        if (mode === 'run')
            body +=
                '      inject: [headlessStartup]\n      config:\n        task: !!js ctx.headlessStartup.task\n        sessionId: !!js ctx.headlessStartup.sessionId\n        json: !!js ctx.headlessStartup.json\n';
    }
    if (route)
        body +=
            '- id: credentials\n  disabled: false\n- id: llm-pi-ai\n  config: ' +
                JSON.stringify({ providers: { openai: route } }) +
                '\n';
    const file = path.join(scratch, key + '.yml');
    fs.writeFileSync(file, body, { mode: 0o600 });
    patchFiles.set(key, file);
    return file;
}
function queryDshCatalog(command, env) {
    const patch = dshPatch('catalog', true, env.DSH_HOME);
    const key = JSON.stringify([command, patch]);
    const pending = inFlight.get(key);
    if (pending)
        return pending;
    const task = (async () => {
        const batch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
        const args = batch
            ? [
                '-NoLogo',
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                '& $env:MAESTRO_DSH_CLI --profile headless --patch $env:MAESTRO_DSH_PATCH --json -; exit $LASTEXITCODE',
            ]
            : ['--profile', 'headless', '--patch', patch, '--json', '-'];
        const result = await (0, execFile_1.execFileNoThrow)(batch ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : command, args, os.tmpdir(), {
            env: { ...env, MAESTRO_DSH_CLI: command, MAESTRO_DSH_PATCH: patch },
            input: '',
            timeout: 30000,
        });
        const line = result.stdout.split(/\r?\n/).find((l) => l.startsWith('MAESTRO_DSH_CATALOG '));
        if (result.exitCode !== 0 || !line)
            throw Error('无法读取 DeepSeek Harness 模型目录。');
        const rows = JSON.parse(line.slice('MAESTRO_DSH_CATALOG '.length));
        if (!Array.isArray(rows) ||
            !rows.every((r) => typeof r.id === 'string' &&
                Array.isArray(r.efforts) &&
                r.efforts.every((e) => typeof e === 'string')))
            throw Error('Harness 模型目录格式异常。');
        return rows;
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, task);
    return task;
}
