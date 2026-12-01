'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const classifier = require('../policy/tool-classifier');
const {evaluateFileOperation, loadAgentSecurityPolicy, agentPolicyFromSnapshot} = require('../policy/path-boundary');
const {createApprovalLedger} = require('../policy/approval-ledger');
const {appendAuditEntry, buildProtectionAuditFields} = require('../policy');
const {parseCommand} = require('./command-parser');
const {reviewNativeAction} = require('./native-action-review');
const {createExecPolicyAdapter} = require('./execpolicy-adapter');
const {createGuardianReviewer, fallback} = require('./guardian-reviewer');

const TIERS = ['READ', 'WRITE', 'DESTRUCTIVE', 'UNKNOWN'];
const RISKS = ['low', 'medium', 'high', 'critical'];
// Least to most restrictive across all endpoints, including source and destination.
const ZONES = ['work_zone', 'session_dir', 'soft_protected', 'outside', 'hard_redline'];
const sourceKeys = ['path', 'filePath', 'file_path', 'dirPath', 'folderPath', 'directory', 'targetPath'];
const fromKeys = ['sourcePath', 'source', 'src', 'from', 'fromPath', 'oldPath', 'path', 'filePath'];
const toKeys = ['destPath', 'destinationPath', 'destination', 'dest', 'dst', 'to', 'toPath', 'newPath', 'targetPath'];
const modifiers = ['overwrite', 'recursive', 'recurse', 'force'];
const operations = new Map();
function register(op, names) {
    for (const name of names.split(' ')) operations.set(name, op);
}
register('read', 'fs:read fs:readFile Read read read_file readfile read_text_file read-text-file');
register('stat', 'fs:stat fs:exists stat_file get_file_info file_info');
register('list', 'fs:readDir fs:list fs:readdir list_directory list_files list_dir');
register('tree', 'fs:readDirTree fs:tree');
register('count', 'fs:countItems fs:count');
register('size', 'fs:directorySize fs:size');
register('compress', 'fs:compressFolder fs:compress');
register('drag', 'fs:startDragOut');
register('write', 'fs:writeFile fs:write fs:writeImageFile fs:create Write write write_file writefile write_text_file write-text-file create_file');
register('edit', 'Edit edit_file editfile');
register('append', 'fs:append append_file appendfile');
register('mkdir', 'fs:mkdir mkdir mkdirp');
register('copy', 'fs:copyPath fs:copy copy_file copyfile');
register('rename', 'fs:rename rename_file renamefile');
register('move', 'fs:move move_file movefile');
register('delete', 'fs:delete fs:trashItem fs:trash shell:trashItem delete delete_file remove_file trash_item');
register('deleteMany', 'fs:deleteMany fs:delete-many delete_many');
const tierName = {read:'fs:read', stat:'fs:stat', list:'fs:list', write:'fs:write', edit:'edit_file', append:'fs:append',
    tree:'fs:readDirTree', count:'fs:countItems', size:'fs:directorySize', compress:'fs:compressFolder', drag:'fs:read',
    mkdir:'fs:mkdir', copy:'fs:copy', rename:'fs:rename', move:'fs:move', delete:'fs:delete', deleteMany:'fs:deleteMany'};
// Positional IPC must retain its original digest for the ledger. These names
// only describe the slots from filesystem.js after Electron's event argument.
const ipcSlots = new Map(Object.entries({
    'fs:readDir':['dirPath','sshRemoteId'], 'fs:readDirTree':['dirPath','options'],
    'fs:readFile':['filePath','sshRemoteId','requestId'], 'fs:stat':['filePath','sshRemoteId'],
    'fs:countItems':['dirPath','sshRemoteId'], 'fs:directorySize':['dirPath','sshRemoteId','ignorePatterns','honorGitignore'],
    'fs:writeFile':['filePath','content','sshRemoteId'], 'fs:writeImageFile':['filePath','dataUrl','sshRemoteId'],
    'fs:mkdir':['dirPath','sshRemoteId'], 'fs:rename':['oldPath','newPath','sshRemoteId'],
    'fs:copyPath':['sourcePath','destPath','options'], 'fs:delete':['targetPath','options'],
    'fs:deleteMany':['targetPaths','options'], 'fs:compressFolder':['folderPath','options'],
    'fs:fetchImageAsBase64':['url'], 'fs:startDragOut':['paths'], 'shell:trashItem':['targetPath']
}));
const directoryOperations = new Set(['list','tree','count','size','compress']);
const commandTools = new Set(('bash sh powershell pwsh cmd terminal exec execute exec_command shell shell_command ' +
    'run_command runcommand execute_command terminal_run spawn spawn_process process:spawn process.spawn').split(' '));
const networkTools = new Set(('web_search web_fetch fetch_url http_get http_request httprequest fetch request curl wget ' +
    'invoke_webrequest invoke-restmethod fs:fetchImageAsBase64').split(' '));
const cmdKeys = ['argv', 'cmd', 'command', 'shellCommand', 'shell_command', 'commands'];

function verdict(stage, decision, risk, reason, userAuthorization = 'unknown') {
    return {stage, decision, risk, reason, userAuthorization};
}
function highest(a, b) {
    return RISKS[Math.max(RISKS.indexOf(a), RISKS.indexOf(b))];
}
// requestId is the stable HOST permission-event id, distinct from the ledger's generated id.
function approvalSubject(subject, cwd, paths, requestId, scopeNonce, protection) {
    if ([subject, cwd, requestId].some(s => typeof s !== 'string' || !s.trim()) || !Array.isArray(paths)) {
        throw Error('缺少会话或权限事件身份');
    }
    const fields = [subject, cwd, paths, requestId];
    if (scopeNonce !== undefined) {
        if (typeof scopeNonce !== 'string' || !/^[a-f0-9]{32}$/.test(scopeNonce)) throw Error('授权范围标识无效');
        fields.push(scopeNonce);
    }
    if (protection?.protectionLevel === 'provider_sandbox') {
        fields.push([protection.protectionLevel, protection.providerAgentId]);
    }
    return crypto.createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

function protectionFields(request, context) {
    const fields = {};
    // Read only protection metadata. Tool arguments never establish host execution capabilities.
    for (const source of [request, context]) {
        const nested = source?.protectionContext;
        if (nested !== undefined && (!nested || typeof nested !== 'object' || Array.isArray(nested))) {
            throw Error('保护上下文无效');
        }
        for (const entry of [source, nested]) {
            if (!entry) continue;
            for (const key of ['protectionLevel', 'filesystemBoundary', 'providerAgentId', 'coverageScope']) {
                if (!Object.hasOwn(entry, key) || entry[key] === undefined) continue;
                if (['protectionLevel','providerAgentId'].includes(key) && key in fields && fields[key] !== entry[key]) {
                    throw Error('请求与会话的保护上下文不匹配');
                }
                fields[key] = entry[key];
            }
        }
    }
    if (fields.protectionLevel === undefined && fields.providerAgentId === undefined && fields.coverageScope === undefined &&
        request?.protectionContext === undefined && context.protectionContext === undefined) return {};
    if (fields.coverageScope !== undefined) fields.coverageScope = snapshot(fields.coverageScope, false);
    return buildProtectionAuditFields(fields);
}

// The digest is defined over plain relay JSON. Reject values A's canonicalizer would
// truncate or coerce, and take one private snapshot before the first await.
function snapshot(input, positional) {
    if (!input || typeof input !== 'object' || (Array.isArray(input) && !positional)) throw Error('工具参数类型无效');
    let count = 0;
    function visit(value, depth) {
        if (++count > 30000 || depth > 40) throw Error('工具输入超限');
        if (value === null || typeof value === 'boolean' || Number.isFinite(value) ||
            (value === undefined && positional && depth === 1)) return;
        if (typeof value === 'string' && !value.includes('\0')) return;
        if (typeof value !== 'object' || !value) throw Error('不是 JSON 数据');
        const array = Array.isArray(value);
        if (!array && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw Error('参数原型无效');
        if (array && (Object.getPrototypeOf(value) !== Array.prototype || value.length !== Object.keys(value).length)) throw Error('无效数组');
        for (const key of Object.keys(value)) {
            if (['__proto__', 'constructor', 'prototype', 'toJSON'].includes(key) || key.includes('\0')) throw Error('无效参数键');
            const prop = Object.getOwnPropertyDescriptor(value, key);
            if (!Object.hasOwn(prop, 'value')) throw Error('非法属性');
            visit(prop.value, depth + 1);
        }
    }
    visit(input, 0);
    const text = JSON.stringify(input);
    if (Buffer.byteLength(text) > 1024 * 1024) throw Error('工具输入过长');
    return JSON.parse(text);
}

function strings(list, max = 256) {
    if (!Array.isArray(list) || list.length > max || list.some(s => typeof s !== 'string' || !s || s.includes('\0'))) {
        throw Error('无效的参数列表');
    }
    return list;
}
function absoluteTarget(raw, cwd) {
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 4096 || /[\u0000-\u001f]/u.test(raw)) throw Error('无效路径');
    if (process.platform === 'win32') {
        const tail = raw.replace(/^[a-z]:[\\/]/i, '');
        if (/^(?:[\\/]|[a-z]:(?![\\/]))/i.test(raw) || /[:*?"<>|]/u.test(tail) ||
            tail.split(/[\\/]/).some(part => part !== '.' && part !== '..' &&
                (/[ .]$/.test(part) || /^(?:con|prn|aux|nul|(?:lpt|com)[1-9¹²³])(?:\.|$)/i.test(part)))) {
            throw Error('需要无歧义的本地文件系统路径');
        }
    }
    // Keep ".." until the filesystem has resolved any intervening junction.
    return path.isAbsolute(raw) ? raw : cwd + path.sep + raw;
}
function within(file, root) {
    const rel = path.relative(root, file);
    return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}
function protectedName(file) {
    return /(?:^|[\\/])\.(?:ssh|gemini|codex)(?:[\\/]|$)/i.test(file) ||
        /^(?:\.env(?:\..*)?|id_(?:rsa|ed25519).*|.*credentials.*|.*\.(?:pem|key|pfx|p12))$/i.test(path.basename(file));
}
function onePath(args, keys) {
    const values = [...new Set(keys.filter(k => Object.hasOwn(args, k)).map(k => args[k]))];
    if (values.length !== 1 || typeof values[0] !== 'string') throw Error('路径缺失或存在相互矛盾的路径');
    return values[0];
}
function hasOnlyKeys(obj, keys) {
    return Object.keys(obj).every(k => keys.includes(k));
}

// Only fast-path operations with a complete local IPC/agent schema. Remote
// options, alternate roots, and opaque tool-specific options need another guard.
function fileShape(op, args, ctx) {
    if (!op) return {paths:[], complete:false};
    const two = ['copy', 'rename', 'move', 'compress'].includes(op);
    const many = op === 'deleteMany' || op === 'drag';
    const source = [...fromKeys, 'folderPath', 'dirPath'];
    const dest = toKeys.filter(key => key !== 'targetPath');
    // C names the input targetPath and the output destPath. Legacy callers
    // name the input sourcePath and the output targetPath.
    if (dest.some(key => Object.hasOwn(args, key)) || op === 'compress') source.push('targetPath');
    else dest.push('targetPath');
    const keys = two ? [...source, ...dest] : many ? ['paths', 'targetPaths'] : sourceKeys;
    let paths;
    let archivePinned = true;
    if (op === 'compress') {
        const folder = onePath(args, source);
        const explicit = dest.some(key => Object.hasOwn(args, key)) ? onePath(args, dest) : null;
        const actual = ctx.archiveDestination;
        const target = explicit ?? actual ?? path.join(path.dirname(folder), path.basename(folder) + '.zip');
        paths = [folder, target];
        archivePinned = typeof actual === 'string' && path.isAbsolute(actual) &&
            path.relative(actual, absoluteTarget(target, ctx.cwd)) === '';
    } else if (two) paths = [onePath(args, source), onePath(args, dest)];
    else if (many) {
        if (Object.hasOwn(args, 'paths') === Object.hasOwn(args, 'targetPaths')) throw Error('批量路径无效');
        paths = strings(args.targetPaths ?? args.paths);
        if (!paths.length) throw Error('批量路径为空');
    } else paths = [onePath(args, keys)];
    const options = args.options ?? {};
    if (options === null || typeof options !== 'object' || Array.isArray(options)) throw Error('文件选项无效');
    const contentKeys = op === 'edit' ? ['old_string','new_string'] :
        ['write', 'append'].includes(op) ? ['content', 'text', 'dataUrl'] : [];
    const readKeys = op === 'read' ? ['offset','limit'] : [];
    const editKeys = op === 'edit' ? ['replace_all'] : [];
    const viewKeys = op === 'tree' ? ['expandedPaths','maxDepth','maxEntries','ignorePatterns','honorGitignore'] :
        op === 'size' ? ['ignorePatterns','honorGitignore'] : [];
    function validView(obj) {
        const boundedInteger = (value, max) => value === undefined || Number.isSafeInteger(value) && value >= 0 && value <= max;
        return ['ignorePatterns','expandedPaths'].every(k => obj[k] === undefined || Array.isArray(obj[k]) &&
            obj[k].length <= 10000 && obj[k].every(v => typeof v === 'string' && v.length <= 4096)) &&
            boundedInteger(obj.maxDepth,20) && boundedInteger(obj.maxEntries,1000000) &&
            (obj.honorGitignore === undefined || typeof obj.honorGitignore === 'boolean');
    }
    const adapterKeys = ['isDirectory', 'operation', 'sessionDir', ...(op === 'read' ? ['requestId'] : []),
        ...(['delete','deleteMany'].includes(op) ? ['permanent','permanentApproved'] : [])];
    const complete = hasOnlyKeys(args, [...keys, ...modifiers, ...contentKeys, ...readKeys, ...editKeys, ...viewKeys,
        ...adapterKeys, 'options', 'sshRemoteId']) && hasOnlyKeys(options, [...modifiers, ...viewKeys, 'sshRemoteId']) &&
        !args.sshRemoteId && !options.sshRemoteId && validView(args) && validView(options) &&
        (args.operation === undefined || args.operation === op || op === 'list' && args.operation === 'readDir') &&
        (args.sessionDir === undefined || args.sessionDir === null || args.sessionDir === ctx.cwd ||
            (Array.isArray(ctx.sessionDirs) && ctx.sessionDirs.includes(args.sessionDir))) &&
        (args.requestId === undefined || typeof args.requestId === 'string' && args.requestId.length <= 256) &&
        ['isDirectory','permanent','permanentApproved'].every(k => args[k] === undefined || typeof args[k] === 'boolean') &&
        contentKeys.every(k => !Object.hasOwn(args, k) || typeof args[k] === 'string') &&
        readKeys.every(k => !Object.hasOwn(args, k) || Number.isSafeInteger(args[k]) && args[k] >= 0) &&
        editKeys.every(k => !Object.hasOwn(args, k) || typeof args[k] === 'boolean') &&
        modifiers.every(k => [args[k], options[k]].every(v => v === undefined || typeof v === 'boolean'));
    const elevated = args.replace_all === true || modifiers.some(k => args[k] === true || options[k] === true);
    return {paths, complete, elevated, two, archivePinned};
}

function commandShape(name, args, info, cwd) {
    if (!commandTools.has(name) && !info.commands.length) return {inputs:[], complete:false};
    const keys = cmdKeys.filter(k => Object.hasOwn(args, k));
    if (keys.length !== 1) throw Error('命令字段缺失或冲突');
    const key = keys[0];
    const value = args[key];
    const inputs = key === 'commands' && Array.isArray(value) ? strings(value, 32) : [value];
    if (!inputs.length || inputs.some(v => typeof v !== 'string' && !Array.isArray(v))) throw Error('无效命令');
    const workDirsAgree = ['workdir','cwd'].every(k => args[k] === undefined ||
        path.relative(cwd, absoluteTarget(args[k], cwd)) === '');
    return {inputs, complete:commandTools.has(name) && workDirsAgree && hasOnlyKeys(args, [key, 'workdir', 'cwd'])};
}
function containsSecret(args) {
    const text = JSON.stringify(args);
    return /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|(?:bearer\s+[a-z\d._~+/=-]{8,})|(?:https?:\/\/[^/\s"@]+:[^/\s"@]+@)|"(?:authorization|cookie|(?:access|refresh)[_-]?token|api[_-]?key|password|client[_-]?secret)"\s*:|(?:sk-[a-z\d_-]{16,}|gh[pousr]_[a-z\d]{15,})/i.test(text);
}
async function statOrNull(file) {
    try { return await fs.lstat(file); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function physicalTarget(file) {
    let cursor = file;
    const suffix = [];
    while (!(await statOrNull(cursor))) {
        const parent = path.dirname(cursor);
        if (cursor === parent) throw Error('路径无可验证的根目录');
        suffix.push(path.basename(cursor));
        cursor = parent;
    }
    // lstat finds a dangling link; realpath must then succeed. Only genuinely
    // missing leaf components may be carried forward to a future create.
    return path.join(await fs.realpath(cursor), ...suffix.reverse());
}
function describeNetwork(name, args) {
    const remote = Boolean(args.sshRemoteId || args.options?.sshRemoteId);
    if (!remote && !networkTools.has(name)) return null;
    let host = null;
    let carriesUrlData = false;
    try {
        const url = new URL(args.url);
        if (['https:', 'http:'].includes(url.protocol)) {
            host = url.hostname;
            carriesUrlData = Boolean(url.search || url.username || url.password);
        }
    } catch { /* The caller may supply a query or remote profile instead of a URL. */ }
    const method = typeof args.method === 'string' ? args.method.toUpperCase() : 'GET';
    const transfer = remote || carriesUrlData || !['GET','HEAD'].includes(method) || !hasOnlyKeys(args, ['url','method']);
    return {host, method, transfer, remote};
}

function createReviewGateway(options = {}) {
    if (typeof options.dataDir !== 'string' || !path.isAbsolute(options.dataDir)) throw Error('需要主进程提供绝对数据目录');
    const reviewer = createGuardianReviewer({invoker:options.invoker, timeoutMs:options.timeoutMs});
    const classify = options.classifyToolAction ?? classifier.classifyToolAction;
    const boundary = options.evaluateFileOperation ?? evaluateFileOperation;
    const parse = options.parseCommand ?? parseCommand;
    let rules = options.execPolicy;
    let ledger = options.approvalLedger;
    const audit = options.appendAuditEntry ?? (entry => appendAuditEntry(path.join(options.dataDir, 'security-audit.jsonl'), entry));

    async function decide(request, ctx, record, pending) {
        function observeZone(zone) {
            if (ZONES.indexOf(zone) > ZONES.indexOf(record.zone)) record.zone = zone;
        }
        function redline(reason) {
            record.zone = 'hard_redline';
            return verdict('redline', 'deny', 'critical', reason);
        }
        if (ctx.isGuardianReview || ctx.isGuardianSubprocess || ctx.metadata?.guardianInvocation || ctx.signal?.aborted) {
            return verdict('fallback', 'deny', 'high', '审核递归或请求已取消');
        }
        const {toolName} = request;
        if (typeof toolName !== 'string' || !/^[-\w.:/]{1,160}$/u.test(toolName) || !path.isAbsolute(ctx.cwd)) throw Error('工具或工作目录无效');
        if (Object.hasOwn(request, 'args') && Object.hasOwn(request, 'input')) throw Error('工具参数有歧义');
        const slots = ipcSlots.get(toolName);
        const input = request.input ?? request.args ?? {};
        const positional = Array.isArray(input) && Array.isArray(slots);
        const original = snapshot(input, positional);
        record.canonicalDigest = classifier.canonicalDigest(toolName, original);
        let args = original;
        if (positional) {
            if (original.length > slots.length) throw Error('IPC 参数数量无效');
            args = Object.fromEntries(slots.flatMap((name, index) =>
                original[index] == null ? [] : [[name, original[index]]]));
        }
        record.summary = toolName;
        const name = toolName === 'Bash' ? 'bash' : toolName.replace(/^mcp__(?:filesystem|maestro)__/, '').replace(/^fs\./, 'fs:');
        const op = operations.get(name);
        const info = await classify({toolName:op ? tierName[op] : name, args});
        if (!TIERS.includes(info?.tier) || typeof info.requiresReview !== 'boolean' || !Array.isArray(info.commands)) throw Error('分类不可用');
        record.tier = info.tier;
        const shape = fileShape(op, args, ctx);
        if (shape.elevated) record.tier = 'DESTRUCTIVE';
        const commands = commandShape(name, args, info, ctx.cwd);
        const network = describeNetwork(name, args);
        if (network) observeZone('outside');
        if ((network || commands.inputs.length || info.tier === 'UNKNOWN') && containsSecret(args)) {
            return redline('动作可能将凭据交给外部程序或服务');
        }
        let risk = record.tier === 'DESTRUCTIVE' || network?.transfer || op === 'drag' ? 'high' : record.tier === 'READ' && !network ? 'low' : 'medium';
        record.summary = toolName + ' · ' + record.tier;
        // expandedPaths refers to UI expansion state relative to the tree root.
        // The walker's entry guard handles traversal. Treat only operation
        // endpoints as filesystem targets when the complete shape is known.
        const targets = new Set(shape.complete ? shape.paths : [...shape.paths, ...strings(info.paths)]);
        const parsed = [];
        for (const input of commands.inputs) {
            const shell = ['bash', 'sh', 'cmd', 'pwsh', 'powershell'].includes(name) ? name : ctx.shell;
            const cmd = await parse(input, {cwd:ctx.cwd, shell});
            if (!RISKS.includes(cmd?.risk) || typeof cmd.sensitive !== 'boolean' || typeof cmd.ambiguous !== 'boolean' ||
                !Array.isArray(cmd.segments)) throw Error('命令解析不可用');
            if (cmd.sensitive || cmd.risk === 'critical') return redline('命令涉及敏感数据或严重主机风险');
            risk = highest(risk, cmd.risk);
            for (const file of strings(cmd.paths)) targets.add(file);
            for (const segment of cmd.segments) for (const redirection of segment.redirects) targets.add(redirection.path);
            parsed.push(cmd);
        }
        if (parsed.length) targets.add(ctx.cwd);
        if (targets.size > 256) throw Error('目标过多');
        const reports = [];
        const mapped = new Map();
        const policy = ctx.policyConfig ? agentPolicyFromSnapshot(ctx.policyConfig, options.dataDir) : loadAgentSecurityPolicy(options.dataDir);
        for (const file of targets) {
            const absolute = absoluteTarget(file, ctx.cwd);
            // Redlines apply before any automatable or manual decision, including UNKNOWN.
            const read = !parsed.length && (record.tier === 'READ' ||
                (['copy','compress'].includes(op) && file === shape.paths[0] && file !== shape.paths[1]));
            const endpointTier = read ? 'READ' : record.tier === 'DESTRUCTIVE' ? 'DESTRUCTIVE' : 'WRITE';
            const operation = read ? 'read' : endpointTier === 'DESTRUCTIVE' ? 'delete' : 'write';
            const result = await boundary({path:absolute, operation, tier:endpointTier,
                dataDir:options.dataDir, policyConfig:policy, sessionDirs:ctx.sessionDirs ?? []});
            if (!ZONES.includes(result?.zone) || !['allow','ask','deny'].includes(result.decision) ||
                result.allowed !== (result.decision === 'allow') || !path.isAbsolute(result.resolvedTarget)) throw Error('目录评估无效');
            reports.push(result);
            observeZone(result.zone);
            mapped.set(file, result.resolvedTarget);
            if (!record.paths.includes(result.resolvedTarget)) record.paths.push(result.resolvedTarget);
            if (result.zone === 'hard_redline' || [absolute, result.resolvedTarget].some(protectedName) ||
                policy.hardRedlineDirs.some(root => within(absolute, root))) {
                return redline('目标命中禁止访问的目录或文件');
            }
            if (!read && policy.softProtectedDirs.some(root => within(absolute, root))) {
                reports.push({zone:'soft_protected', decision:'ask'});
                observeZone('soft_protected');
            }
        }
        for (const [file, resolved] of mapped) {
            if (path.relative(await physicalTarget(absoluteTarget(file, ctx.cwd)), resolved) !== '') {
                observeZone('outside');
                return verdict('boundary', 'deny', 'high', '目标的物理路径无法一致验证');
            }
        }
        if (reports.some(r => r.decision === 'deny')) return verdict('boundary', 'deny', highest(risk, 'high'), '目录策略禁止此动作');
        const pendingBoundary = reports.some(r => r.decision === 'ask');
        const outside = reports.some(r => r.zone === 'outside');
        if ((ctx.readOnlyMode === true || ctx.permissionMode === 'readonly') && (record.tier !== 'READ' || parsed.length)) {
            return verdict('boundary', 'deny', highest(risk,'medium'), '当前会话仅允许只读工具');
        }
        let needsTreeGuard = directoryOperations.has(op) || args.isDirectory === true && !['mkdir','stat'].includes(op);
        if (op && !network) {
            for (const file of shape.paths) {
                const stat = await statOrNull(mapped.get(file));
                if (stat?.isDirectory() && !['mkdir','stat'].includes(op)) needsTreeGuard = true;
                if (stat && !stat.isDirectory() && (!stat.isFile() || stat.nlink > 1)) {
                    return verdict('boundary', 'deny', 'high', '目标不是可独立验证的普通文件');
                }
                if (stat && (['write','edit'].includes(op) || shape.two && file === shape.paths[1])) record.tier = 'DESTRUCTIVE';
            }
            if (record.tier === 'DESTRUCTIVE') risk = highest(risk, 'high');
            record.summary = toolName + ' · ' + record.tier;
        }

        const {tier} = record;
        let allRulesAllow = parsed.length > 0;
        let humanRule = false;
        for (const command of parsed) {
            if (!command.segments.length) allRulesAllow = false;
            for (const segment of command.segments) {
                const argv = strings(segment.argv, 1024);
                if (!argv.length) throw Error('命令段为空');
                rules ??= createExecPolicyAdapter({dataDir:options.dataDir});
                const match = await rules.check(argv);
                if (!['allow','prompt','no_match','forbidden'].includes(match?.decision)) throw Error('规则服务不可用');
                if (match.ruleHit) record.ruleHit = String(match.ruleHit).slice(0, 192);
                if (match.decision === 'forbidden') return verdict('execpolicy', 'deny', highest(risk, 'high'), '命令被静态规则禁止');
                if (match.decision !== 'allow') allRulesAllow = false;
                humanRule ||= match.requiresHuman === true || match.decision === 'prompt';
            }
        }
        const uncertainCommand = parsed.some(c => c.ambiguous) || commands.inputs.length > 1;
        const boundedExecution = !parsed.length || (commands.complete && ctx.commandSandboxed === true);
        const treeCovered = (!needsTreeGuard || ctx.descendantsGuarded === true) &&
            (op !== 'compress' || shape.archivePinned);
        // Opaque tools require independent enforcement by their adapter. A human
        // receipt cannot establish that a shell/remote backend enforces local paths.
        const networkCovered = network && !network.remote && network.host && ctx.networkBoundaryEnforced === true;
        const executable = treeCovered && boundedExecution && (network ? networkCovered :
            parsed.length ? commands.complete : shape.complete || ctx.toolBoundaryEnforced === true);
        if (ctx.approvalRequestId !== undefined) {
            if (!executable || !/^[a-f0-9]{8}$/.test(ctx.approvalRequestId)) return verdict('ledger', 'deny', 'high', '授权票据无效或动作缺少边界约束');
            ledger ??= createApprovalLedger({dataDir:options.dataDir});
            const subject = approvalSubject(ctx.subject, ctx.cwd, record.paths, ctx.requestId, ctx.approvalScopeNonce, record);
            const id = ctx.approvalRequestId;
            const receipt = await ledger.getRequest(id);
            if (receipt?.id === id && receipt.status === 'approved' && receipt.tool === toolName && receipt.tier === tier &&
                receipt.subject === subject && receipt.digest === record.canonicalDigest) {
                const grant = await ledger.consume({toolName, args:original, subject, requestId:id});
                if (grant?.id === id && grant.digest === record.canonicalDigest && grant.subject === subject) {
                    return verdict('ledger', 'allow', risk, '经当前会话核销一次性授权', 'high');
                }
            }
            return verdict('ledger', 'deny', highest(risk, 'medium'), '授权票据不匹配、已过期或已使用');
        }
        if (pending && executable) Object.assign(pending, {toolName, args:original, tier});
        if (record.protectionLevel === 'provider_sandbox') {
            const ordinaryRead = executable && shape.complete && !network && !parsed.length &&
                !info.requiresReview && tier === 'READ' && risk === 'low' &&
                ['read','stat','list','tree','count','size'].includes(op) && reports.length > 0 &&
                reports.every(report => report.zone === 'work_zone' && report.decision === 'allow');
            if (ordinaryRead) {
                const workspace = await physicalTarget(ctx.cwd);
                if (record.paths.every(file => within(file, workspace))) {
                    return verdict('boundary', 'allow', 'low', '当前工作区内已核实的低风险只读操作');
                }
            }
            return {...fallback(ctx.interactive, '厂商沙箱仅自动放行工作区内已核实的低风险只读操作，此操作需要人工确认',
                highest(risk, 'medium')), stage:'user'};
        }
        if (executable && !pendingBoundary && risk !== 'high' && risk !== 'critical' && tier !== 'UNKNOWN') {
            if (policy.autoReviewEnabled && allRulesAllow && !humanRule && !uncertainCommand) {
                return verdict('execpolicy', 'allow', risk, '命令及目标匹配范围内的授权规则');
            }
            if (!network && !parsed.length && shape.complete && shape.paths.length && ['READ','WRITE'].includes(tier)) {
                return verdict('boundary', 'allow', 'low', '工作范围内的常规文件操作');
            }
        }
        if (humanRule) return {...fallback(ctx.interactive, '命令规则要求人工确认', highest(risk, 'medium')), stage:'execpolicy'};
        if (!policy.autoReviewEnabled || !policy.guardianEnabled) {
            return {...fallback(ctx.interactive,'自动审核或 Guardian 已关闭，需要人工确认',highest(risk,'medium')),stage:'user'};
        }
        // Send categories, physical targets and argument names. File contents,
        // raw argv, URL tokens and network payloads stay out of model and audit records.
        const evidence = {tool:toolName, tier, risk, paths:record.paths, zones:reports.map(r => r.zone),
            commands:parsed.flatMap(c => c.segments.map(({argv}) => ({
                program:path.basename(argv[0]).slice(0,128),
                flags:argv.slice(1).filter(arg => /^--?[a-z][a-z-]{0,32}$/i.test(arg)).slice(0,32),
                argumentCount:argv.length - 1,
            }))), network, uncertainCommand, canonicalDigest:record.canonicalDigest};
        const assessment = await reviewer.review(evidence, ctx);
        if (assessment.decision === 'allow' && (!executable || outside || uncertainCommand || tier === 'UNKNOWN' ||
            (!shape.complete && !commands.complete && !networkCovered) || risk === 'high' || risk === 'critical')) {
            return fallback(ctx.interactive, '需核实操作范围或执行端约束', highest(risk, 'medium'));
        }
        return {...assessment, risk:highest(risk, assessment.risk)};
    }

    async function evaluate(request, context = {}, pending) {
        const start = performance.now();
        if (context.permissionMode !== undefined) {
            try {
                const result = await reviewNativeAction(request, context, {
                    parse, operations, ipcSlots, tierName, commandTools, networkTools, fileShape, commandShape, snapshot,
                });
                return {...result, latencyMs:Math.ceil(performance.now() - start)};
            } catch {
                return {stage:'boundary',decision:'deny',reason:'工具输入无效，无法安全执行',risk:'high',tier:'UNKNOWN',
                    summary:'输入无效',zone:'outside',paths:[],userAuthorization:'unknown',latencyMs:Math.ceil(performance.now()-start)};
            }
        }
        // Context is a separate host-only argument. Never merge tool-controlled input into it.
        const ctx = {...context, interactive:context.interactive === true};
        const record = {canonicalDigest:'', summary:'未识别操作', paths:[], tier:'UNKNOWN'};
        let result;
        try {
            try {
                Object.assign(record, protectionFields(request, ctx));
            } catch (error) {
                Object.assign(record, buildProtectionAuditFields({protectionLevel:'none_blocked', filesystemBoundary:false}));
                throw error;
            }
            result = await decide(request, ctx, record, pending);
        } catch {
            // A failed validation can leave additional endpoints unresolved.
            if (record.zone !== 'hard_redline') record.zone = 'outside';
            result = verdict('fallback', 'deny', 'high', '无法完整验证输入、目录或规则');
        }
        if (ctx.signal?.aborted) result = verdict('fallback', 'deny', 'high', '请求已取消');
        // Commands have a host cwd. Opaque actions with no local target have no verified zone.
        record.zone ??= 'outside';
        const output = {...record, ...result, latencyMs:Math.ceil(performance.now() - start)};
        try {
            const ack = await audit({...output, subject:ctx.subject ?? null, requestId:ctx.requestId ?? null});
            if (ack !== true && ack?.ok !== true) throw Error('审计失败');
            if (ctx.signal?.aborted && output.decision !== 'deny') {
                const cancelled = {...output, ...verdict('fallback','deny',highest(output.risk,'high'),'请求在审计期间取消')};
                const logged = await audit({...cancelled, subject:ctx.subject ?? null, requestId:ctx.requestId ?? null});
                if (logged !== true && logged?.ok !== true) throw Error('审计失败');
                return cancelled;
            }
        } catch {
            return {...output, ...verdict('fallback', 'deny', highest(output.risk, 'high'), '审计日志未写入，已阻止执行')};
        }
        return output;
    }

    // UI entry point. Generate a fresh scope per prompt so even duplicate UI
    // events can never consume a different A grant with the same digest/actor.
    // Keep the returned nonce in the main process, associated with the prompt.
    async function evaluateForApproval(request, context = {}) {
        const pending = {};
        const ctx = {...context};
        const review = await evaluate(request, ctx, pending);
        if (review.decision !== 'ask' || review.stage === 'high-risk') return {review, approval:null};
        if (!pending.toolName) {
            // A UI must never turn an informational ask into an executable
            // grant when the adapter cannot enforce the requested scope.
            const denied = {...review,...verdict('boundary','deny',highest(review.risk,'high'),
                '执行端缺少所需边界约束，无法签发一次性授权')};
            try { await audit({...denied,subject:ctx.subject ?? null,requestId:ctx.requestId ?? null}); }
            catch { /* No grant is issued even if persisting the denial fails. */ }
            return {review:denied,approval:null};
        }
        try {
            const scopeNonce = crypto.randomBytes(16).toString('hex');
            ledger ??= createApprovalLedger({dataDir:options.dataDir});
            const receipt = await ledger.request({...pending, summary:review.summary, reason:review.reason, paths:review.paths,
                subject:approvalSubject(ctx.subject, ctx.cwd, review.paths, ctx.requestId, scopeNonce, review)});
            return {review, approval:{id:receipt.id, scopeNonce}};
        } catch {
            // evaluate() already recorded the ask. Record the subsequent issuance failure too.
            const denied = {...review, ...verdict('fallback','deny',highest(review.risk,'high'),'无法生成一次性审批请求')};
            try { await audit({...denied, subject:ctx.subject ?? null, requestId:ctx.requestId ?? null}); }
            catch { /* An unavailable audit sink still results in denial. */ }
            return {review:denied, approval:null};
        }
    }
    return {evaluate:(request, context) => evaluate(request, context), evaluateForApproval};
}

module.exports = {createReviewGateway, approvalSubject};
