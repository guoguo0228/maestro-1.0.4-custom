'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {paths, transform} = require('./patch.cjs');
const changes = require('./phase-2b-changes.json');
const overlay = require('./overlay-manifest.json');

const base = rel => fs.readFileSync(path.join(__dirname, '../baseline_dist', rel), 'utf8');
const work = rel => fs.readFileSync(path.join(__dirname, '../work', rel), 'utf8');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const groupsOnly = transform(base);
const getChange = rel => changes.files.find(row => row.path === rel);
const sha2a = rel => getChange(rel).phase2aSha256;
function unique(text, match) {
    const first = text.indexOf(match);
    assert.ok(first >= 0 && first === text.lastIndexOf(match), 'expected one anchor: '+match);
    return first;
}

test('merged index retains the exact SW initializer and panel ref, and the complete group patch', () => {
    const merged = work(paths.index);
    const init = 'import{initSolidWorksSetup,attachSolidWorksPanel}from"./solidworks-setup-ui.mjs";initSolidWorksSetup();\n';
    const ref = 'ref:attachSolidWorksPanel,';
    assert.equal(unique(merged,init),0);
    const at = unique(merged,ref);
    // Rebuild both feature-only versions around the very same component anchor.
    const panelSuffix = merged.slice(at + ref.length, at + ref.length + 180);
    const f1Only = init + base(paths.index).replace(panelSuffix,ref + panelSuffix);
    unique(base(paths.index),panelSuffix);
    assert.equal(hash(f1Only),sha2a(paths.index));
    assert.ok(merged.slice(init.length).replace(ref,'') === groupsOnly.get(paths.index));
    unique(merged, 'function nN(');
    unique(merged, 'function Iee(');
});

test('merged preload preserves all of the Phase 2A engineering bridge and the complete GUID API', () => {
    function groupBlock(text) {
        const start = unique(text,'function createGroupChatApi() {');
        const end = unique(text,'// src/main/preload/crossAgent.ts');
        assert.ok(end > start);
        return text.slice(start,end);
    }
    const merged=work(paths.preload), group=groupBlock(merged);
    assert.equal(group,groupBlock(groupsOnly.get(paths.preload)));
    assert.equal(hash(merged.replace(group,()=>groupBlock(base(paths.preload)))),sha2a(paths.preload));
    unique(group,'"groupChat:addParticipantsByAgentIds"');
});

test('the complete work tree matches the approved Phase 3B changes and all 22 changed modules parse', () => {
    const root = path.resolve(__dirname, '..');
    function inventory(directory) {
        const files = new Map();
        function visit(relative) {
            for (const entry of fs.readdirSync(path.join(directory, relative), {withFileTypes:true})) {
                const name = path.posix.join(relative, entry.name);
                if (entry.isDirectory()) visit(name);
                else {
                    assert.ok(entry.isFile(),name);
                    files.set(name,hash(fs.readFileSync(path.join(directory,name))));
                }
            }
        }
        visit('');
        return files;
    }
    const baseFiles = inventory(path.join(root,'baseline_dist'));
    const workFiles = inventory(path.join(root,'work'));
    const bridge = 'dist/renderer/assets/useModalLayer-MYwpmS_x.js';
    const swUi = 'dist/renderer/assets/solidworks-setup-ui.mjs';
    const expected = new Map(changes.files.map(row=>[row.path,row.workSha256]));
    // Only these three backend files were revised in Phase 3B. Compare with their staged sources.
    for (const name of ['clients.js','codex-toml.js','exec.js']) {
        expected.set('dist/main/engineering/'+name,hash(fs.readFileSync(path.join(root,'staging_f1/lib',name))));
    }
    expected.set(swUi,'7b4036a4a272df10fcc9fecb944496549b1cbf3fa13cca05de81e886e64c091a');
    assert.equal(hash(fs.readFileSync(path.join(root,'staging_f1/renderer/solidworks-setup-ui.mjs'))),expected.get(swUi));
    expected.set(bridge,'7705b68484403ec849f6583b32b8efdcee975fe25a1a94f469296ad45741eed4');
    assert.equal(baseFiles.get(bridge),'3bd576212171ae56918f4bbcdcbd8e4209400a0fd2d28f54bbc1a70224a8b48c');
    for (const entry of changes.files) assert.equal(baseFiles.get(entry.path)??null,entry.baselineSha256,entry.path);
    const shared = new Set([paths.index, paths.preload]);
    assert.equal(overlay.files.length,9);
    for(const entry of overlay.files){
        assert.equal(entry.inputSha256,sha2a(entry.path));
        assert.equal(workFiles.get(entry.path),entry.outputSha256,entry.path);
        if (!shared.has(entry.path)) assert.equal(entry.outputSha256,hash(groupsOnly.get(entry.path)),entry.path);
    }
    const allPaths = [...new Set([...baseFiles.keys(),...workFiles.keys()])].sort();
    const changed = allPaths.filter(name=>baseFiles.get(name)!==workFiles.get(name));
    assert.deepEqual(changed,[...expected.keys()].sort());
    const counts = {added:0,modified:0,deleted:0};
    const files = changed.map(name=>{
        const baselineSha256 = baseFiles.get(name)??null;
        const workSha256 = workFiles.get(name)??null;
        assert.equal(workSha256,expected.get(name),name);
        const change = !baselineSha256?'added':!workSha256?'deleted':'modified';
        counts[change]++;
        if (name.startsWith('dist/main/engineering/')) {
            assert.equal(workSha256,hash(fs.readFileSync(path.join(root,'staging_f1/lib',path.basename(name)))),name);
        }
        const type = name.startsWith('dist/renderer/')?'module':'commonjs';
        const result=spawnSync(process.execPath,['--input-type='+type,'--check'],{input:work(name),encoding:'utf8'});
        assert.equal(result.status,0,name+' '+result.stderr);
        return {path:name,change,baselineSha256,workSha256,syntaxCheck:'passed'};
    });
    assert.deepEqual(counts,{added:13,modified:9,deleted:0});
    const manifest = {baselineFiles:baseFiles.size,workFiles:workFiles.size,...counts,files};
    const previous = require('./phase-3c-changes.json');
    assert.deepEqual(files.map(f=>f.path),previous.files.map(f=>f.path));
    assert.deepEqual(files.filter((f,i)=>f.workSha256!==previous.files[i].workSha256).map(f=>f.path),[swUi]);
    fs.writeFileSync(path.join(__dirname,'theme-work-changes.json'),JSON.stringify(manifest,null,2)+'\n');
});
