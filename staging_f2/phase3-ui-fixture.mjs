const promptListeners=new Set();
const progressListeners=new Set();
const observers=new Map();
const diag=window.audit={faults:[],writes:[],unknown:[],stats:[],decisions:[],ready:false};
window.addEventListener('error',e=>diag.faults.push(e.error?.stack||e.message),true);
window.addEventListener('unhandledrejection',e=>diag.faults.push(String(e.reason?.stack||e.reason)));
const status={solidworks:{year:2025,state:'stopped'},python:{ready:true,version:{major:3,minor:12}},server:{source:'bundled'},
  clients:[{id:'codex',installed:true,configured:false}],prompt:{shouldPrompt:false,claimed:false}};
const subscribe=(set,fn)=>{set.add(fn);return()=>set.delete(fn);};
window.fireSetupPrompt=()=>promptListeners.forEach(fn=>fn({year:2025,unconfigured:['codex']}));
const known={
 platform:'win32',logger:{log(){},info(){},error(){},warn(){},debug(){}},
 engineering:{status:async()=>({year:2025,state:'stopped'}),setupStatus:async()=>status,setupPrompt:async(action)=>diag.decisions.push(action),
   setupConfigure:async()=>{diag.writes.push('configure');return{ok:true};},
   onSetupPromptRequest:fn=>subscribe(promptListeners,fn),onSetupProgress:fn=>subscribe(progressListeners,fn)},
 groupChat:{getHistory:async()=>[],onHistoryEntry:()=>()=>{},addParticipantsByAgentIds:async()=>{diag.writes.push('add');return{results:[]}}},
 agents:{getMaestroPDetectedPath:async()=>null,detect:async()=>[{id:'codex',name:'Codex',available:true}],getAll:async()=>[],getCapabilities:async()=>({})},
 settings:{get:async()=>undefined},shells:{detect:async()=>[]}
};
function apiFor(key,object={}){
 return new Proxy(object,{get(obj,prop){
    if(prop in obj)return obj[prop];
    if(typeof prop!=='string'|| prop==='then')return undefined;
    if(prop.startsWith('on'))return()=>()=>{};
    return (...args)=>{if(diag.unknown.length<200)diag.unknown.push(key+'.'+prop);return Promise.resolve(undefined);};
 }});
}
window.maestro=new Proxy(known,{get(obj,prop){
 if(prop in obj){const value=obj[prop];return value && typeof value==='object'?apiFor(prop,value):value;}
 if(typeof prop==='string')return apiFor(prop);
}});
try {
    const desktop=await import('./index-Bvvul4zH.js');
    const auditThemes=location.search==='?themes'?await import('./theme-browser.mjs'):null;
    const {PhaseReact:React,PhaseClient:client,PhasePanel:Iee,PhaseGroupModal:GroupModal,PhaseLayers:Layers,PhaseSessions:sessions}=desktop;
    const h=React.createElement;
    const theme={colors:{bgMain:'#202127',bgSidebar:'#252831',bgActivity:'#252831',border:'#585b68',textMain:'#f0f0f3',textDim:'#bbbfc5',accent:'#86b4ff',warning:'#fc9',error:'#f88',success:'#8fa'}};
    const agents=[{id:'source-codex',name:'Codex',toolType:'codex',cwd:'C:/audit/codex'}, {id:'source-antigravity',name:'Antigravity',toolType:'antigravity',cwd:'C:/audit/agy'}];
    sessions.setState({sessions:agents});
    const rows=[{name:'Codex',sessionId:'member-record',sourceSessionId:agents[0].id,agentId:'codex',addedAt:Date.now()}];
    function Scenario(){
        const [tab,change]=React.useState('participants'),[create,showCreate]=React.useState(false);
        const [panelTheme,setPanelTheme]=React.useState(theme);
        if(auditThemes) {
            window.themeAudit=auditThemes;
            window.selectAuditTheme=setPanelTheme;
        }
        window.fixtureCreate=()=>showCreate(true);
        return h(Layers,null,
           auditThemes && panelTheme.mode && h(auditThemes.ThemeHook,{theme:panelTheme}),
           h('button',{onClick:()=>showCreate(true),id:'fixture-create'},'打开建群'),
           h(Iee,{theme:panelTheme,groupChatId:'coexist',participants:rows,participantStates:new Map(),width:460,
              isOpen:true,onToggle:()=>{},setWidthState:()=>{},activeTab:tab,onTabChange:change,
              moderatorAgentId:'codex',moderatorSessionId:'mod',moderatorState:'idle',
              shortcuts:{toggleRightPanel:{keys:[]}},onEngineeringDraft:()=>{}}),
           create&&h(GroupModal,{theme,mode:'create',isOpen:true,onClose:()=>showCreate(false),onCreate:()=>diag.writes.push('create')}));
    }
    client.createRoot(document.getElementById('root')).render(h(Scenario));
    window.audit.ready=true;
}catch(e){diag.faults.push(e.stack||String(e));}
