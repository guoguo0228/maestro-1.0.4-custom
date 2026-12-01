'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

// Only the fixed parser program reaches -EncodedCommand. The candidate command is
// UTF-8 stdin data. ParseInput constructs syntax nodes without invoking any of them.
const AST_READER = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)',
    '$reader = New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)',
    '$text = $reader.ReadToEnd()',
    '$tokens = $null; $errors = $null',
    '$tree = [System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors)',
    '$dynamic = $errors.Count -gt 0 -or $tree.EndBlock.Statements.Count -ne 1 -or $null -ne $tree.BeginBlock -or $null -ne $tree.ProcessBlock',
    "$staticNodes = @('ScriptBlockAst','NamedBlockAst','PipelineAst','CommandAst','StringConstantExpressionAst','ConstantExpressionAst','CommandParameterAst','FileRedirectionAst','ExpandableStringExpressionAst')",
    '$segments = @()',
    'foreach ($node in $tree.FindAll({param($a) $true}, $true)) {',
    '  $kind = $node.GetType().Name',
    '  if ($kind -notin $staticNodes) { $dynamic = $true }',
    "  if ($kind -ne 'CommandAst') { continue }",
    "  if (-not $node.GetCommandName() -or $node.InvocationOperator.ToString() -ne 'Unknown') { $dynamic = $true }",
    '  $argv = @(); $redirects = @()',
    '  foreach ($part in $node.CommandElements) {',
    '    $k = $part.GetType().Name',
    "    if ($k -eq 'StringConstantExpressionAst') { $argv += [string]$part.Value }",
    "    elseif ($k -eq 'ExpandableStringExpressionAst' -and $part.NestedExpressions.Count -eq 0) { $argv += [string]$part.Value }",
    "    elseif ($k -eq 'ConstantExpressionAst') { $argv += $part.Extent.Text }",
    "    elseif ($k -eq 'CommandParameterAst' -and $null -eq $part.Argument) { $argv += $part.Extent.Text }",
    '    else { $argv += $part.Extent.Text; $dynamic = $true }',
    '  }',
    '  foreach ($r in $node.Redirections) {',
    '    $dynamic = $true',
    "    if ($r.GetType().Name -ne 'FileRedirectionAst') { continue }",
    '    $location = $r.Location',
    "    if ($location.GetType().Name -eq 'StringConstantExpressionAst') { $target = $location.Value }",
    '    else { $target = $location.Extent.Text }',
    '    $redirects += [pscustomobject]@{path=[string]$target;append=[bool]$r.Append}',
    '  }',
    '  $segments += [pscustomobject]@{argv=$argv;redirects=$redirects}',
    '}',
    '[pscustomobject]@{segments=$segments;ambiguous=[bool]$dynamic} | ConvertTo-Json -Depth 6 -Compress',
].join('\n');
const AST_PROGRAM = Buffer.from(AST_READER, 'utf16le').toString('base64');
const MAX_CHARS = 32768;
const RANK = { low: 0, medium: 1, high: 2, critical: 3 };
const SENSITIVE = /(?:^|[\\/:=~\s'"])(?:\.ssh|\.codex|\.gemini|\.env(?:\.[^\\/\s'"]*)?|id_(?:rsa|ed25519)[^\\/\s'"]*)(?=$|[\\/\s'"])|(?:\.pem|\.key|\.pfx|\.p12)(?=$|[\s'"])|credentials|(?:Chrome|Edge)[\\/]User Data/i;

// Staging and the intended dist/main/security/guardian placement use the
// existing Pianola taxonomy. Standalone deployments may supply the same pure function.
function findPianola() {
    const shared = path.basename(path.dirname(__dirname)) === 'staging_security'
        ? '../../work/dist/shared' : '../../../shared';
    const file = path.resolve(__dirname, shared, 'pianola/pianola-risk.js');
    return fs.existsSync(file) ? require(file).rateRisk : undefined;
}
const defaultPianola = findPianola();

function readAst(text, exe, timeout) {
    return new Promise((resolve, reject) => {
        const child = execFile(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', AST_PROGRAM],
            { cwd: path.dirname(exe), windowsHide: true, timeout, maxBuffer: 768 * 1024, encoding: 'utf8' },
            (error, stdout) => {
                if (error) { reject(error); return; }
                try { resolve(JSON.parse(stdout.replace(/^\uFEFF/, ''))); }
                catch (parseError) { reject(parseError); }
            });
        // A timeout or early child exit can close the pipe before stdin is written.
        child.stdin.on('error', reject);
        child.stdin.end(text, 'utf8');
    });
}

const FILE_CMDS = /^(get-content|gc|cat|type|get-childitem|gci|ls|dir|get-item|gi|test-path|resolve-path|copy-item|cp|copy|move-item|move|mv|rename-item|ren|remove-item|remove|rm|ri|del|erase|rmdir|rd|mkdir|md|new-item|set-content|add-content|out-file|get-filehash)$/i;
const READ_FILE_CMDS = /^(get-content|gc|cat|type|get-item|gi|test-path|resolve-path|get-filehash)$/i;
const SHELL = /^(?:cmd|pwsh|powershell|bash|sh|zsh|dash|wsl|wslhost|cscript|wscript|python[\d.]*|node|ruby|perl|invoke-command|start-process|invoke-expression|iex)$/i;
const NETWORK = /^(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|scp|sftp|ssh|ftp|send-mailmessage)$/i;
const EXTERNAL_TARGET = /^(?:@|<)(.+)$/;
const EMBEDDED_DESTRUCTIVE = /(?:^|[|;&\s])(?:remove-item|rm|rmdir|rd|del|erase|takeown|icacls|reg(?:\.exe)?\s+(?:add|delete))(?=\s|$)|\bgit\s+(?:push\b[^|;&]*(?:--force|\s-f\b)|reset\b[^|;&]*--hard\b)/i;
const EMBEDDED_DISK = /(?:^|[|;&\s])(?:format(?:\.exe)?\s+[a-z]:|diskpart(?:\.exe)?\b)/i;
const URL = /^[a-z][a-z\d+.-]*:\/\//i;
const PATH_OPTION = /^(?:-{1,2}(?:literalpath|path|filepath|destination|destinationpath|target|source|directory|output|out-file|outfile)|-C)$/i;
function plausiblePath(value) {
    return !URL.test(value) && (/[\\/]/.test(value) || /^[.~]/.test(value) ||
        /^[a-z]:/i.test(value) || /\.[a-z0-9_-]{1,10}$/i.test(value) || SENSITIVE.test(value));
}
function executableName(value) {
    return path.win32.basename(value).replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
}
function unknown(reason, source) {
    return { segments: [], paths: [], risk: 'high', ambiguous: true, sensitive: false, reason, source };
}

function assess(segments, ambiguous, source, pianola, raw = '') {
    const paths = new Set();
    const reasons = new Set();
    let risk = 'low';
    let sensitive = false;
    let network = false;
    function rate(level, why) {
        if (RANK[level] > RANK[risk]) risk = level;
        reasons.add(why);
    }
    function addPath(value) {
        if (!value || URL.test(value)) return;
        paths.add(value);
        // Relative paths are returned as literals. Tildes, globs, alternate
        // providers/streams and dynamic expressions require more than realpath.
        if (/[?*\[\]$\x60%]/.test(value) || /^~|^\\\\|^[A-Za-z]:(?![\\/])/.test(value) ||
            value.replace(/^[A-Za-z]:[\\/]/, '').includes(':')) ambiguous = true;
    }
    if (segments.length !== 1) ambiguous = true;
    for (const { argv, redirects } of segments) {
        const [program = '', ...args] = argv;
        const name = executableName(program);
        const text = argv.join(' ');
        const combined = args.join(' ');
        if (program !== path.win32.basename(program)) { addPath(program); ambiguous = true; }
        if (SENSITIVE.test(text)) sensitive = true;
        if (pianola) {
            const level = pianola(text);
            if (level === 'medium' || level === 'high') rate(level, '匹配 Maestro Pianola 风险规则');
        }
        const isFileCmd = FILE_CMDS.test(name);
        const isGitStatus = /^(?:git|git\.exe)$/i.test(program) && args[0] === 'status' && args.slice(1).every(x=>/^(?:--short|-s|--porcelain(?:=v[12])?)$/.test(x));
        const staticRead = program.toLowerCase()===name && READ_FILE_CMDS.test(name) && args.length > 0 &&
            args.some(a=>!a.startsWith('-')) && args.every(a=>!a.startsWith('-') || /^(?:-LiteralPath|-Path)$/i.test(a));
        const noOperandRead = /^(get-location|pwd)$/i.test(program) && !args.length;
        if (!(isGitStatus || staticRead || noOperandRead)) ambiguous = true;
        for (let index = 0; index < args.length; index++) {
            const arg = args[index];
            const pathArgument = index > 0 && PATH_OPTION.test(args[index-1]);
            const optionValue = /^--?[^:=\s]+[:=](.+)$/.exec(arg);
            const indirectFile = NETWORK.test(name) && EXTERNAL_TARGET.exec(arg);
            if (indirectFile) addPath(indirectFile[1]);
            else if (pathArgument) addPath(arg);
            else if (optionValue) {
                const operand = optionValue[1].replace(/^(['"])(.*)\1$/, '$2');
                if (plausiblePath(operand) || PATH_OPTION.test(arg.split(/[:=]/)[0])) addPath(operand);
            } else if (!arg.startsWith('-') && (isFileCmd || plausiblePath(arg))) addPath(arg);
            if (arg === '--%' || /[$\x60]/.test(arg)) ambiguous = true;
        }
        for (const r of redirects) {
            addPath(r.path);
            if (SENSITIVE.test(r.path)) sensitive = true;
            ambiguous = true;
            rate('medium','包含文件重定向');
        }
        if (/^(?:format|format-volume|diskpart|clear-disk|mkfs(?:\..+)?|fdisk)$/.test(name))
            rate('critical','涉及磁盘或卷操作');
        if (/^(?:remove-item|ri|rm|rmdir|rd|del|erase)$/.test(name)) {
            const recursive = args.some(a=>/^(?:-re(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?|--recursive|-[a-z]*r[a-z]*|\/s)$/i.test(a));
            rate('high',recursive?'递归删除文件或目录':'删除文件或目录，需核实回收站策略');
        }
        if ((name === 'reg' && /^(?:add|delete|import|restore|load|unload)$/i.test(args[0])) ||
            /^(icacls|takeown|set-acl)$/.test(name)) rate('high','修改注册表、访问控制或所有者');
        if (name === 'git' && (/\bpush\b.*(?:--force|-f(?:\s|$)|\s\+\S)/i.test(combined) ||
            /\breset\b.*--hard\b/i.test(combined))) rate('high','强制推送或丢弃 Git 修改');
        if (SHELL.test(name)) {
            ambiguous = true;
            const encoded = args.some(a=>/^[-/]e[a-z]*$/i.test(a) &&
                ('encodedcommand'.startsWith(a.slice(1).toLowerCase()) || a.toLowerCase()==='-ec'));
            if (/^(?:iex|invoke-expression)$/.test(name) || encoded)
                rate('high','动态执行或编码指令');
            if (EMBEDDED_DESTRUCTIVE.test(combined)) rate('high','解释器参数包含破坏性操作');
            if (EMBEDDED_DISK.test(combined)) rate('critical','解释器参数包含磁盘操作');
        }
        if (NETWORK.test(name)) { network=true; rate('medium','涉及网络或外部目标'); }
    }
    if (SENSITIVE.test(raw)) sensitive = true;
    if (sensitive) rate(network?'critical':'high',network?'敏感文件与外部通信出现在同一动作':'涉及凭据或密钥路径');
    if (network && segments.some(s=>SHELL.test(executableName(s.argv[0] || ''))))
        rate('critical','外部数据与命令解释器出现在同一动作');
    if (ambiguous) rate('medium','命令语义需进一步审核');
    return { segments, paths:[...paths], risk, ambiguous, sensitive, source,
        reason:[...reasons].join('；') || '静态参数可解析，仍需目录与规则校验' };
}

// This tokenizer is used only for classification when no AST is available.
// Quoted separators stay within their original argument; no shell is invoked.
function scanShellSegments(input) {
    const segments = [];
    let argv = [], redirects = [], word = '', quote = '', started = false, redirect = null;
    function endWord() {
        if (!started) return;
        if (redirect !== null) {
            redirects.push({path:word,append:redirect});
            redirect = null;
        } else argv.push(word);
        word = ''; started = false;
    }
    function endSegment() {
        endWord();
        if (argv.length) segments.push({argv,redirects});
        argv = []; redirects = []; redirect = null;
    }
    for (let i=0;i<input.length;i++) {
        const ch=input[i];
        if (quote) {
            if (ch === quote) quote = '';
            else word += ch;
        } else if (ch === '"' || ch === "'") {
            started = true; quote = ch;
        } else if (ch === '|' || ch === ';' || ch === '&' || ch === '\n' || ch === '\r') {
            endSegment();
        } else if (ch === '>') {
            endWord();
            redirect = input[i+1] === '>';
            if (redirect) i++;
        } else if (/\s/.test(ch)) endWord();
        else { word += ch; started = true; }
    }
    endSegment();
    return segments;
}

async function parseCommand(input, options = {}) {
    const pianola = options.pianolaRateRisk || defaultPianola;
    if (Array.isArray(input)) {
        if (!input.length || input.length > 1024 || !input[0] ||
            [...input].some(s=>typeof s !== 'string' || s.includes('\0')) ||
            input.reduce((n,s)=>n+s.length,0)>MAX_CHARS) return unknown('参数列表无效或过长','argv');
        return assess([{ argv:[...input],redirects:[] }],false,'argv',pianola);
    }
    if (typeof input !== 'string' || !input.trim() || input.length > MAX_CHARS || input.includes('\0'))
        return unknown('命令字符串无效或过长','heuristic');
    const isPowerShell = options.shell === undefined || ['powershell','pwsh'].includes(options.shell);
    const exe = options.powershellPath || (process.platform === 'win32' &&
        path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'));
    if (isPowerShell && exe && path.isAbsolute(exe)) {
        try {
            const ms=Number.isFinite(options.timeoutMs)?Math.min(10000,Math.max(1,options.timeoutMs)):3500;
            const data=await readAst(input,exe,ms);
            if (Array.isArray(data.segments) && data.segments.length > 0 && data.segments.every(s=>
                Array.isArray(s.argv) && s.argv.length && s.argv.every(x=>typeof x==='string') && Array.isArray(s.redirects)))
                return assess(data.segments,data.ambiguous === true,'powershell-ast',pianola,input);
        } catch { /* Treat parser unavailability as unresolved, never as approval. */ }
    }
    // Heuristic grouping supplies context for review only; it cannot authenticate argv.
    const segments = scanShellSegments(input);
    const result=assess(segments,true,'heuristic',pianola,input);
    result.reason='PowerShell AST 无法完整解析；'+result.reason;
    return result;
}
module.exports={parseCommand};
