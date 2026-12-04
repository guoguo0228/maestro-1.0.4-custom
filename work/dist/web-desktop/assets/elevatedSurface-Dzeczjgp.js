import{c as o,r as n}from"./colorContrast-CqDv9DMW.js";var d=.05,b=.35,c="0 10px 28px rgb(0 0 0 / 0.5), 0 2px 6px rgb(0 0 0 / 0.3)",u="0 10px 28px rgb(0 0 0 / 0.16), 0 2px 6px rgb(0 0 0 / 0.1)";function x(r){const e=r.surfaceElevated??n(r.bgActivity,r.textMain,d),t=n(r.border,r.textMain,b),a=o(e);return{background:e,border:t,shadow:a!==null&&a>.4?u:c}}function p(r){const{background:e,border:t,shadow:a}=x(r.colors);return{backgroundColor:e,border:`1px solid ${t}`,boxShadow:a}}export{x as n,p as t};

//# sourceMappingURL=elevatedSurface-Dzeczjgp.js.map
import {i as maestroReactModule} from "./vendor-react-BgYChrJX.js";
// React removes floating surfaces during the same commit as the action. A short,
// inert visual copy can finish that transition without keeping the action live.
const mfReact = maestroReactModule();
const mfReduced = matchMedia('(prefers-reduced-motion: reduce)');
const mfExits = new Set();
let mfLayer;
function mfExitLayer() {
  if (mfLayer) return mfLayer;
  const host=document.createElement('div');
  host.dataset.menuExitLayer='';
  host.inert=true;
  host.setAttribute('aria-hidden','true');
  host.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483000;';
  const root=host.attachShadow({mode:'open'});
  for(const el of document.head.querySelectorAll('link[rel="stylesheet"],style')) root.append(el.cloneNode(true));
  const reset=document.createElement('style');
  reset.textContent='*,*::before,*::after{pointer-events:none!important;animation:none!important;transition:none!important}';
  root.append(reset);document.documentElement.append(host);
  mfLayer=root;
  return root;
}
function mfRetire(element) {
  if(mfReduced.matches||!element.isConnected||document.visibilityState==='hidden') return;
  const rect=element.getBoundingClientRect(),style=getComputedStyle(element);
  if(!rect.width||!rect.height||style.visibility==='hidden'||Number(style.opacity)<.04)return;
  // A disappearing parent already contains the painted nested menu.
  if([...mfExits].some(old=>old.source.contains(element)))return;
  for(const old of mfExits)if(element.contains(old.source))old.remove();
  const box=document.createElement('div');
  const copy=element.cloneNode(true);
  const width=element.offsetWidth||rect.width,height=element.offsetHeight||rect.height;
  box.style.cssText='position:absolute;pointer-events:none;margin:0;';
  Object.assign(box.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px',
    font:style.font,color:style.color,direction:style.direction,transformOrigin:style.transformOrigin});
  const fix=(prop,value)=>copy.style.setProperty(prop,value,'important');
  for(const [prop,value] of Object.entries({position:'absolute',inset:'0 auto auto 0',margin:'0',width:width+'px',
    height:height+'px','min-width':'0','min-height':'0','max-width':'none','max-height':'none',
    'box-sizing':'border-box',transform:'none','transform-origin':'0 0',translate:'none',opacity:'1',
    scale:(rect.width/width)+' '+(rect.height/height),visibility:'visible'}))fix(prop,value);
  // Preserve inherited sizing and the surface's material when the original was
  // styled through an ancestor that is outside the shadow tree.
  for(const prop of ['background-color','border-radius','box-shadow','border','padding','font-size','line-height'])fix(prop,style.getPropertyValue(prop));
  box.append(copy);mfExitLayer().append(box);
  copy.scrollTop=element.scrollTop;copy.scrollLeft=element.scrollLeft;
  const scrollNodes=element.querySelectorAll('.overflow-y-auto,.overflow-auto,[role=listbox]');
  const scrollCopies=copy.querySelectorAll('.overflow-y-auto,.overflow-auto,[role=listbox]');
  scrollNodes.forEach((n,i)=>{scrollCopies[i].scrollTop=n.scrollTop;scrollCopies[i].scrollLeft=n.scrollLeft;});
  const exit=box.animate([{opacity:style.opacity,scale:'1'},{opacity:0,scale:'.965 .92'}],
    {duration:105,easing:'cubic-bezier(.42,0,.7,.42)',fill:'forwards'});
  const record={source:element,rect,remove(){mfExits.delete(record);box.remove();exit.cancel();}};
  mfExits.add(record);exit.finished.then(record.remove,()=>{});
}
mfReduced.addEventListener('change',()=>{if(mfReduced.matches)for(const record of mfExits)record.remove();});
function mfMakeSurface(tag) {
  return mfReact.forwardRef(function MenuSurface(props,forwarded) {
    const local=mfReact.useRef(null);
    const attach=mfReact.useMemo(()=>element=>{
      local.current=element;
      if(typeof forwarded==='function')return forwarded(element);
      if(forwarded)forwarded.current=element;
    },[forwarded]);
    mfReact.useLayoutEffect(()=>{
      const el=local.current;
      if(!el)return;
      if(!mfReduced.matches)mfExitLayer();
      const rect=el.getBoundingClientRect();
      let horizontal=/(?:^| )right-0(?: |$)/.test(el.className)?'right':'left';
      const vertical=/bottom-full/.test(el.className)?'bottom':'top';
      if(el.dataset.testid==='session-context-flyout'){
        const parent=document.querySelector('[data-testid="session-context-menu"]');
        if(parent && rect.right<=parent.getBoundingClientRect().left+8)horizontal='right';
      }
      el.style.setProperty('--mf-origin',el.classList.contains('maestro-phone-sheet__panel')?'center bottom':horizontal+' '+vertical);
      for(const old of mfExits)if(old.source.dataset.mfSurface===el.dataset.mfSurface &&
        (old.source.dataset.testid||old.source.className)===(el.dataset.testid||el.className))old.remove();
      return ()=>mfRetire(el);
    },[]);
    return mfReact.createElement(tag,{...props,ref:attach,'data-mf-surface':tag});
  });
}
export const mfSurface=Object.fromEntries(['div','ul','section','nav','menu'].map(tag=>[tag,mfMakeSurface(tag)]));

function MenuRegion({open,children}) {
  const last=mfReact.useRef(null);
  const [retained,setRetained]=mfReact.useState(false);
  mfReact.useLayoutEffect(()=>{
    if(open){last.current=children;return;}
    if(!last.current)return;
    const release=()=>{last.current=null;setRetained(false);};
    if(mfReduced.matches){release();return;}
    setRetained(true);
    const timer=setTimeout(release,140);
    return ()=>clearTimeout(timer);
  },[open,children]);
  return mfReact.createElement('div',{className:'mf-region','data-open':open?'true':'false',
    inert:!open,'aria-hidden':!open||undefined},mfReact.createElement('div',{className:'mf-region-inner'},open?children:(retained||last.current?last.current:null)));
}
export function mfRegion(open,render){return mfReact.createElement(MenuRegion,{open:!!open},open?render():null);}
export function mfSwap(open,expanded,collapsed){
  return mfReact.createElement(mfReact.Fragment,null,mfRegion(open,expanded),mfRegion(!open,collapsed));
}
