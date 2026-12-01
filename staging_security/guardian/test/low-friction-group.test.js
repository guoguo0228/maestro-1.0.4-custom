'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const main = path.resolve(__dirname, '../../../work/dist/main');
const noop = () => {};

function roomFixture(t) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-group-mode-'));
    t.after(() => fs.rmSync(cwd, {recursive:true, force:true, maxRetries:3}));
    const participants = [
        {name:'Antigravity', agentId:'antigravity', sessionId:'member-a'},
        {name:'Claude', agentId:'claude-code', sessionId:'member-b'},
        {name:'DeepSeek', agentId:'deepseek-harness', sessionId:'member-c'},
    ];
    const chat = {id:'room', name:'Room', moderatorAgentId:'codex', moderatorConfig:{}, participants,
        allowModeratorDirectEdits:false, requireIdleParticipants:false, workspacePath:cwd, imagesDir:path.join(cwd,'images'), logPath:path.join(cwd,'chat.log')};
    const spawns = [], reports = [], handlers = new Map(), policy = {defaultPermissionMode:'standard'};
    const control = {signal:undefined};
    let attempt = 0;
    const manager = {spawn:async spec => { spawns.push(spec); return {success:true, pid:1}; }};
    const detector = {getAgent:async id => ({id, available:true, command:id, args:[], capabilities:{}})};
    function projectLocalLaunchScope({cwd, permissionMode}) {
        return {cwd, promptDirs:[{path:cwd, read:true, write:permissionMode !== 'readonly'}]};
    }
    const stubs = {
        electron:{app:{getPath:()=>cwd}, ipcMain:{handle:(name,fn)=>handlers.set(name,fn)}}, uuid:{v4:require('node:crypto').randomUUID},
        runtime:{getSecurityRuntime:()=>({getPolicy:()=>policy})},
        'safe-send':{createSafeSend:()=>noop}, ipcHandler:{withIpcErrorLogging:(_opts,fn)=> (_event,...args)=>fn(...args)},
        logger:{logger:{info:noop, error:noop, warn:noop, debug:noop}},
        sentry:{captureException:noop, captureMessage:async()=>{}},
        'group-chat-moderator':{isModeratorActive:()=>true, getModeratorSignal:()=>control.signal, getModeratorSessionId:()=> 'room-mod',
            getModeratorSystemPrompt:()=>'', getModeratorSynthesisPrompt:()=>'', startModeratorBatch:()=> 'mod-'+(++attempt), finishModeratorBatch:()=>true},
        'group-chat-storage':{getGroupChatDir:()=>cwd, loadGroupChat:async()=>chat, validateGroupWorkspace:noop,
            extractFirstSentence:s=>s, addGroupChatHistoryEntry:async (_room,entry)=>entry},
        'group-chat-turn-metrics':{beginGroupChatTurn:noop, finishGroupChatTurn:()=>({})},
        'group-chat-config':{getWindowsSpawnConfig:()=>({})}, resolveClaudeSpawnMode:{resolveClaudeSpawnMode:()=>({mode:'api'})},
        'group-chat-agent':{setActiveParticipantSession:noop}, 'idle-watchdog':{createIdleWatchdog:()=>({disarm:noop})},
        'power-manager':{powerManager:{addBlockReason:noop, removeBlockReason:noop}},
        groupChat:{groupChatEmitters:{emitMessage:(_id,msg)=>reports.push(msg)}},
        'local-managed-launch':{projectLocalLaunchScope, assertLocalScopeCurrent:(request, scope)=>
            assert.deepEqual(projectLocalLaunchScope(request), scope)},
        'agent-args':{getContextWindowValue:noop, prepareDelegatedLaunch:async request=>({
            args:[], agent:request.agent, ...projectLocalLaunchScope(request)})},
        'cue-agent-binary':{resolveCueAgentBinary:async opts=>opts.getDetectedPath()},
        claudeSpawnCore:{isAgentOwnWorkingDirectory:()=>false}, 'prompt-manager':{getPrompt:()=> '{{MESSAGE}}'},
        'session-recovery':{buildRecoveryContext:async()=> 'previous turns'},
    };
    const real = new Set(['group-chat-router','group-chat-log','group-chat-queue','spawnGroupChatAgent','atomic-json-store']);
    const cache = new Map();
    function load(filename) {
        if (cache.has(filename)) return cache.get(filename).exports;
        const mod = new Module(filename), local = Module.createRequire(filename);
        cache.set(filename,mod);
        mod.require = spec => {
            const key = path.basename(spec);
            if (Object.hasOwn(stubs,key)) return stubs[key];
            if (Module.isBuiltin(spec) || spec.includes('/shared/')) return local(spec);
            if (real.has(key)) return load(local.resolve(spec));
            return {};
        };
        mod._compile(fs.readFileSync(filename,'utf8'),filename);
        return mod.exports;
    }
    const api = name=>load(path.join(main,'group-chat',name+'.js'));
    const router = api('group-chat-router'), queue = api('group-chat-queue'), log = api('group-chat-log');
    t.after(async()=>{await queue.waitForQueueSettledForTests(); queue.resetGroupChatQueueForTests();});
    function registerIpc() {
        const ipc = load(path.join(main,'ipc/handlers/groupChat.js'));
        ipc.registerGroupChatHandlers({getMainWindow:()=>null, getProcessManager:()=>manager, getAgentDetector:()=>detector});
        return (name,...args)=> handlers.get('groupChat:'+name)(null,...args);
    }
    return {router, queue, log, chat, manager, detector, spawns, reports, cwd, registerIpc, policy, control};
}

for (const mode of ['standard','full','readonly']) {
    test('mixed room propagates '+mode+' through moderation, mentions, synthesis and participant recovery', async t=>{
        const {router, chat, log, manager, detector, spawns, reports} = roomFixture(t);
        const message = '@Antigravity @Claude @DeepSeek review';
        await router.routeUserMessage(chat.id,message,manager,detector,! (mode === 'readonly'),[],undefined,undefined,mode,'m1');
        await router.routeModeratorResponse(chat.id,message,manager,detector,mode === 'readonly');
        await router.spawnModeratorSynthesis(chat.id,manager,detector);
        await router.respawnParticipantWithRecovery(chat.id,'DeepSeek',manager,detector);
        const expected = ['codex', ...(mode === 'readonly' ? [] : ['antigravity']), 'claude-code','deepseek-harness','codex','deepseek-harness'];
        assert.deepEqual(spawns.map(s=>s.toolType),expected,JSON.stringify(reports));
        assert.ok(spawns.every(s=>s.permissionMode === mode && s.readOnlyMode === (mode === 'readonly') && s.yoloMode === (mode === 'full')));
        assert.equal(spawns[0].grantSessionId,spawns.at(-2).grantSessionId);
        assert.notEqual(spawns[0].grantSessionId,spawns.at(-1).grantSessionId);
        assert.equal(spawns.at(-1).grantSessionId,spawns.at(-3).grantSessionId);
        const turns = await log.readLog(chat.logPath);
        assert.equal(turns.filter(m=>m.messageId==='m1' && m.permissionMode===mode).length,1);
    });
}

test('denied message is retried independently while following messages and duplicate deliveries stay correct', async t=>{
    const {queue} = roomFixture(t);
    const sent = [], warnings=[];
    let refuse = true;
    queue.installGroupChatQueue({broadcast:noop, isIdle:()=>true, postSystemMessage:async(_id,msg)=>warnings.push(msg),
        send:async(_room,text,_images,_ro,mode,id)=>{
            sent.push([id,mode]);
            if (text === 'high risk' && refuse) throw Error('operator declined simulated high-risk action');
        }});
    const bad={id:'bad',text:'high risk',permissionMode:'standard'};
    const good={id:'good',text:'ordinary message',permissionMode:'full'};
    await queue.submitMessage('room',bad);
    await Promise.all([queue.submitMessage('room',good),queue.submitMessage('room',good)]);
    await queue.waitForQueueSettledForTests();
    const state=await queue.getQueue('room');
    assert.equal(state.paused,false);
    assert.deepEqual(state.items.map(i=>[i.id,i.failed]),[['bad',true]]);
    assert.deepEqual(sent,[['bad','standard'],['good','full']]);
    assert.equal(warnings.length,1);
    refuse=false;
    await queue.submitMessage('room',{...bad,retry:true});
    await queue.waitForQueueSettledForTests();
    assert.deepEqual((await queue.getQueue('room')).items,[]);
    assert.deepEqual(sent.at(-1),['bad','standard']);
});

test('restored work continues past an uncertain delivery, deduplicates IDs and honors a manual pause',async t=>{
    const {queue,cwd} = roomFixture(t);
    fs.writeFileSync(path.join(cwd,'queue.json'),JSON.stringify({items:[
        {id:'uncertain',text:'inflight',sending:true,permissionMode:'full'}, {id:'ready',text:'legacy',readOnlyMode:true}], paused:false, deliveredIds:['done']}));
    const sent=[];
    queue.installGroupChatQueue({broadcast:noop,isIdle:()=>true,postSystemMessage:async()=>{},send:async(_id,_text,_img,_ro,mode,id)=>sent.push([id,mode])});
    await queue.getQueue('room');
    await queue.waitForQueueSettledForTests();
    await queue.submitMessage('room',{id:'done',text:'duplicate'});
    await queue.resumeQueueFor('room','uncertain');
    await queue.waitForQueueSettledForTests();
    assert.deepEqual(sent,[['ready','readonly']]);
    const [item]=(await queue.getQueue('room')).items;
    assert.equal(item.deliveryUncertain,true);
    await queue.pauseQueueFor('room');
    await queue.submitMessage('room',{id:'new',text:'while paused'});
    assert.equal(sent.length,1);
    await queue.resumeQueueFor('room');
    await queue.waitForQueueSettledForTests();
    assert.deepEqual(sent.at(-1),['new','standard']);
});

test('a retry after failed spawn emits the original user message and attachments only once',async t=>{
    const {router,chat,log,manager,detector,spawns}=roomFixture(t);
    const ok=manager.spawn;
    manager.spawn=async()=>{throw Error('mock startup failed');};
    const send=()=>router.routeUserMessage(chat.id,'code | example\\',manager,detector,false,['data:image/png;base64,AQ=='],undefined,undefined,'standard','same|ID');
    await assert.rejects(send,/mock startup failed/);
    manager.spawn=ok;
    await send();
    const records=(await log.readLog(chat.logPath)).filter(m=>m.from==='user');
    assert.deepEqual(records.map(m=>[m.messageId,m.content]),[['same|ID','code | example\\']]);
    assert.equal(spawns.length,1);
    assert.deepEqual(fs.readdirSync(chat.imagesDir),records[0].images);
});

test('registered group IPC uses the saved mode for new messages and accepts legacy signatures',async t=>{
    const {registerIpc,policy,chat,spawns,queue}=roomFixture(t);
    const invoke=registerIpc();
    for(const mode of ['standard','full']) {
        policy.defaultPermissionMode=mode;
        await invoke('submitMessage',chat.id,{id:'message-'+mode,text:'hello'});
        await queue.waitForQueueSettledForTests();
    }
    await invoke('sendToModerator',chat.id,'legacy',[],true,undefined);
    assert.deepEqual(spawns.map(s=>s.permissionMode),['standard','full','readonly']);
});

test('a cancelled IPC submission keeps its reason and a later independent submission still starts',async t=>{
    const {registerIpc,control,spawns,queue,chat}=roomFixture(t);
    const invoke=registerIpc();
    control.signal=AbortSignal.abort(new Error('Cancelled this request'));
    const cancelled=await invoke('submitMessage',chat.id,{id:'cancelled',text:'one',permissionMode:'standard'});
    assert.equal(cancelled.items[0].failureReason,'Cancelled this request');
    assert.equal(cancelled.paused,false);
    control.signal=undefined;
    await invoke('submitMessage',chat.id,{id:'ordinary',text:'next',permissionMode:'standard'});
    await queue.waitForQueueSettledForTests();
    assert.deepEqual(spawns.map(spec=>spec.toolType),['codex']);
});

test('actual queue, moderator, review gateway and permission bridge isolate a declined high-risk action',async t=>{
    const {createReviewGateway}=require('../review-gateway');
    const {createSecurityRelayBridge}=require('../../maestro-adapter/security-relay-bridge');
    const {registerIpc, manager, chat, queue, cwd}=roomFixture(t);
    const prompts=[], delivered=[];
    const bridge=createSecurityRelayBridge({
        dataDir:cwd, reviewGateway:createReviewGateway({dataDir:cwd}),
        getPolicyConfig:()=>({highRiskConfirmEnabled:true}),
        getMainWindow:()=>({webContents:{send:(_channel,payload)=>{
            prompts.push(payload);
            setImmediate(()=>bridge.handlePermissionRespond(payload.requestId,{behavior:'deny'}));
        }}}),
    });
    let turn=0;
    manager.spawn=async spec=>{
        const context={sessionId:spec.sessionId,grantSessionId:spec.grantSessionId,permissionMode:spec.permissionMode,
            cwd,sessionDirs:[cwd],agentId:spec.toolType};
        if (++turn===1) {
            // Evaluate a synthetic tool description twice. No patch tool or provider is executed.
            const requested={...context,toolName:'apply_patch',input:{patch:'*** Begin Patch\n*** Delete File: mock-a.txt\n*** Delete File: mock-b.txt\n*** End Patch'}};
            const [first,duplicate]=await Promise.all([bridge.authorizeHostAction(requested),bridge.authorizeHostAction(requested)]);
            assert.equal(duplicate.behavior,'deny');
            if (first.behavior==='deny') throw Error(first.message);
        }
        const ordinary=await bridge.authorizeHostAction({...context,toolName:'Read',input:{file_path:path.join(cwd,'README.md')}});
        assert.equal(ordinary.behavior,'allow');
        delivered.push(spec.sessionId);
        return {success:true,pid:1};
    };
    const invoke=registerIpc();
    const failed=await invoke('submitMessage',chat.id,{id:'declined',text:'simulate tool review',permissionMode:'standard'});
    assert.equal(failed.paused,false);
    assert.match(failed.items[0].failureReason,/拒绝/);
    await invoke('submitMessage',chat.id,{id:'next',text:'read project reference',permissionMode:'standard'});
    await queue.waitForQueueSettledForTests();
    assert.equal(prompts.length,1);
    assert.equal(prompts[0].decisionSource,'high-risk');
    assert.equal(delivered.length,1);
    const final=await queue.getQueue(chat.id);
    assert.equal(final.paused,false);
    assert.deepEqual(final.items.map(item=>item.id),['declined']);
});
