'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const {resolvePhysicalPath} = require('../policy/path-boundary');
const {classifyToolAction} = require('../policy/tool-classifier');

const erase = /^(?:remove-item|remove|rm|ri|rmdir|rd|del|erase|unlink)$/i;
const disk = /^(?:format(?:\.com)?|format-volume|clear-disk|diskpart|fdisk|mkfs(?:\..+)?)$/i;
const network = /^(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|scp|sftp|ftp|send-mailmessage)$/i;
const writes = /^(?:set-content|add-content|out-file|new-item|move-item|rename-item|copy-item|mv|cp|tee|touch|truncate|attrib|chmod|chown)$/i;
const readPrograms = /^(?:cat|type|get-content|gc|get-childitem|gci|dir|ls|get-item|test-path|get-location|pwd|get-filehash|rg|grep|select-string|head|tail|wc)$/i;
const readSwitches = /^(?:--|-(?:n|i|l|a|r|h|s|v|c|u|q|e|f|d|w|t|p|b|g){1,6}|--(?:hidden|files|no-heading|line-number|ignore-case|count|color=(?:never|auto)|name-only)|-(?:literalpath|path|pattern|filter|recurse|file|directory|name|raw|force|totalcount|tail))$/i;
const gitSwitches = /^(?:--|-(?:s|p|U\d+|\d+)|--(?:short|branch|porcelain(?:=v[12])?|stat|name-status|name-only|oneline|no-color|no-ext-diff|no-textconv|cached|staged|max-count=\d+))$/;
const credentials = /(?:^|[\\/@\s])(?:\.env(?:\.[^\s\\/]+)?|id_rsa|id_ed25519|[^\\/\s]+\.(?:pem|p12|pfx|key)|credentials(?:\.json)?)(?=$|[\s"'])/i;
const secretValue = /-----BEGIN (?:[\w ]+ )?PRIVATE KEY-----|\bBearer\s+[A-Za-z\d._~+/=-]{8,}|\b(?:sk-|gh[pousr]_)[\w-]{15,}|(?:token|password|api[_-]?key|client[_-]?secret)\s*[=:]\s*["']?[\w.+/-]{8,}/i;
const secretKey = /^(?:authorization|cookie|(?:access|refresh)[_-]?token|api[_-]?key|password|client[_-]?secret)$/i;
const secretField = /(?:^|\W)(?:env[:.]|process\.env\.|[$][{]?)(?:[\w]*(?:TOKEN|PASSWORD|SECRET|API_KEY))\b/i;
const safeText = txt => String(txt).replace(/\.env\.(?:example|sample|template)(?=[\s"'\\/]|$)/gi,'template');

function physical(raw, cwd) {
    const absolute = path.isAbsolute(raw) ? raw : cwd + path.sep + raw;
    return resolvePhysicalPath(absolute);
}
function belongsTo(target, root) {
    const rel = path.relative(root, target);
    return !rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
function criticalSystemPath(target) {
    const roots = process.platform === 'win32'
        ? [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData]
        : ['/etc','/boot','/usr','/bin','/sbin','/System','/Library'];
    return target === path.parse(target).root || roots.filter(Boolean).some(root => belongsTo(target,root));
}
function endpoint(raw) {
    try {
        const url = new URL(raw);
        return url.origin === 'null' ? null : url.origin;
    } catch { return null; }
}
function hasSecret(value, key = '') {
    if (typeof value === 'string') {
        if (!value) return false;
        return secretKey.test(key) || secretValue.test(value) || secretField.test(value) || credentials.test(safeText(value));
    }
    if (Array.isArray(value)) return value.some(item => hasSecret(item,key));
    if (value && typeof value === 'object') return Object.entries(value).some(([k,v]) => hasSecret(v,k));
    return false;
}
function isReadQuery(input, parsed) {
    // A shell interprets metacharacters before it invokes the named program.
    if (typeof input === 'string' && /[\r\n|;&$<>(){}%\x60!]/.test(input)) return false;
    if (parsed.segments.length !== 1) return false;
    const {argv, redirects} = parsed.segments[0];
    if (redirects.length || !argv.length) return false;
    const [program,...args] = argv;
    if (/[\\/]/.test(program)) return false;
    const name = program.toLowerCase().replace(/\.exe$/,'');
    if (name === 'git') {
        return /^(?:status|diff|log|show|ls-files|rev-parse)$/.test(args[0]) &&
            args.slice(1).every(arg => !arg.startsWith('-') || gitSwitches.test(arg));
    }
    return readPrograms.test(name) && args.every(arg => !arg.startsWith('-') || readSwitches.test(arg));
}

async function reviewNativeAction(request, context, deps) {
    const mode = context.permissionMode;
    const tool = request.toolName ?? request.tool;
    const answer = (decision, reason, extra = {}) => ({decision,reason,stage:'boundary',userAuthorization:'unknown',
        risk:'low',tier:'READ',zone:'session_dir',paths:[],summary:tool,...extra});
    if (context.signal?.aborted || context.isGuardianReview || context.isGuardianSubprocess)
        return answer('deny','请求已取消或来自审核子进程');
    if (mode === 'full') return answer('allow','按用户选择的完全访问模式执行');
    if (!['standard','readonly'].includes(mode) || typeof tool !== 'string' || !tool)
        return answer('deny','无法确定工具或权限模式');
    const original = request.input ?? request.args ?? {};
    const slots = deps.ipcSlots.get(tool);
    const positional = Array.isArray(original) && !!slots;
    const input = deps.snapshot(original, positional);
    const args = positional ? Object.fromEntries(slots.flatMap((k,i)=> input[i] == null ? [] : [[k,input[i]]])) : input;
    const name = tool.replace(/^mcp__(?:filesystem|maestro)__/, '').replace(/^fs\./,'fs:');
    const key = name.toLowerCase();
    const op = deps.operations.get(name) || deps.operations.get(key);
    const cwd = physical(args.workdir || args.cwd || context.cwd, context.cwd);
    const info = classifyToolAction({toolName:op ? deps.tierName[op] : name,args});
    const targets = new Set();
    const risks = new Set();
    let readable = info.tier === 'READ' || ['read','stat','list','tree','size','count'].includes(op);
    const readTool = readable;
    const identified = new Set();
    function addFile(file, inspectSystem) {
        if (typeof file !== 'string' || !file) return;
        const full = physical(file,cwd);
        targets.add(full);
        if (inspectSystem && criticalSystemPath(full)) risks.add('system-change');
    }
    const isCommand = deps.commandTools.has(key);
    if (isCommand) {
        const command = deps.commandShape(key,args,info,cwd);
        readable = command.inputs.length > 0;
        for (const input of command.inputs) {
            const shell = ['powershell','pwsh','bash','sh','cmd'].includes(key) ? key : context.shell;
            const parsed = await deps.parse(input,{cwd,shell});
            if (!parsed.segments.length) return answer('deny','命令参数无效',{tier:'UNKNOWN'});
            readable = readable && isReadQuery(input, parsed);
            let communicates = false;
            for (const {argv,redirects} of parsed.segments) {
                const [program,...operands] = argv;
                const cmd = path.win32.basename(program).toLowerCase().replace(/\.(exe|cmd|bat)$/,'');
                const deletes = erase.test(cmd);
                const mutates = deletes || writes.test(cmd);
                communicates ||= network.test(cmd);
                if (disk.test(cmd)) risks.add('format');
                const filenames = operands.filter(arg => !/^\/[sqfp]$/i.test(arg) && !arg.startsWith('-') && !endpoint(arg));
                if (deletes && (operands.some(s => /^(?:-re(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?|--recursive|-[rifv]*r[rifv]*|\/s)$/i.test(s) || /[*?]/.test(s)) || filenames.length > 1))
                    risks.add('bulk-delete');
                for (const file of filenames) {
                    if (deletes) addFile(file,true);
                    if (disk.test(cmd)) identified.add(/^[A-Za-z]:?$/.test(file) ? file[0].toUpperCase()+':' : file);
                }
                for (const item of operands) {
                    const dest = endpoint(item);
                    if (dest) identified.add(dest);
                }
                if (mutates) for (const p of parsed.paths) addFile(p,true);
                for (const redirect of redirects) addFile(redirect.path,true);
            }
            if (communicates && hasSecret(input)) risks.add('credential-transfer');
        }
    } else {
        const files = op ? deps.fileShape(op,args,context).paths : [...info.paths];
        if (['apply_patch','applypatch'].includes(key)) {
            const patch = args.patch ?? args.input ?? args.text;
            if (typeof patch === 'string') {
                if ([...patch.matchAll(/^\*\*\* Delete File: (.+)$/gm)].length > 1) risks.add('bulk-delete');
                for (const match of patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)) {
                    files.push(match[1].trim());
                }
            }
        }
        const changes = !readTool && !deps.networkTools.has(key);
        for (const [i,file] of files.entries()) {
            addFile(file, changes && !(op === 'copy' && !i));
        }
        if (op === 'deleteMany' && files.length > 1 ||
            (op === 'delete' || info.tier === 'DESTRUCTIVE' && /delete|remove|rmdir|rmrf|unlink/i.test(key)) &&
            (args.recursive || args.recurse || args.options?.recursive || args.isDirectory || files.length > 1 || files.some(p=> /[*?]/.test(p)))) {
            risks.add('bulk-delete');
        }
        const transfer = deps.networkTools.has(key) || Boolean(args.sshRemoteId || args.options?.sshRemoteId) ||
            /(?:^|[_:.])(?:upload|send|post)(?:$|[_:.])/i.test(key);
        if (transfer) {
            if (hasSecret(args) || /:\/\/[^/\s@]+:[^/\s@]+@/.test(args.url || '')) risks.add('credential-transfer');
            if (endpoint(args.url)) identified.add(endpoint(args.url));
            if (typeof args.sshRemoteId === 'string') identified.add(args.sshRemoteId);
            if (args.method && !['GET','HEAD'].includes(String(args.method).toUpperCase()) || args.body || args.data) readable = false;
        }
    }
    if (mode === 'readonly' && !readable) return answer('deny','当前只读模式限制写入或有副作用的操作',{tier:'WRITE'});
    if (!risks.size || context.policyConfig?.highRiskConfirmEnabled === false)
        return answer('allow','按当前权限模式直接执行',{tier:readable?'READ':'WRITE'});
    const reasons = {'format':'磁盘或卷格式化','system-change':'修改系统关键路径','bulk-delete':'批量或递归删除','credential-transfer':'向外部传送敏感凭据'};
    const categories = [...risks].sort();
    const digest = crypto.createHash('sha256').update(JSON.stringify([tool,input])).digest('hex');
    const targetList = risks.has('credential-transfer') ? [...identified].sort() : [...new Set([...targets,...identified])].sort();
    const credentialScope = risks.has('credential-transfer') ? digest : null;
    const scope = crypto.createHash('sha256').update(JSON.stringify([categories,tool,targetList,credentialScope || (!targetList.length ? digest : '')])).digest('hex');
    return answer(context.interactive || context.canReuseSessionGrant ? 'ask' : 'deny',categories.map(k=>reasons[k]).join('、'),{
        stage:'high-risk', tier:'DESTRUCTIVE',risk:'high',summary:categories.map(k=>reasons[k]).join('、'),
        paths:targetList,scopeKey:scope,canonicalDigest:digest,
    });
}

module.exports = {reviewNativeAction};
