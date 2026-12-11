
import assert from 'node:assert/strict';
import test from 'node:test';
import {extractPlainChatTables,packParsedChatTable} from '../../work/dist/renderer/assets/compact-chat-table.mjs';

function table(rows, cols, value) {
    return [
        '|' + Array.from({length:cols},(_,i)=>'Column '+i).join('|') + '|',
        '|' + Array.from({length:cols},(_,i)=>i%2?'---:':':---:').join('|') + '|',
        ...Array.from({length:rows},(_,i)=>'|' +
            Array.from({length:cols},(_,j)=>value(i,j)).join('|') + '|')
    ].join('\n');
}

const plain = table(300,10,(row,col)=>row===299&&col===9?'FULL_TABLE_END':'R'+row+' C'+col);
test('large plain GFM preserves every row and cell in one semantic table body', () => {
    const prepared=extractPlainChatTables('## Report\n\n'+plain+'\n\nSummary');
    assert.equal(prepared.tables.size,1);
    const [marker,html]=[...prepared.tables][0];
    assert.equal(prepared.text,'## Report\n\n'+marker+'\n\nSummary');
    assert.equal([...html.matchAll(/<tr>/g)].length,301);
    assert.equal([...html.matchAll(/<t[dh][ >]/g)].length,3010);
    assert.match(html,/<thead>.*<\/thead><tbody>/);
    assert.match(html,/text-align:center/);
    assert.match(html,/text-align:right/);
    assert.match(html,/FULL_TABLE_END<\/td><\/tr><\/tbody>$/);
});

test('small, incomplete, ambiguous and interactive sources use the normal Markdown path', () => {
    assert.equal(extractPlainChatTables(table(20,6,()=> 'Sample content')),null);
    for(const invalid of ['**rich**','[link](https://example.com)','A &amp; B','A \\| B','<img>','$x$','_accent_','A*B','\u00a0Response']) {
        const raw=table(100,6,(i,j)=>i===4&&j===3?invalid:'Response');
        assert.equal(extractPlainChatTables(raw),null,invalid);
    }
    for (const raw of ['~~~text\n'+plain+'\n~~~','---\n'+plain+'\n---',plain+'\nunmarked continuation'])
        assert.equal(extractPlainChatTables(raw),null);
});

const elm=(tagName,children,properties={})=>({type:'element',tagName,children,properties});
const text=value=>({type:'text',value});
function parsed(node) {
    return elm('table',[elm('tbody',Array.from({length:70},()=>{
        const cells=Array.from({length:6},()=>elm('td',[text('quoted " & < >')],{align:'right'}));
        if(node)cells[2]=node;
        return elm('tr',cells);
    }))]);
}
test('parsed table packing escapes text and preserves alignment', () => {
    const html=packParsedChatTable(parsed());
    assert.match(html,/quoted &quot; &amp; &lt; &gt;/);
    assert.match(html,/text-align:right/);
    assert.equal([...html.matchAll(/<td /g)].length,420);
});
test('interactive cells and extra HAST attributes retain the regular React renderer', () => {
    assert.equal(packParsedChatTable(parsed(elm('td',[elm('a',[text('link')],{href:'#here'})]))),null);
    assert.equal(packParsedChatTable(parsed(elm('td',[text('x')],{colSpan:2}))),null);
    assert.equal(packParsedChatTable(parsed(elm('td',[text('x')],{align:'right;" onmouseover="bad'}))),null);
});
