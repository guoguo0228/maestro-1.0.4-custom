'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const {EventEmitter} = require('node:events');

const root = path.resolve(__dirname, '../work/dist/main');
const report = path.join(__dirname, 'phase3-ipc-results.json');
const blank = Object.freeze({});
const logger = {debug(){}, info(){}, warn(){}, error(){}};

test('full desktop preload, system and groupChat registrations coexist in one isolated Node renderer/main bridge',async ()=>{
    const owners = new Map(), listeners = new EventEmitter(), calls=[];
    const exposures = new Map(), loaded = new Map();
    let owner;
    const register = (type, channel, handler)=>{
        assert.equal(typeof handler,'function',channel);
        assert.ok(!owners.has(channel),'duplicate channel '+channel);
        owners.set(channel,{owner,type,handler});
    };
    const electron = {
        contextBridge:{exposeInMainWorld(name,api){ assert.ok(!exposures.has(name));exposures.set(name,api); }},
        ipcMain:{handle:(key,fn)=>register('handle',key,fn), on:(key,fn)=>register('on',key,fn)},
        ipcRenderer:{
            invoke(key,...args){assert.equal(owners.get(key)?.type,'handle',key);calls.push([key,...args]);return Promise.resolve();},
            on:(...args)=>listeners.on(...args),removeListener:(...args)=>listeners.removeListener(...args)
        }
    };
    const win={isDestroyed:()=>false, webContents:{isDestroyed:()=>false,isLoadingMainFrame:()=>true,once(){},send:(key,...args)=>listeners.emit(key,{},...args)}};
    const external={
        electron,
        '../../utils/safe-send':{createSafeSend:()=>win.webContents.send},
        '../../utils/logger':{logger},
        '../../utils/ipcHandler':{withIpcErrorLogging:(options,handler)=>(_event,...args)=>handler(...args)},
        '../../group-chat/group-chat-queue':{installGroupChatQueue(){}},
        '../../group-chat/group-chat-moderator':{sendToModerator(){}}
    };
    const realByKey = new Set(['./solidworks','./keil','../../../shared/keyedWriteQueue','../../group-chat/group-chat-membership','../../engineering/solidworks-setup','../../engineering/python-env']);
    function load(file){
        if(loaded.has(file))return loaded.get(file).exports;
        const m=new Module(file,module);
        loaded.set(file,m);
        m.filename=file;
        m.require=key=>{
            if(Object.hasOwn(external,key))return external[key];
            if(Module.isBuiltin(key))return require(key);
            if(realByKey.has(key)||file.includes(path.sep+'engineering'+path.sep)&&key.startsWith('.'))return load(require.resolve(path.resolve(path.dirname(file),key)));
            return blank; // features unrelated to registration (stores, web servers, providers)
        };
        Module._extensions['.js'](m,file);
        return m.exports;
    }
    const files=['preload.js','ipc/handlers/system.js','ipc/handlers/groupChat.js'].map(p=>path.join(root,p));
    load(files[0]);
    const sys=load(files[1]), group=load(files[2]);
    assert.deepEqual(Object.keys(sys).sort(),['registerSystemHandlers','setupLoggerEventForwarding'].sort());
    assert.deepEqual(Object.keys(group).sort(),['sendToModerator','groupChatEmitters','resolveParticipantSshRemoteConfig','resolveParticipantClaudeTokenSource','resolveParticipantWorkspaceTrust','isExpectedGroomingFailure','registerGroupChatHandlers'].sort());
    const deps={getMainWindow:()=>win,app:{},settingsStore:{get(){},set(){}},getProcessManager:()=>null,getAgentDetector:()=>null};
    owner='system';sys.registerSystemHandlers(deps);
    owner='groupChat';group.registerGroupChatHandlers(deps);
    const api=exposures.get('maestro'), eng=api.engineering, chat=api.groupChat;
    assert.ok(eng && chat && eng!==chat);
    const checkCall=async(object,method,key,args=[])=>{await object[method](...args);assert.deepEqual(calls.at(-1),[key,...args]);};
    await checkCall(eng,'status','engineering:status');
    await checkCall(eng,'launch','engineering:launch');
    for(const [name,args] of Object.entries({setupStatus:[{claimPrompt:true}],setupConfigure:[['codex']],setupRemove:[['antigravity']],setupPrompt:['snooze'],setupInstallPython:[]})){
        await checkCall(eng,name,'engineering:'+name,args);
    }
    for(const key of ['detect','choose','open','build']) assert.equal(typeof eng.keil[key],'function');
    await checkCall(chat,'create','groupChat:create',['Example','codex',{},true,undefined,['agent-A']]);
    await checkCall(chat,'addParticipantsByAgentIds','groupChat:addParticipantsByAgentIds',['room',['agent-A']]);
    await checkCall(chat,'addParticipant','groupChat:addParticipant',['room','Agent','codex','X:/work']);
    const propagated=[];
    const cancel=[eng.onSetupProgress(x=>propagated.push(x)),eng.onSetupPromptRequest(x=>propagated.push(x)),chat.onParticipantsChanged((id,p)=>propagated.push([id,p]))];
    win.webContents.send('engineering:setupProgress',{pct:2});
    win.webContents.send('engineering:setupPromptRequest',{year:2025});
    group.groupChatEmitters.emitParticipantsChanged('room',[{name:'Agent'}]);
    assert.deepEqual(propagated,[{pct:2},{year:2025},['room',[{name:'Agent'}]]]);
    cancel.forEach(fn=>fn());
    assert.equal(listeners.eventNames().length,0);
    const actual=[...owners].map(([channel,{owner,type}])=>({owner,type,channel})).sort((a,b)=>a.channel.localeCompare(b.channel));
    for (const [moduleOwner,names] of Object.entries({system:['system.js','keil.js'],groupChat:['groupChat.js']})) {
        const declared=names.flatMap(name=>Array.from(fs.readFileSync(path.join(root,'ipc/handlers',name),'utf8')
            .matchAll(/\.ipcMain\.(handle|on)\(\s*['"]([^'"]+)['"]/g),m=>m[1]+':'+m[2]));
        assert.deepEqual(actual.filter(x=>x.owner===moduleOwner).map(x=>x.type+':'+x.channel).sort(),declared.sort());
    }
    const summary={modules:files.map(f=>path.relative(root,f)),exports:{system:Object.keys(sys),groupChat:Object.keys(group)},
        exposureNames:[...exposures.keys()],channelCount:actual.length,counts:Object.fromEntries(['system','groupChat'].map(k=>[k,actual.filter(x=>x.owner===k).length])),
        testedBridgeCalls:calls.map(x=>x[0]),pushChannels:['engineering:setupProgress','engineering:setupPromptRequest','groupChat:participantsChanged'],channels:actual};
    fs.writeFileSync(report,JSON.stringify(summary,null,2)+'\n');
    console.log(JSON.stringify(summary.counts));
});
