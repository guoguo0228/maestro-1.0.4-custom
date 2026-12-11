import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
    hideOutgoingTranscript, bindTranscriptOwner, commitTranscriptGeometry, estimateTranscriptHeight, followTranscriptTail, groupTranscriptRows,
    pauseTranscriptTail, notifyTranscriptTail, useTranscriptViewport,
} from '../../work/dist/renderer/assets/long-chat-viewport.mjs';

test('group history keys stay stable across filters and inserts', () => {
    const sameTime = {timestamp:'2026-01-01T00:00:00.000Z',from:'user'};
    const rows = [{...sameTime,messageId:'id'}, sameTime, {...sameTime}, {...sameTime,from:'system'}];
    const full = groupTranscriptRows(rows,()=>true);
    const filtered = groupTranscriptRows([{...sameTime,messageId:'earlier'}, ...rows],message=>message.from!=='system');
    assert.equal(new Set(full.map(row=>row.key)).size,4);
    assert.deepEqual(filtered.slice(1).map(row=>row.key),full.slice(0,3).map(row=>row.key));
    assert.deepEqual(filtered.slice(1).map(row=>row.index),[1,2,3]);
});

test('height estimates handle wrapping, explicit lines, and attachments', () => {
    assert.ok(estimateTranscriptHeight('X'.repeat(450),330,30,50)>estimateTranscriptHeight('X'.repeat(450),750,30,50));
    assert.ok(estimateTranscriptHeight('X\n'.repeat(24),500,30,50)>estimateTranscriptHeight('X\n'.repeat(24),500,4,50));
    assert.equal(estimateTranscriptHeight('hello',650,30,50,96)-estimateTranscriptHeight('hello',650,30,50),96);
});

test('follow cancels a queued bottom jump on wheel and resumes only at the end', () => {
    const queue = new Map();
    let sequence = 0;
    let resize;
    const original = [globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame,globalThis.ResizeObserver];
    globalThis.requestAnimationFrame=cb=>(queue.set(++sequence,cb),sequence);
    globalThis.cancelAnimationFrame=id=>queue.delete(id);
    globalThis.ResizeObserver=class {constructor(cb){resize=cb} observe(){} disconnect(){}};
    const el = {
        scrollTop:900,scrollHeight:1500,clientHeight:600,
        listeners:new Map(),
        addEventListener(name,fn){this.listeners.set(name,fn)},
        removeEventListener(name){this.listeners.delete(name)},
    };
    const clean = followTranscriptTail(el,()=>true);
    const tick=()=>{const entries=[...queue];queue.clear();entries.forEach(([,cb])=>cb())};
    try {
        el.listeners.get('wheel')({type:'wheel',deltaY:-300});
        el.scrollTop=600;
        el.scrollHeight=1680;
        notifyTranscriptTail(el);resize();tick();
        assert.equal(el.scrollTop,600);
        el.listeners.get('wheel')({type:'wheel',deltaY:600});
        el.scrollTop=1080;
        el.listeners.get('scroll')();
        el.scrollHeight=1900;
        notifyTranscriptTail(el);tick();
        assert.equal(el.scrollTop,1900);
        pauseTranscriptTail(el);
        el.scrollTop=750;
        resize();tick();
        assert.equal(el.scrollTop,750);
    } finally {
        clean();
        [globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame,globalThis.ResizeObserver]=original;
    }
    assert.equal(el.listeners.size,0);
});

test('initial virtual window is seeded at the actual estimated end without mounting the history', () => {
    const oldWindow=globalThis.window;
    globalThis.window={innerWidth:1000,innerHeight:700};
    const React={useState:init=>[init()],useCallback:fn=>fn};
    const rows=Array.from({length:600},(_,i)=>({id:'msg-'+i}));
    const scrollRef={current:null};
    let settings;
    const fakeVirtualizer = options => {
        settings=options;
        return {
            getTotalSize:()=>54000,
            getSize:()=>550,
            getVirtualItems:()=>options.rangeExtractor({startIndex:593,endIndex:599,overscan:options.overscan,count:options.count}),
            getScrollOffset:()=>450,scrollAdjustments:10,
        };
    };
    try {
        const {viewport,items}=useTranscriptViewport(React,fakeVirtualizer,{
            id:'synthetic',layout:'synthetic',rows,getKey:row=>row.id,estimate:()=>90,scrollRef,atBottom:true,
        });
        assert.equal(settings.initialOffset(),53450);
        assert.deepEqual(items,[591,592,593,594,595,596,597,598,599]);
        assert.equal(viewport.shouldAdjustScrollPositionOnItemSizeChange({end:460},20,viewport),true);
        assert.equal(viewport.shouldAdjustScrollPositionOnItemSizeChange({end:490},20,viewport),false);
    } finally { globalThis.window=oldWindow }
});

test('actual room store never preserves another room transcript on activation', () => {
    const code=fs.readFileSync(new URL('../../work/dist/renderer/assets/Modal-MwE3lmzN.js',import.meta.url),'utf8');
    const start=code.indexOf('setActiveGroupChatId:t=>');
    const tail=code.indexOf(',setGroupChatMessages:',start);
    assert.ok(start>=0&&tail>start);
    const state={activeGroupChatId:'old',groupChatMessages:[{id:'old'}],groupChatStates:new Map([['next','moderator-thinking']]),
                 allGroupChatParticipantStates:new Map(),groupChatViewPrefs:{}};
    const groupTranscriptSnapshots=new Map();
    const scope={e:fn=>Object.assign(state,fn(state)),Xo:newValue=>newValue,Jo:()=>({moderatorOnly:false}),
        groupTranscriptSnapshots,rememberGroupTranscript:(id,rows)=>groupTranscriptSnapshots.set(id,rows)};
    const setter=vm.runInNewContext('({'+code.slice(start,tail)+'}).setActiveGroupChatId',scope);
    setter('next');
    assert.equal(state.groupChatMessages.length,0);
    assert.equal(state.groupChatHistoryLoading,true);
    assert.equal(state.groupChatState,'moderator-thinking');
    state.groupChatMessages.push({id:'new'});
    setter('next');
    assert.equal(state.groupChatMessages[0].id,'new');
    setter('old');
    assert.equal(state.groupChatMessages[0].id,'old');
    assert.equal(state.groupChatHistoryLoading,false);
});

test('single pane is hidden synchronously when another session or tab owns the transcript', () => {
    let state={activeSessionId:'s',sessions:[{id:'s',activeTabId:'a'}]};
    let listener;
    const store={getState:()=>state,subscribe:callback=>(listener=callback,()=>{listener=null})};
    const root={hidden:null,toggleAttribute:(name,value)=>{assert.equal(name,'data-transcript-outgoing');root.hidden=value}};
    const unsubscribe=bindTranscriptOwner(store,root,'s','a');
    assert.equal(root.hidden,false);
    listener({activeSessionId:'different',sessions:[]});
    assert.equal(root.hidden,true);
    listener({activeSessionId:'s',sessions:[{id:'s',activeTabId:'b'}]});
    assert.equal(root.hidden,true);
    listener(state);
    assert.equal(root.hidden,false);
    unsubscribe();
    assert.equal(listener,null);
});

test('same-frame geometry updates the spacer before moving the reading offset', () => {
    const changes=[];
    const spacer={style:{},hasAttribute:name=>name==='data-transcript-spacer'};
    const frame={style:{},hasAttribute:name=>name==='data-transcript-frame',parentElement:spacer};
    const row={isConnected:true,dataset:{index:'0'},parentElement:frame};
    const scrollElement={get scrollTop(){return 60},set scrollTop(value){
        assert.equal(spacer.style.height,'500px');assert.equal(frame.style.transform,'translateY(25px)');changes.push(value);
    }};
    const instance={getMeasurements:()=>[{start:25,size:175}],getTotalSize:()=>500,
        elementsCache:new Map([['id',row]]),scrollElement,scrollOffset:60,scrollAdjustments:0};
    commitTranscriptGeometry(instance,85);
    assert.equal(frame.style.height,'175px');
    assert.equal(instance.scrollOffset,85);
    assert.deepEqual(changes,[85]);
});

test('session activation hides only the outgoing primary transcript before rendering', () => {
    const oldDocument=globalThis.document;
    const hidden=[];
    const pane=session=>({dataset:{transcriptSession:session},setAttribute(name){hidden.push([session,name])}});
    globalThis.document={querySelectorAll(selector){
        assert.equal(selector,'[data-primary-transcript]');
        return [pane('previous'),pane('target')];
    }};
    try {
        hideOutgoingTranscript('target');
        assert.deepEqual(hidden,[['previous','data-transcript-outgoing']]);
    } finally {
        globalThis.document=oldDocument;
    }
});
