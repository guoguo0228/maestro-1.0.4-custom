'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { withFileLock } = require('../policy/atomic-write');
const execute = promisify(execFile);

const decisions = ['allow', 'prompt', 'forbidden'];
const limit = 2 * 1024 * 1024;
const managedFile = /^([a-f0-9]{64})\.rules$/;
const publicationLockName = '.publication.lock';
const unsupportedLink = new Set(['EPERM', 'ENOTSUP', 'EXDEV']);
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const own = (object, key) => Object.hasOwn(object, key);
const invalid = () => { throw new Error('规则语法或参数不在受支持范围内'); };

function textToken(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 32767 && !/[\u0000-\u001f\u007f]/u.test(value);
}
function tokenList(value) {
    return Array.isArray(value) && value.length > 0 && value.length <= 1024 && [...value].every(textToken);
}
function matches(pattern, argv) {
    return argv.length >= pattern.length && pattern.every((part, i) =>
        Array.isArray(part) ? part.includes(argv[i]) : part === argv[i]);
}

// Hosts can interpret these names differently (e.g. "rm" in PowerShell or Bash).
// Consider their other meanings only to tighten a decision.
const aliases = new Map(Object.entries({
    cat:'get-content', gc:'get-content', type:'get-content',
    cp:'copy-item', copy:'copy-item', cpi:'copy-item',
    del:'remove-item', erase:'remove-item', rd:'remove-item', ri:'remove-item', rm:'remove-item', rmdir:'remove-item',
    dir:'get-childitem', gci:'get-childitem', ls:'get-childitem',
    move:'move-item', mv:'move-item', mi:'move-item', ren:'rename-item', rni:'rename-item',
    iex:'invoke-expression', icm:'invoke-command', iwr:'invoke-webrequest', irm:'invoke-restmethod',
    curl:'invoke-webrequest', wget:'invoke-webrequest', sc:'set-content', ac:'add-content',
    ni:'new-item', sal:'set-alias', nal:'new-alias', saps:'start-process', start:'start-process',
}));
function executableIdentity(token) {
    const leaf = path.win32.basename(token.trim()).replace(/[ .]+$/u, '').toLowerCase();
    const name = leaf.replace(/\.(?:exe|com|cmd|bat|ps1)$/u,'');
    return aliases.get(name) ?? name;
}
function matchesRestrictiveRule(pattern, argv) {
    return argv.length >= pattern.length && pattern.every((part, index) => {
        const normalize = index === 0 ? executableIdentity : token => token.toLowerCase();
        const target = normalize(argv[index]);
        return (Array.isArray(part) ? part : [part]).some(item => normalize(item) === target);
    });
}
function offlineCheck(rules, argv) {
    const name = argv[0];
    let ambiguous = !/^[a-z][\w-]*$/iu.test(name) || aliases.has(name.toLowerCase());
    const hits = [];
    for (const rule of rules) {
        if (matches(rule.pattern,argv)) {
            hits.push(rule);
        } else if (matchesRestrictiveRule(rule.pattern,argv)) {
            if (rule.decision === 'allow') ambiguous = true;
            else hits.push(rule);
        }
    }
    const winner = hits.sort((a,b) => decisions.indexOf(b.decision) - decisions.indexOf(a.decision))[0];
    if (winner?.decision === 'forbidden') {
        return {decision:'forbidden',source:'js',ruleHit:digest(serialize(winner))};
    }
    if (winner?.decision === 'prompt' || ambiguous) {
        const result = {decision:'prompt',source:'js',requiresHuman:true};
        if (winner) result.ruleHit = digest(serialize(winner));
        if (ambiguous) result.reason = '离线规则无法确认可执行文件或参数的原样身份';
        return result;
    }
    return winner ? {decision:'allow',source:'js',ruleHit:digest(serialize(winner))} :
        {decision:'no_match',source:'js'};
}

// Canonicalize only the Starlark subset we can give identical, literal argv semantics.
// In particular, shlex string examples are supported by the native engine only.
function normalize(rule) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) invalid();
    const fields = ['pattern', 'decision', 'justification', 'match', 'not_match'];
    if (!own(rule,'pattern') || Object.keys(rule).some(k => !fields.includes(k))) invalid();
    const { pattern } = rule;
    if (!Array.isArray(pattern) || !pattern.length || pattern.length > 128 ||
        ![...pattern].every(part => textToken(part) || tokenList(part))) invalid();
    const decision = own(rule, 'decision') ? rule.decision : 'allow';
    if (!decisions.includes(decision)) invalid();
    const result = { pattern: pattern.map(p => Array.isArray(p) ? [...p] : p), decision };
    if (own(rule, 'justification')) {
        if (!textToken(rule.justification)) invalid();
        result.justification = rule.justification;
    }
    for (const k of ['match', 'not_match']) {
        if (!own(rule, k)) continue;
        if (!Array.isArray(rule[k]) || rule[k].length > 128 ||
            !rule[k].every(args => tokenList(args) && matches(pattern, args) === (k === 'match'))) invalid();
        result[k] = rule[k].map(args => [...args]);
    }
    return result;
}
function serialize(rule) {
    return 'prefix_rule(' + Object.entries(rule).map(([key,value]) => key + '=' + JSON.stringify(value)).join(', ') + ')\n';
}

// A restrictive reader, never eval. Unknown statements invalidate the entire fallback policy.
// Accept only literal strings/arrays in keyword arguments and one statement per line.
function parsePrefixRules(source) {
    if (Buffer.byteLength(source) > limit) invalid();
    let pos = 0;
    const scan = /(?:[ \t\r\n]+|#[^\r\n]*|"((?:[^"\\\r\n]|\\.)*)"|'((?:[^'\\\r\n]|\\.)*)'|([A-Za-z_]\w*)|([=,()[\]]))/uy;
    let current;
    function advance() {
        let newLine = false;
        while (pos < source.length) {
            scan.lastIndex = pos;
            const m = scan.exec(source);
            if (!m) invalid();
            pos = scan.lastIndex;
            if (m[4]) return current = { type: m[4], newLine };
            if (m[3]) return current = { type: 'name', value: m[3], newLine, start:m.index };
            const literal = m[1] ?? m[2];
            if (literal !== undefined) {
                // Avoid assigning JS semantics to Starlark's other escape sequences.
                if (/\\(?![\\'"])/u.test(literal.replace(/\\\\/gu, ''))) invalid();
                const value = literal.replace(/\\([\\'"])/gu, '$1');
                return current = { type:'string', value, newLine };
            }
            if (/[\r\n]/u.test(m[0])) newLine = true;
        }
        return current = { type:'end', newLine };
    }
    function take(type) {
        if (current.type !== type) invalid();
        const answer = current.value;
        advance();
        return answer;
    }
    function value(depth) {
        if (current.type === 'string') return take('string');
        if (depth >= 3) invalid();
        take('[');
        const list = [];
        while (current.type !== ']') {
            if (list.length >= 1024) invalid();
            list.push(value(depth + 1));
            if (current.type !== ',') break;
            advance();
        }
        take(']');
        return list;
    }
    const rules = [];
    advance();
    while (current.type !== 'end') {
        if (current.start && !/[\r\n]/u.test(source[current.start-1])) invalid();
        if (take('name') !== 'prefix_rule' || current.newLine) invalid();
        take('(');
        const rule = Object.create(null);
        while (current.type !== ')') {
            const key = take('name');
            if (own(rule,key)) invalid();
            take('=');
            rule[key] = value(0);
            if (current.type !== ',') break;
            advance();
        }
        take(')');
        if (current.type !== 'end' && !current.newLine) invalid();
        rules.push(normalize(rule));
    }
    return rules;
}

function fromNative(output) {
    const parsed = JSON.parse(output);
    const rows = parsed?.matchedRules;
    if (!Array.isArray(rows)) invalid();
    if (!rows.length) {
        if (own(parsed,'decision')) invalid();
        return {decision:'no_match',source:'codex'};
    }
    if (!decisions.includes(parsed.decision)) invalid();
    const hits = rows.map(row => row?.prefixRuleMatch);
    if (!hits.every(hit => hit && decisions.includes(hit.decision) && tokenList(hit.matchedPrefix))) invalid();
    const winner = hits.reduce((a,b) => decisions.indexOf(b.decision) > decisions.indexOf(a.decision) ? b : a);
    if (winner.decision !== parsed.decision) invalid();
    return {decision:winner.decision,ruleHit:digest(JSON.stringify(winner.matchedPrefix)),source:'codex'};
}
async function regularText(file) {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > limit) throw new Error('规则存储文件类型或长度异常');
    const handle = await fs.open(file,'r');
    try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.size > limit || opened.dev!==stat.dev || opened.ino!==stat.ino) invalid();
        const bytes = await handle.readFile();
        if (bytes.length>limit) invalid();
        return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    } finally { await handle.close(); }
}
async function findCodex(explicit) {
    if (explicit === null) return null; // Deliberately use the portable restricted parser.
    if (explicit !== undefined) {
        if (!path.isAbsolute(explicit) || (process.platform === 'win32' && !/\.exe$/iu.test(explicit))) invalid();
        if (!(await fs.stat(explicit)).isFile()) invalid();
        return explicit;
    }
    const candidates = process.platform === 'win32'
        ? [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA,'Programs','OpenAI','Codex','bin','codex.exe')]
        : ['/usr/local/bin/codex','/usr/bin/codex','/opt/homebrew/bin/codex'];
    for (const file of candidates.filter(Boolean)) {
        try { if ((await fs.stat(file)).isFile()) return file; }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    return null;
}
async function nativeCheck(exe, argv, sources, timeoutMs) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(),'maestro-execpolicy-'));
    try {
        const profile = path.join(dir,'home');
        await fs.mkdir(profile,{mode:0o700});
        const args = ['execpolicy','check'];
        // Snapshot both policy sources. The CLI never sees the live policy or the user's Codex home.
        for (const [i,source] of sources.entries()) {
            const file = path.join(dir,'input-'+i+'.rules');
            await fs.writeFile(file,source,{flag:'wx',mode:0o600});
            args.push('--rules',file);
        }
        args.push('--',...argv);
        const env = {CODEX_HOME:profile, TMPDIR:dir, TEMP:dir, TMP:dir, HOME:dir, USERPROFILE:dir};
        for (const key of ['SystemRoot','WINDIR','ComSpec','SystemDrive','LANG']) {
            if (process.env[key]) env[key] = process.env[key];
        }
        const {stdout} = await execute(exe,args,{cwd:dir,env,encoding:'utf8',shell:false,windowsHide:true,
            timeout:timeoutMs,maxBuffer:limit});
        return fromNative(stdout);
    } finally { await fs.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:50}); }
}
async function physicalLocation(file) {
    try { return await fs.realpath(file); }
    catch (e) {
        if (e.code !== 'ENOENT') throw e;
        const parent = path.dirname(file);
        if (parent === file) throw e;
        return path.join(await physicalLocation(parent),path.basename(file));
    }
}
function under(parent,file) {
    const rel = path.relative(parent,file);
    return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep));
}

// The caller holds the managed-store writer lock. Readers that see the lock take
// their snapshot after publication, including on filesystems without hard links.
async function publishRule(temp, final, content) {
    let handle;
    try {
        try {
            await fs.link(temp, final);
            return;
        } catch (error) {
            if (!unsupportedLink.has(error.code)) throw error;
        }
        handle = await fs.open(final, 'wx', 0o600);
    } catch (error) {
        if (error.code !== 'EEXIST' || await regularText(final) !== content) throw error;
        return;
    }
    try {
        await handle.writeFile(content, 'utf8');
        await handle.sync();
    } catch (error) {
        // Only roll back the inode this call created, while the handle and lock
        // still pin its identity. Never unlink a conflicting destination.
        const opened = await handle.stat({bigint:true});
        const current = await fs.lstat(final, {bigint:true}).catch(cause => {
            if (cause.code !== 'ENOENT') throw cause;
        });
        if (current?.isFile() && current.dev === opened.dev && current.ino === opened.ino) await fs.unlink(final);
        throw error;
    } finally {
        await handle.close();
    }
}

function createExecPolicyAdapter(options = {}) {
    if (!path.isAbsolute(options.dataDir ?? '')) throw new Error('dataDir 必须是可信主进程提供的绝对路径');
    const store = path.join(options.dataDir,'execpolicy','managed');
    const publicationLock = path.join(store,'.publication');
    const home = os.homedir();
    const userRules = options.defaultRulesPath === null ? null :
        options.defaultRulesPath ?? path.join(home,'.codex','rules','default.rules');
    if (userRules && !path.isAbsolute(userRules)) invalid();
    const timeout = options.timeoutMs ?? 5000;
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 60000) invalid();
    const executable = options.codexPath;

    async function withPublicationLock(action) {
        // The shared lock helper reads a PID record when contended. Check the
        // small regular record before allowing it to inspect an existing entry.
        try {
            const stat = await fs.lstat(path.join(store,publicationLockName));
            if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024) invalid();
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        return withFileLock(publicationLock, action);
    }

    async function verifyStore() {
        const root = await physicalLocation(options.dataDir);
        const physical = await physicalLocation(store);
        if (path.relative(path.join(root,'execpolicy','managed'),physical) !== '') {
            throw new Error('拒绝重定向的托管规则目录');
        }
        for (const dir of ['.codex','.gemini']) {
            if (under(await physicalLocation(path.join(home,dir)),physical)) throw new Error('托管区不能写入客户端配置');
        }
        if (userRules && under(physical,await physicalLocation(userRules))) throw new Error('只读来源与托管区重叠');
    }
    async function sources(locked = false) {
        await verifyStore();
        let system = '';
        if (userRules) {
            try { system = await regularText(userRules); }
            catch (e) { if (e.code !== 'ENOENT' || options.defaultRulesPath !== undefined) throw e; }
        }
        let names;
        try { names = await fs.readdir(store); }
        catch (e) { if (e.code !== 'ENOENT') throw e; names = []; }
        if (names.includes(publicationLockName)) {
            if (!locked) return withPublicationLock(() => sources(true));
            names = names.filter(name => name !== publicationLockName);
        }
        const managed = [];
        let bytes = Buffer.byteLength(system);
        for (const file of names.sort()) {
            // Concurrent writers leave unpublished temps in this directory until atomic publication.
            if (/^\.tmp-[a-f0-9-]{36}$/u.test(file)) continue;
            if (!managedFile.test(file)) throw new Error('托管区存在未知规则文件');
            const id = file.slice(0,64);
            const content = await regularText(path.join(store,file));
            bytes += Buffer.byteLength(content);
            if (bytes > limit || digest(content) !== id) throw new Error('托管规则完整性检查失败');
            const [rule,...rest] = parsePrefixRules(content);
            if (rest.length || !rule || serialize(rule) !== content) invalid();
            managed.push({id,rule,content});
        }
        return {system,managed};
    }
    async function check(argv) {
        try {
            if (!tokenList(argv)) invalid();
            const {system,managed} = await sources();
            const exe = await findCodex(executable);
            if (exe) return await nativeCheck(exe,argv,[system,managed.map(m=>m.content).join('')],timeout);
            const rules = [...parsePrefixRules(system),...managed.map(m=>m.rule)];
            return offlineCheck(rules,argv);
        } catch {
            return {decision:'forbidden',source:'error',reason:'命令规则无法安全读取、解析或验证'};
        }
    }
    async function listExecPolicyRules() {
        const {system,managed} = await sources();
        return [
            ...parsePrefixRules(system).map(rule=>({...rule,id:digest(serialize(rule)),source:'default',readOnly:true})),
            ...managed.map(({id,rule})=>({...rule,id,source:'managed',readOnly:false})),
        ];
    }
    async function addExecPolicyRule(input) {
        const rule = normalize(input);
        const content = serialize(rule);
        if (Buffer.byteLength(content)>limit || serialize(parsePrefixRules(content)[0])!==content) invalid();
        const {system,managed} = await sources();
        const id = digest(content);
        const managedText = managed.map(entry => entry.content).join('') +
            (managed.some(entry => entry.id === id) ? '' : content);
        if (Buffer.byteLength(system) + Buffer.byteLength(managedText) > limit) invalid();
        const exe = await findCodex(executable);
        if (exe) {
            const argv=rule.pattern.map(p=>Array.isArray(p)?p[0]:p);
            if ((await nativeCheck(exe,argv,[content],timeout)).decision!==rule.decision) invalid();
            // Validate the combined snapshot as well. A pre-existing stricter rule may win.
            await nativeCheck(exe,argv,[system,managedText],timeout);
        } else parsePrefixRules(system);
        await fs.mkdir(store,{recursive:true,mode:0o700});
        await verifyStore();
        const final = path.join(store,id+'.rules');
        const temp = path.join(store,'.tmp-'+crypto.randomUUID());
        const handle = await fs.open(temp,'wx',0o600);
        try {
            try { await handle.writeFile(content,'utf8'); await handle.sync(); }
            finally { await handle.close(); }
            await withPublicationLock(() => publishRule(temp, final, content));
        } finally { await fs.unlink(temp); }
        return {...rule,id,source:'managed',readOnly:false};
    }
    async function removeExecPolicyRule(id) {
        if(typeof id!=='string' || !/^[a-f0-9]{64}$/u.test(id)) invalid();
        await verifyStore();
        const file=path.join(store,id+'.rules'), removed=path.join(store,'.tmp-'+crypto.randomUUID());
        try {
            // Avoid materializing an absent store just to remove a missing rule.
            await fs.access(store);
        } catch(e) { if(e.code==='ENOENT') return false; throw e; }
        return withPublicationLock(async () => {
            try {
                if (!(await fs.lstat(file)).isFile()) invalid();
                await fs.rename(file,removed);
            } catch(e) { if(e.code==='ENOENT') return false; throw e; }
            await fs.rm(removed,{force:true});
            return true;
        });
    }
    return {check,listExecPolicyRules,addExecPolicyRule,removeExecPolicyRule};
}
module.exports = {
    createExecPolicyAdapter,
    checkExecPolicy:(options,argv)=>createExecPolicyAdapter(options).check(argv),
    listExecPolicyRules:options=>createExecPolicyAdapter(options).listExecPolicyRules(),
    addExecPolicyRule:(options,rule)=>createExecPolicyAdapter(options).addExecPolicyRule(rule),
    removeExecPolicyRule:(options,id)=>createExecPolicyAdapter(options).removeExecPolicyRule(id),
};
