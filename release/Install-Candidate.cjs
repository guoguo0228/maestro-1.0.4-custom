'use strict';
// Close Maestro first. Run from an elevated terminal under the Maestro user's account.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');

function sha(file) {
    const fd = fs.openSync(file, 'r'), block = Buffer.alloc(4 * 1024 * 1024), digest = crypto.createHash('sha256');
    try {
        let n;
        while ((n = fs.readSync(fd, block, 0, block.length, null))) digest.update(block.subarray(0, n));
        return digest.digest('hex');
    } finally { fs.closeSync(fd); }
}
function contained(root, rel) {
    const file = path.resolve(root, rel), part = path.relative(root, file);
    if (!part || part === '..' || part.startsWith('..' + path.sep) || path.isAbsolute(part)) throw Error('Unexpected path: ' + rel);
    let ancestor = file;
    while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
    if (path.relative(ancestor, fs.realpathSync.native(ancestor))) throw Error('Redirected path: ' + ancestor);
    return file;
}
function replace(source, dest, expectedHash) {
    fs.mkdirSync(path.dirname(dest), {recursive:true});
    const next = dest + '.maestro-install-' + crypto.randomUUID();
    try {
        fs.copyFileSync(source, next, fs.constants.COPYFILE_EXCL);
        if (sha(next) !== expectedHash) throw Error('Copy verification failed: ' + dest);
        fs.renameSync(next, dest);
    } finally { if (fs.existsSync(next)) fs.unlinkSync(next); }
}
function parseArgs(args) {
    const options = {workDirs: [], addDesktop: false, help: false};
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--help' || arg === '-h') options.help = true;
        else if (arg === '--add-desktop') options.addDesktop = true;
        else if (arg === '--add-work-dir') {
            const dir = args[++i];
            if (!dir || !path.isAbsolute(dir)) throw Error('--add-work-dir requires an absolute directory path.');
            options.workDirs.push(dir);
        } else throw Error('Unknown option: ' + arg);
    }
    return options;
}

function preparePolicy(candidate, dataDir, requestedDirs) {
    const policyFile = contained(dataDir, 'security-policy.json');
    if (fs.existsSync(policyFile)) JSON.parse(fs.readFileSync(policyFile, 'utf8').replace(/^\uFEFF/, ''));
    const policy = require(path.join(candidate, 'external-cli/resources/app.asar.unpacked/dist/main/security/policy'));
    const current = policy.loadSecurityPolicy(dataDir);
    const bootFile = contained(dataDir, 'maestro-bootstrap.json');
    if (fs.existsSync(bootFile)) {
        const boot = JSON.parse(fs.readFileSync(bootFile, 'utf8').replace(/^\uFEFF/, ''));
        if (boot.customSyncPath && !current.protectedStoragePath) throw Error('The active Maestro data directory could not be validated.');
    }
    const workDirs = [...(current.workDirs || [])];
    for (const dir of requestedDirs) {
        if (!path.isAbsolute(dir) || !fs.statSync(dir).isDirectory()) throw Error('Invalid workspace directory: ' + dir);
        if (!workDirs.some(v => path.relative(v, dir) === '')) workDirs.push(dir);
    }
    return {target:policyFile, update() {
        const updated = policy.saveSecurityPolicy(dataDir, {workDirs});
        const persisted = policy.loadSecurityPolicy(dataDir);
        for (const dir of requestedDirs) {
            if (!persisted.workDirs.some(v => path.relative(v, dir) === '')) throw Error('Policy verification failed.');
        }
        if (current.protectedStoragePath && path.relative(current.protectedStoragePath, updated.protectedStoragePath) !== '') throw Error('Storage protection changed.');
        return persisted.workDirs;
    }};
}

function install({candidate, resources, dataDir, workDirs = [], backupParent}) {
    if (!fs.existsSync(path.join(resources,'app.asar'))) throw Error('Maestro app.asar not found.');
    const checks = new Map();
    for (const line of fs.readFileSync(path.join(candidate,'SHA256SUMS.txt'),'utf8').trimEnd().split(/\r?\n/)) {
        const m = /^([a-f0-9]{64})  (.+)$/.exec(line);
        if (!m || checks.has(m[2]) || sha(contained(candidate,m[2])) !== m[1]) throw Error('Candidate checksum mismatch.');
        checks.set(m[2],m[1]);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(candidate,'BUILD_MANIFEST.json'),'utf8'));
    if (!checks.has('BUILD_MANIFEST.json') || !checks.has('app.asar') || manifest.output.sha256 !== checks.get('app.asar')) throw Error('Candidate manifest mismatch.');
    if (!Array.isArray(manifest.files) || manifest.files.length !== checks.size - 1 ||
        new Set(manifest.files.map(item => item.path)).size !== manifest.files.length ||
        manifest.files.some(item => item.path === 'BUILD_MANIFEST.json' || checks.get(item.path) !== item.sha256 ||
            fs.statSync(contained(candidate, item.path)).size !== item.bytes)) throw Error('Incomplete candidate inventory.');
    for (const rel of ['external-cli/resources/maestro-cli.js', 'prompts/core/maestro-system-prompt.md',
        'prompts/core/_file-access-rules.md', 'prompts/core/group-chat-participant-request.md']) {
        if (!checks.has(rel)) throw Error('Missing required package component: ' + rel);
    }
    const mapping = [];
    for (const [rel,sha256] of checks) {
        const external = 'external-cli/resources/';
        const target = rel.startsWith(external) ? rel.slice(external.length) : rel === 'app.asar' || rel.startsWith('prompts/core/') ? rel : null;
        if (target) mapping.push({source:contained(candidate,rel),target:contained(resources,target),sha256});
    }
    const policy = workDirs.length ? preparePolicy(candidate, dataDir, workDirs) : null;
    fs.mkdirSync(backupParent,{recursive:true});
    const backup = fs.mkdtempSync(path.join(backupParent,'maestro-1.0.4-'));
    const changes = mapping.filter(item=>!fs.existsSync(item.target)||sha(item.target)!==item.sha256);
    const targets = policy ? [...changes, policy] : changes;
    const records = targets.map((item,i)=>{
        if (!fs.existsSync(item.target)) return {target:item.target};
        const saved=path.join(backup,String(i)), originalHash=sha(item.target);
        fs.copyFileSync(item.target,saved,fs.constants.COPYFILE_EXCL);
        if (sha(saved)!==originalHash) throw Error('Backup verification failed: '+item.target);
        return {target:item.target,saved,sha256:originalHash};
    });
    fs.writeFileSync(path.join(backup,'backup.json'),JSON.stringify(records,null,2));
    const touched = [];
    try {
        for (let i=0;i<changes.length;i++) {
            const item=changes[i];
            replace(item.source,item.target,item.sha256);
            touched.push(records[i]);
        }
        let effectiveWorkDirs;
        if (policy) {
            touched.push(records[records.length-1]);
            effectiveWorkDirs = policy.update();
        }
        for(const item of mapping) if(sha(item.target)!==item.sha256) throw Error('Installed hash mismatch: '+item.target);
        return {backup, filesVerified:mapping.length, policyUpdated:Boolean(policy), workDirs:effectiveWorkDirs};
    } catch (error) {
        const failures=[];
        for(const rec of touched.reverse()) try {
            if(rec.saved) replace(rec.saved,rec.target,rec.sha256);
            else if(fs.existsSync(rec.target)) fs.unlinkSync(rec.target);
        } catch(restoreError){failures.push(restoreError.message);}
        throw Error(error.message+' | Backup: '+backup+(failures.length?' | Restore errors: '+failures.join(', '):' | Original files restored.'));
    }
}
function main(argv) {
    const options = parseArgs(argv);
    if (options.help) {
        console.log('Usage: node Install-Candidate.cjs [--add-work-dir <absolute-path>]... [--add-desktop]');
        console.log('Default: verify, back up and install program files. Security policy is changed only with an explicit directory option.');
        return;
    }
    const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const check = "if(Get-Process -Name Maestro -ErrorAction SilentlyContinue){throw 'Close Maestro first.'}";
    const command = options.addDesktop ? "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); " + check +
        "; [Environment]::GetFolderPath('DesktopDirectory')" : check;
    const desktop = execFileSync(ps, ['-NoProfile','-NonInteractive','-Command',command], {encoding:'utf8',windowsHide:true}).trim();
    if (options.addDesktop) {
        if (!desktop) throw Error('Windows desktop directory not available.');
        options.workDirs.push(desktop);
    }
    const result = install({candidate:__dirname, resources:path.join(process.env.ProgramFiles,'Maestro 1.0.4/resources'),
        dataDir:options.workDirs.length ? path.join(process.env.APPDATA,'Maestro') : undefined,
        workDirs:options.workDirs, backupParent:path.join(process.env.LOCALAPPDATA,'MaestroCandidateBackups')});
    console.log(JSON.stringify(result,null,2));
}
if (require.main === module) {
    try { main(process.argv.slice(2)); }
    catch (e) { console.error(e.message); process.exitCode=1; }
}
module.exports = {install, parseArgs};
