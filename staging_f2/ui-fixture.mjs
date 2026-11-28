import { s as react, o as jsxRuntime } from './vendor-diff-CKYzT_-8.js';
import { t as client } from './vendor-react-Cuy6UG_Z.js';
import { MemberList as F2List, AddMembersDialog as F2Dialog, failureMessage as f2FailureMessage } from './group-chat-members.mjs';
const Q = react(), $ = jsxRuntime(), h=Q.createElement, noop=()=>{}, blank=()=>null;
const theme={colors:{border:'#888',textMain:'#111',textDim:'#555',accent:'#167',error:'#b22'}};
const sessions=[
    {id:'one',name:'Codex',toolType:'codex',cwd:'C:/workspace/one'},
    {id:'two',name:'Antigravity',toolType:'antigravity',cwd:'C:/workspace/two'},
    {id:'same',name:'Codex',toolType:'deepseek-harness',cwd:'C:/workspace/same'},
    {id:'terminal',name:'Shell',toolType:'terminal',cwd:'C:/shell'}
];
const Y=selector=>selector({sessions}), H={getState:()=>({sessions})};
const X={warn:noop,error:noop,getState:()=>({setGroupChats:fn=>fn([])})};
const J={getState:()=>({closeModal:noop})}, s=noop, A=String, B=notice=>window.toast=notice;
const lp=({title,children,footer})=>h('section',{role:'dialog','aria-label':title},children,footer);
const wd=({onConfirm,confirmLabel,confirmDisabled,onCancel})=>h('footer',null,h('button',{onClick:onConfirm,disabled:confirmDisabled},confirmLabel),h('button',{onClick:onCancel},'取消'));
const ou=({label,value,onChange})=>h('label',null,label,h('input',{'aria-label':label,value,onChange:e=>onChange(e.target.value)}));
const gm=blank, Xi=blank, Fm=blank, na=blank, wy=blank;
const Li={NEW_GROUP_CHAT:4,EDIT_GROUP_CHAT:5}, KM=[{id:'codex',name:'Codex',supported:true}],Yt=['codex'];
const Ya=()=>({isDirectory:true}), E=()=>true, Ur=()=>false, S=String;
const Us=()=>({selectedAgent:'codex',detectedAgents:KM,customEnvVars:{},customEnvVarsDisabled:{},maestroPPath:''});
const pf=sel=>sel({participantLiveOutput:new Map()});
const yn=()=>({colors:{},newPreferences:{}}), Uu=()=>({}),ai=async()=>({}),C9=v=>v,Be=()=>true,zp=()=>'', I9=({participant})=>h('p',{'data-card':participant.name},participant.name);
const XQ=blank,Fee=blank,Dn=noop;

window.calls=[];
window.maestro={
    agents:{getMaestroPDetectedPath:async()=>null},
    engineering:{},
    groupChat:{
        async create(...args){
            window.calls.push(['create',...args]);
            return {id:'created',initialParticipantResult:{results:[{id:'two',status:'failed',error:'暂时不可用'}]}};
        },
        getHistory:async()=>[],onHistoryEntry:()=>noop,
        async addParticipantsByAgentIds(room, ids){
            window.calls.push(['add',room,ids]);
            const rows=ids.map(id=>({id,status:window.failOnce && id==='two'?'failed':'added',error:'暂时不可用'}));
            window.failOnce=false;
            updateRoster(old=>[...old,...rows.filter(r=>r.status==='added').map(({id})=>({sourceSessionId:id,name:sessions.find(s=>s.id===id).name,sessionId:'record-'+id}))]);
            return {results:rows};
        }
    }
};

// The test server replaces only these two markers with installed, patched declarations.
__MAESTRO_TEST_COMPONENTS__
const onCreate = __MAESTRO_TEST_CREATE_HANDLER__;
let updateRoster;
function Screen(){
    const [members,setMembers]=Q.useState([]);updateRoster=setMembers;
    return h(Q.Fragment,null,
        h(nN,{theme,mode:'create',isOpen:true,onClose:noop,onCreate}),
        h(Iee,{theme,groupChatId:'room',participants:members,participantStates:new Map(),isOpen:true,activeTab:'participants',
            onTabChange:noop,onToggle:noop,shortcuts:{toggleRightPanel:{keys:[]}}}));
}
client().createRoot(document.getElementById('root')).render(h(Screen));

