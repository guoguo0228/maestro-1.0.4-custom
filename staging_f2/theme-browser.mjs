import {fo as themes} from './sessionStore-BOfv1dld.js';
import {rs as useThemeStyles} from './Modal-MwE3lmzN.js';

export const ids = Object.keys(themes);
export function ThemeHook({theme}) {
    useThemeStyles({themeColors:theme.colors,themeMode:theme.mode,glossLevel:'normal'});
    return null;
}

const query = selector => document.querySelector(selector);
const style = node => getComputedStyle(node);
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
const ui = () => window.__maestroSolidworksUi;
const card = () => query('[data-maestro-solidworks-setup-card]');
const modal = () => query('.mss-modal');
function insist(condition,message) { if (!condition) throw Error(message); }
async function wait(test,label) {
    const end=performance.now()+3000;
    while (!test()) {
        if(performance.now()>end)throw Error(label);
        await pause(10);
    }
}
function click(scope,text) {
    const button=[...scope.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
    insist(button,'Missing button '+text);
    button.click();
}
const healthy = {solidworks:{year:2025,state:'stopped'},server:{source:'configured'},
    python:{ready:true,version:{major:3,minor:13}},clients:['codex','antigravity'].map(id=>({id,installed:true,configured:true})),
    prompt:{shouldPrompt:false}};
const repair = {solidworks:{state:'unavailable'},server:null,python:{ready:false},
    clients:[{id:'codex',installed:false},{id:'antigravity',installed:true,configured:false,issues:['python-deps-missing']}],
    prompt:{shouldPrompt:true,claimed:false}};
const pending = {...healthy,clients:[{id:'codex',installed:true,configured:false},
    {id:'antigravity',installed:true,configured:false,issues:['config-path-invalid']}],prompt:{shouldPrompt:true,claimed:false}};
let scenario=healthy, removeOK=true;
async function useStatus(next) {
    scenario=next;
    await ui().refreshCard(true);
}
export async function prepare() {
    // The test page hosts the desktop right panel without the application's full-window shell.
    // Paint the exposed shell in the actual theme before sampling the area around a fixed toast.
    document.body.style.backgroundColor='var(--bg-main)';
    window.maestro.engineering.setupStatus=async()=>{
        if(!scenario)throw Error('模拟状态检测失败');
        return scenario;
    };
    window.maestro.engineering.setupRemove=async()=>({ok:removeOK});
    click(document,'工程软件');
    await wait(()=>card()?.querySelector('.mss-card-row'),'engineering card mount');
    await useStatus(repair);
    ui().showPromptModal({year:2025,unconfigured:['antigravity']});
    insist(modal(),'initial modal mount');
}
export async function select(id) {
    const t=themes[id], previousCard=card(), previousModal=modal();
    insist(previousCard && previousModal,'expected mounted card and prompt before switching');
    const agentStyle=query('#maestro-solidworks-theme-style');
    const oldCss=agentStyle.textContent, oldSurface=style(previousCard).backgroundColor;
    let updated=false, elapsed;
    const started=performance.now();
    const observer=new MutationObserver(()=>{updated=true;elapsed=performance.now()-started;});
    observer.observe(agentStyle,{childList:true});
    try {
        window.selectAuditTheme(t);
        await wait(()=>updated && document.documentElement.dataset.themeMode===t.mode &&
            document.documentElement.style.getPropertyValue('--bg-main').toLowerCase()===t.colors.bgMain.toLowerCase(),'theme sync '+id);
    } finally { observer.disconnect(); }
    insist(card()===previousCard && modal()===previousModal,'theme change remounted card or prompt');
    const base=document.documentElement.style;
    const surface=style(previousCard).backgroundColor;
    const probe=document.createElement('div');
    probe.style.backgroundColor='var(--surface-elevated)';
    previousCard.parentElement.append(probe);
    const expected=style(probe).backgroundColor;
    probe.remove();
    insist(surface===expected && style(previousModal).backgroundColor===expected,'card/modal did not adopt Maestro surface '+id+' '+surface+' '+expected);
    return {id,mode:t.mode,ms:elapsed,sameNodes:true,cssChanged:oldCss!==agentStyle.textContent,
        surfaceChanged:oldSurface!==surface,surface,accent:base.getPropertyValue('--accent-color')};
}

// Read the painted foreground/background independently of the connector's palette functions.
const rgba = value => {
    const match=value.match(/^rgba?\(([^)]+)\)$/);
    insist(match,'unexpected computed color '+value);
    const [r,g,b,a=1]=match[1].split(',').map(Number);
    return [r,g,b,a];
};
const over = (fg,bg) => fg.slice(0,3).map((v,i)=>v*fg[3]+bg[i]*(1-fg[3]));
function backdrop(node) {
    if(!node)return [255,255,255];
    const fg=rgba(style(node).backgroundColor);
    return fg[3]===1?fg.slice(0,3):over(fg,backdrop(node.parentElement));
}
function luminance(rgb) {
    const linear=rgb.map(channel=>{
        const v=channel/255;
        return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;
    });
    return linear[0]*0.2126+linear[1]*0.7152+linear[2]*0.0722;
}
function ratio(a,b) {
    const x=luminance(a),y=luminance(b);
    return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}
function measure(rows,label,node,kind='text') {
    insist(node?.isConnected && node.getBoundingClientRect().width>0,'missing '+label);
    const s=style(node);
    if(kind==='border')insist(parseFloat(s.borderTopWidth)>0 && s.borderTopStyle!=='none',label+' missing stroke');
    insist(s.opacity==='1',label+' unexpected opacity '+s.opacity);
    const filter=s.filter;
    const brightness=filter==='none'?1:Number(/^brightness\(([\d.]+)\)$/.exec(filter)?.[1]);
    insist(Number.isFinite(brightness),'unsupported filter '+filter);
    const paint=rgb=>rgb.map(v=>Math.min(255,Math.round(v*brightness)));
    const inside=backdrop(node);
    let outside=backdrop(node.parentElement);
    if(kind==='border' && node.matches('.mss-toast')){
        const rect=node.getBoundingClientRect();
        const beside=document.elementFromPoint(rect.left-2,rect.top+rect.height/2);
        insist(beside && !node.contains(beside),'toast border surround unavailable');
        outside=backdrop(beside);
    }
    const fg=kind==='text'?paint(over(rgba(s.color),inside)):paint(over(rgba(s.borderTopColor),inside));
    // For a modal the inner surface is deterministic; its scrim may cover arbitrary content.
    const bg=kind==='text'||node.matches('.mss-modal')?paint(inside):outside;
    const value=ratio(fg,bg);
    rows.push({label,kind,ratio:value,fg,bg,pass:value>=(kind==='text'?4.5:3)});
}
function capture(scope,prefix,rows) {
    const all=[scope,...scope.querySelectorAll('*')];
    const occurrences=new Map();
    for(const node of all) {
        const name=node.classList.length?[...node.classList].join('.'):node.localName;
        const count=(occurrences.get(name)||0)+1;
        occurrences.set(name,count);
        const label=prefix+'/'+name+(count>1?'['+count+']':'');
        if([...node.childNodes].some(c=>c.nodeType===Node.TEXT_NODE && c.textContent.trim()))
            measure(rows,label,node);
        if(node.matches('.mss-card,.mss-modal,.mss-btn,.mss-badge,.mss-toast'))measure(rows,label,node,'border');
    }
}
export async function surfaces() {
    const rows=[];
    ui().onProgress({message:'正在检测连接器'});
    capture(modal(),'prompt',rows);
    ui().closeTopModal();
    await useStatus(healthy);
    capture(card(),'configured',rows);
    for(const ok of [true,false]){
        removeOK=ok;
        click(card(),'移除配置');
        capture(modal(),'confirm',rows);
        click(modal(),'确认移除');
        const css=ok?'.mss-toast-ok':'.mss-toast-bad';
        await wait(()=>query(css),'expected '+css);
        capture(query(css),ok?'toast-ok':'toast-bad',rows);
    }
    await useStatus(pending);
    capture(card(),'pending',rows);
    await useStatus(null);
    capture(card(),'detect-error',rows);
    await useStatus(repair);
    capture(card(),'repair',rows);
    click(card(),'安装 Python');
    capture(modal(),'python',rows);
    ui().closeTopModal();
    return rows;
}
export function hover(selector) {
    const rows=[];
    const node=card().querySelector(selector);
    measure(rows,'hover/'+node.className,node);
    measure(rows,'hover/'+node.className,node,'border');
    return rows;
}
export async function reopen() {
    if(scenario!==repair)await useStatus(repair);
    ui().showPromptModal({year:2025,unconfigured:['antigravity']});
}
export async function example(ready) {
    await useStatus(ready?healthy:repair);
    ui().onProgress({message:'检测完成'});
    card().scrollIntoView({block:'center'});
    const rect=card().getBoundingClientRect();
    return {x:rect.left+scrollX,y:rect.top+scrollY,width:rect.width,height:rect.height,scale:1};
}

export function typography() {
    const root=document.documentElement, body=document.body, parent=card().parentElement;
    const nodes={card:card(),modal:modal(),button:card().querySelector('button'),badge:card().querySelector('.mss-badge'),
        toast:query('.mss-toast-bad')};
    const snapshot=()=>Object.fromEntries(Object.entries(nodes).map(([name,el])=>[name,{
        family:style(el).fontFamily,size:parseFloat(style(el).fontSize),weight:style(el).fontWeight
    }]));
    root.style.fontSize='16px';root.style.fontFamily='Georgia, serif';
    const inherited=snapshot();
    root.style.setProperty('--maestro-font-interface','Georgia, serif');
    const initial=snapshot();
    root.style.fontSize='20px';body.style.fontFamily='Consolas, monospace';parent.style.fontFamily='Arial, sans-serif';
    const scaled=snapshot();
    parent.style.fontSize='28px';body.style.fontSize='24px';
    const parentOnly=snapshot();
    const multiplier=Object.keys(nodes).every(k=>scaled[k].size/initial[k].size===1.25);
    const inheritedParents=['card','button','badge'].every(k=>scaled[k].family===style(parent).fontFamily)
        && ['modal','toast'].every(k=>scaled[k].family===style(body).fontFamily);
    const interfaceFont=Object.values(initial).every(n=>n.family===style(root).fontFamily);
    return {rootFamily:root.style.fontFamily,rootOnlyInitial:inherited,initial,scaled,parentOnly,multiplier,inheritedParents,interfaceFont};
}
