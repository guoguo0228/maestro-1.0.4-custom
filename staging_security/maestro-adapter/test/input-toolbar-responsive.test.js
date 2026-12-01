'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const INDEX_JS = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  'work',
  'dist',
  'renderer',
  'assets',
  'index-Bvvul4zH.js',
);
const INDEX_CSS = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  'work',
  'dist',
  'renderer',
  'assets',
  'index-DCrT44Za.css',
);

test('index-Bvvul4zH.js input toolbars wrap cleanly without vertical squashing or button overlap, and all utilities exist in index-DCrT44Za.css', () => {
  const src = fs.readFileSync(INDEX_JS, 'utf8');
  const css = fs.readFileSync(INDEX_CSS, 'utf8');

  // 1) All responsive Tailwind utilities used in the toolbar edits must exist in compiled CSS
  for (const cls of [
    'flex',
    'flex-wrap',
    'inline-flex',
    'items-center',
    'justify-between',
    'justify-end',
    'gap-1',
    'gap-2',
    'gap-y-1',
    'ml-auto',
    'min-w-0',
    'flex-1',
    'shrink-0',
    'whitespace-nowrap',
    'truncate',
  ]) {
    assert.ok(
      css.includes(`.${cls}{`) || css.includes(`.${cls}:`) || css.includes(`.${cls} `),
      `Missing Tailwind CSS rule for .${cls} in index-DCrT44Za.css`,
    );
  }

  // 2) Ej model-selector & effort-selector prevent vertical text wrapping & shrinking
  assert.ok(
    src.includes(
      '{className:`relative shrink-0`,ref:p,"data-tour":`model-selector`,children:[(0,$.jsxs)(`button`,{onClick:()=>{f(!d),h(!1)},className:`flex items-center gap-1 text-2xs px-2 py-1 rounded-full cursor-pointer transition-all opacity-60 hover:opacity-100 whitespace-nowrap shrink-0`',
    ),
    'model-selector must use shrink-0 wrapper and whitespace-nowrap shrink-0 button',
  );
  assert.ok(
    src.includes(
      '{className:`relative shrink-0`,ref:g,"data-tour":`effort-selector`,children:[(0,$.jsxs)(`button`,{onClick:()=>{h(!m),f(!1)},className:`flex items-center gap-1 text-2xs px-2 py-1 rounded-full cursor-pointer transition-all opacity-60 hover:opacity-100 whitespace-nowrap shrink-0`',
    ),
    'effort-selector must use shrink-0 wrapper and whitespace-nowrap shrink-0 button',
  );

  // 3) Desktop e6 toolbar: left container no longer uses flex-1 that blocks outer flex-wrap; right toggles wrap cleanly
  const e6Start = src.indexOf('e6=(0,Q.memo)(function');
  const e6End = src.indexOf('function t6(', e6Start);
  assert.ok(e6Start > 0 && e6End > e6Start);
  const e6Slice = src.slice(e6Start, e6End);

  assert.ok(
    e6Slice.includes('className:`flex min-w-0 flex-wrap items-center gap-1 gap-y-1 px-2 pb-2 pt-1`'),
    'desktop toolbar outer row must use flex-wrap and gap-y-1',
  );
  assert.ok(
    e6Slice.includes('className:`flex min-w-0 flex-wrap gap-1 items-center`'),
    'desktop toolbar left group must allow wrap and omit flex-1',
  );
  assert.equal(
    e6Slice.includes('className:`flex min-w-0 flex-1 gap-1 items-center`'),
    false,
    'blocking flex-1 left wrapper must be removed',
  );
  assert.ok(
    e6Slice.includes('className:`text-xs font-mono opacity-60 px-2 min-w-0 flex-1 truncate`'),
    'terminal mode indicator retains truncation and flex-1',
  );
  assert.ok(
    e6Slice.includes('className:`flex flex-wrap items-center justify-end gap-2 gap-y-1 ${L?``:`ml-auto`} ${U?``:`hidden`}`,"data-tour":`toolbar-toggles`'),
    'desktop toolbar-toggles must wrap and justify-end with ml-auto',
  );
  assert.ok(
    e6Slice.includes('className:`inline-flex items-center gap-0.5 rounded-full p-0.5 shrink-0`'),
    'desktop permission-mode radiogroup must include shrink-0',
  );
  assert.ok(
    e6Slice.includes('onClick:()=>s(!o),className:`flex items-center gap-1 text-2xs opacity-50 hover:opacity-100 px-2 py-1 rounded hover:bg-white/5 whitespace-nowrap shrink-0`'),
    'desktop Enter hint button must include whitespace-nowrap shrink-0',
  );

  // 4) Group chat input toolbar wraps cleanly at narrow widths
  const gcAnchor = src.indexOf('group-chat-permission-mode-group');
  assert.ok(gcAnchor > 0);
  const gcStart = gcAnchor - 1200;
  const gcEnd = src.indexOf('title:kl(U)', gcAnchor) + 200;
  assert.ok(gcStart > 0 && gcEnd > gcStart);
  const gcSlice = src.slice(gcStart, gcEnd);

  assert.ok(
    gcSlice.includes('className:`flex flex-wrap justify-between items-center gap-1 gap-y-1 px-2 pb-2 pt-1`'),
    'group chat toolbar outer row must wrap with gap-y-1',
  );
  assert.ok(
    gcSlice.includes('className:`flex flex-wrap gap-1 items-center min-w-0`'),
    'group chat left icon group must wrap cleanly',
  );
  assert.ok(
    gcSlice.includes('className:`flex flex-wrap items-center justify-end gap-2 gap-y-1 ml-auto`'),
    'group chat right controls container must wrap and stay right-aligned',
  );
  assert.ok(
    gcSlice.includes('onClick:()=>W(!U),className:`flex items-center gap-1 text-2xs opacity-50 hover:opacity-100 px-2 py-1 rounded hover:bg-white/5 whitespace-nowrap shrink-0`'),
    'group chat Enter hint button must include whitespace-nowrap shrink-0',
  );
});

test('index-Bvvul4zH.js preserves custom, F1/F2, and security anchors after toolbar layout update', () => {
  const src = fs.readFileSync(INDEX_JS, 'utf8');
  for (const anchor of [
    'initSolidWorksSetup();',
    'attachSolidWorksPanel',
    'initSecurityReviewUi();',
    'F2MemberList',
    'F2MemberModal',
    'deepseek-harness',
    'prompt-composer-permission-mode',
    'composer-permission-mode-group',
    'group-chat-permission-mode-group',
    'group-chat-failed-item',
    '[a,o,_msrUiReady,i?.requestId]',
    '自动审核',
    '完全访问',
  ]) {
    assert.ok(src.includes(anchor), `Expected preserved anchor in index-Bvvul4zH.js: ${anchor}`);
  }
});
