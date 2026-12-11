import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import {extractPlainChatTables, packParsedChatTable} from '../../work/dist/renderer/assets/compact-chat-table.mjs';

const qaFile = name => new URL(name, import.meta.url);
const sourceFile = name => new URL('../../work/dist/renderer/assets/' + name, import.meta.url);
function members() {
  const fd = fs.openSync(process.env.MAESTRO_TEST_ASAR || qaFile('../../release/app.asar'), 'r');
  function read(size, offset) {
    const data = Buffer.alloc(size);
    assert.equal(fs.readSync(fd, data, 0, size, offset), size);
    return data;
  }
  try {
    const header = read(16, 0);
    const root = JSON.parse(read(header.readUInt32LE(12), 16));
    const result = {};
    for (const name of ['Markdown-BmlIHX3x.js', 'compact-chat-table.mjs', 'index-DCrT44Za.css', 'vendor-markdown-CIBeSM6N.js']) {
      const member = ('dist/renderer/assets/' + name).split('/').reduce((p, s) => p.files[s], root);
      const bytes = read(member.size, 8 + header.readUInt32LE(4) + Number(member.offset));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), member.integrity.hash);
      assert.deepEqual(bytes, fs.readFileSync(sourceFile(name)));
      result[name] = bytes.toString('utf8');
    }
    return result;
  } finally {
    fs.closeSync(fd);
  }
}
const packed = members();
const renderer = packed['Markdown-BmlIHX3x.js'];
const fragment = fs.readFileSync(qaFile('fixtures/transcript-document.js'), 'utf8').replace(/\r\n/g, '\n').trim();
assert.ok(renderer.includes(fragment));

// The shipped compiler probes two browser globals at import time. These
// fixtures contain no raw HTML or named entities. UI tests use real Chromium.
globalThis.document = {compatMode: 'CSS1Compat', createElement: () => ({})};
globalThis.DOMParser = class {};
const {compileChatTree, v: remarkGfm} = await import(sourceFile('vendor-markdown-CIBeSM6N.js'));

function harness() {
  const calls = [];
  const ctx = {
    extractPlainChatTables, packParsedChatTable,
    compileChatTree(options) { calls.push(options.children); return compileChatTree(options); },
    renderChatTree(tree, components) { return {tree, components}; },
  };
  const render = vm.runInNewContext(fragment + '\nchatDocument', ctx);
  function run(children, components = {}, opts = {}, filePlugin) {
    return render({children, components, remarkPlugins: [remarkGfm], compactTables: true, ...opts}, [], null, filePlugin);
  }
  return {run, calls};
}
function find(tree, tag) {
  return (tree.tagName === tag ? [tree] : []).concat(...(tree.children ?? []).map(child => find(child, tag)));
}
const fence = String.fromCharCode(96).repeat(3);
const tick = String.fromCharCode(96);
const smallRich = '| Label | Data |\n| --- | ---: |\n| [Link](#top) | '+tick+'value'+tick+' |';
const huge = ['|'+Array(10).fill('head').join('|')+'|', '|'+Array(10).fill('---:').join('|')+'|',
  ...Array.from({length:300}, (_, n) => '|'+Array(10).fill('v'+n).join('|')+'|')].join('\n');
const fenceText = fence+'powershell\nWrite-Output "sample"\n'+fence;

test('mounted source has no secondary block placeholders in normal, find or print layout', () => {
  assert.doesNotMatch(renderer, /readableBlock|separateChatSections|data-chat-preview|maestro-transcript-block|scheduleBackfill/);
  assert.doesNotMatch(packed['index-DCrT44Za.css'], /maestro-transcript-block|data-chat-preview/);
});

test('heading, rich table, prose and code are semantic siblings in the very first render', () => {
  const text = ['### Delivery', smallRich, '---', '### Install', '**Close** and '+tick+'check'+tick+'.', fenceText].join('\n\n');
  const {tree} = harness().run(text);
  assert.deepEqual(tree.children.filter(n=>n.type === 'element').map(n=>n.tagName),
    ['h3','table','hr','h3','p','pre']);
  assert.equal(find(tree,'strong')[0].children[0].value, 'Close');
  assert.equal(find(tree,'a')[0].properties.href,'#top');
  assert.equal(find(tree,'code').length,3);
  assert.equal(find(tree,'pre')[0].children[0].properties.className[0],'language-powershell');
});

test('long sections resolve cross-document reference links even when their definition is far away', () => {
  const prose = Array.from({length:12}, (_, i)=> '### Chapter '+i+'\n\n'+('long plain text '.repeat(110)));
  const text = ['[Cross-section link][ref]', ...prose, '[ref]: https://example.invalid/sample'].join('\n\n');
  const {run, calls} = harness();
  const {tree} = run(text);
  assert.equal(calls.length,1);
  assert.equal(find(tree,'h3').length,12);
  assert.equal(find(tree,'a')[0].properties.href,'https://example.invalid/sample');
});

test('loose list items, emphasis, blockquotes and nested tables keep their true hierarchy', () => {
  const nested = smallRich.split('\n').map(line=>'> '+line).join('\n');
  const text = ['1. first\n\n   **detail**', '2. second\n\n   body', '3. third', '4. fourth', nested].join('\n\n');
  const {tree} = harness().run(text);
  assert.equal(find(tree, 'li').length,4);
  assert.equal(find(find(tree,'li')[0], 'strong').length,1);
  assert.equal(find(find(tree,'blockquote')[0],'table').length,1);
  assert.equal(find(tree,'maestro-list-body').length,0);
});

test('mixed large table, formatted smaller table and PowerShell fence all survive the compact path', () => {
  const {run, calls} = harness();
  const components = {table: props=>props};
  const {tree, components: bound} = run([fenceText, huge, '### Rich', smallRich].join('\n\n'), components);
  const compact = find(tree, 'maestro-compact-table');
  assert.equal(compact.length,1);
  const supplied = bound['maestro-compact-table']({node:compact[0]});
  assert.equal([...supplied.dangerouslySetInnerHTML.__html.matchAll(/<t[dh] /g)].length,3010);
  assert.equal(find(tree,'pre').length,1);
  assert.equal(find(tree,'table').length,1);
  assert.equal(find(tree,'a').length,1);
  assert.equal(calls[0].includes('v299'),false);
});

test('fence delimiters and fence contents cannot become table markers', () => {
  for (const token of [fence, '~~~~']) {
    const snippet = token+'md\n\n'+huge+'\n\n'+token+'\n';
    assert.equal(extractPlainChatTables(snippet),null);
    const extracted = extractPlainChatTables(snippet+'\n'+huge);
    assert.equal(extracted.tables.size,1);
    assert.ok(extracted.text.startsWith(snippet));
  }
  for (const raw of [fence+'md\n\n'+huge+'\n', '> '+fence+'md\n\n'+huge+'\n\n> '+fence,
    fence+'tag'+tick+'ambiguous\n\n'+huge+'\n\n'+fence])
    assert.equal(extractPlainChatTables(raw),null);
});

test('cached AST takes current components and never retains an earlier view action', () => {
  const {run, calls} = harness();
  const older = {a:()=>1}, newer = {a:()=>2};
  const first = run('[Link](#top)',older);
  const warm = run('[Link](#top)',newer);
  assert.equal(calls.length,1);
  assert.equal(first.tree,warm.tree);
  assert.equal(warm.components.a(),2);
});

test('warm path rechecks file link resolution if the project tree changes', () => {
  const {run, calls} = harness();
  let exists = false;
  function plugin(settings) {
    return () => { settings.pathExists('sample.txt'); };
  }
  const opts = {remarkPlugins:[[plugin, {pathExists:()=>exists}]]};
  run('known file',{},opts,plugin);
  run('known file',{},opts,plugin);
  assert.equal(calls.length,1);
  exists = true;
  run('known file',{},opts,plugin);
  assert.equal(calls.length,2);
});
