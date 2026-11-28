'use strict';
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../work/dist/renderer/assets');
const read=p=>fs.readFileSync(path.join(dir,p),'utf8');
const themeRun=process.argv.includes('--themes');
const report=path.join(__dirname,themeRun?'theme-browser-results.json':'phase3-ui-results.json');
const evidence={rightTabs:[],dialogs:[],drafts:[],reverseOrder:[],defects:[]};
function instrument(){
    const source=read('index-Bvvul4zH.js');
    const start=source.lastIndexOf('new URLSearchParams(window.location.search).has(`cadenzaHud`)?');
    const end=source.indexOf(';export{',start);
    assert.ok(start>0 && end>start && source.slice(start,end).includes('C_.createRoot'));
    return source.slice(0,start)+'void 0;export{Q as PhaseReact,C_ as PhaseClient,Iee as PhasePanel,nN as PhaseGroupModal,Ri as PhaseLayers,Y as PhaseSessions}'+source.slice(end);
}
function serving(){
    const index=instrument();
    return http.createServer((req,res)=>{
        const name=new URL(req.url,'http://localhost').pathname.slice(1);
        try{
            if(!name){
                res.setHeader('Content-Type','text/html; charset=utf-8');
                res.setHeader('Content-Security-Policy',"default-src 'self' data: blob:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self';");
                return res.end('<meta charset="utf-8"><link rel="stylesheet" href="index-DCrT44Za.css"><div id="root"></div><script src="phase3-ui-fixture.mjs" type="module"></script>');
            }
            if(!/^[\w.-]+$/.test(name)){res.writeHead(404);return res.end();}
            if(name==='favicon.ico'){res.writeHead(204);return res.end();}
            const content=['phase3-ui-fixture.mjs','theme-browser.mjs'].includes(name)?fs.readFileSync(path.join(__dirname,name)):name==='index-Bvvul4zH.js'?index:fs.readFileSync(path.join(dir,name));
            res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript; charset=utf-8');
            res.end(content);
        }catch{res.writeHead(404);res.end();}
    });
}
async function socket(url){
    const ws=new WebSocket(url);
    await once(ws,'open');
    const pending=new Map();
    ws.addEventListener('message',event=>{
        const reply=JSON.parse(event.data);
        const result=pending.get(reply.id);
        if(result){pending.delete(reply.id);result(reply);}
    });
    let next=0;
    return { ws, async send(method,params={}){
        const id=++next;
        const p=new Promise(resolve=>pending.set(id,resolve));
        ws.send(JSON.stringify({id,method,params}));
        const reply=await p;
        if(reply.error)throw Error(reply.error.message);
        return reply.result;
    }};
}
async function audit(cdp){
    async function evaluate(expression){
        const r=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
        if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);
        return r.result.value;
    }
    const stateExpr=`(()=>{
      const getButtons=(scope=document)=>[...scope.querySelectorAll('button')].map(b=>b.textContent.trim());
      const native=[...document.querySelectorAll('[role=dialog]')].filter(node=>!node.closest('.mss-overlay'));
      const sw=document.querySelector('.mss-modal');
      const overlay=node=>{for(let el=node;el;el=el.parentElement){if(getComputedStyle(el).position==='fixed')return el;}return null;};
      const center=sw?.getBoundingClientRect();
      const layer=window.__maestroLayerStack?.getTopLayer();
      return {ready:window.audit?.ready,buttons:getButtons(),dialogs:native.map(n=>n.getAttribute('aria-label')||n.querySelector('h1,h2,h3')?.textContent||n.textContent.slice(0,30)),
         nativeZ:native.map(n=>getComputedStyle(overlay(n)||n).zIndex),
         sw:document.querySelectorAll('.mss-overlay').length,swZ:sw?getComputedStyle(overlay(sw)).zIndex:null,
         layer:layer?{id:layer.id,type:layer.type,priority:layer.priority}:null,
         top:sw?!!document.elementFromPoint(center.x+center.width/2,center.y+center.height/2)?.closest('.mss-modal'):null,
         cards:document.querySelectorAll('[data-maestro-solidworks-setup-card]').length,
         add:getButtons().filter(s=>s==='添加智能体').length,
         focusOwner:document.activeElement?.closest('.mss-modal')?'SolidWorks':document.activeElement?.closest('[role=dialog]')?'group':'page',
         focus:(document.activeElement?.getAttribute('aria-label')||document.activeElement?.textContent||'').trim().slice(0,65),
         faults:window.audit?.faults||[],did:window.audit?.decisions, writes:window.audit?.writes,unknown:window.audit?.unknown?.slice(-12)};
    })()`;
    const state=()=>evaluate(stateExpr);
    const wait=async(fn,label)=>{
        let seen;
        for(let i=0;i<90;i++){seen=await state();if(seen.faults.length)throw Error(seen.faults.join('\n'));if(fn(seen))return seen;await delay(50);}
        throw Error(label+' '+JSON.stringify(seen));
    };
    async function click(name, scope='document'){
        const result=await evaluate(`(()=>{const b=[...${scope}.querySelectorAll('button')].find(n=>n.textContent.trim()===${JSON.stringify(name)});if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,front:b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};})()`);
        assert.ok(result?.front,'button hit test '+name+' '+JSON.stringify(result));
        for(const type of ['mousePressed','mouseReleased'])await cdp.send('Input.dispatchMouseEvent',{type,x:result.x,y:result.y,button:'left',clickCount:1});
    }
    async function esc(){
        for(const type of ['keyDown','keyUp'])await cdp.send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        await delay(100);
    }
    await wait(s=>s.ready&&s.add===1,'initial panel');
    for(let i=0;i<5;i++){
        for(const name of ['历史记录','工程软件','群聊成员']){
            await click(name);
            const s=await wait(s=>name==='群聊成员'?s.add===1&&s.cards===0:name==='工程软件'?s.cards===1&&s.add===0&&s.buttons.includes('重新检测'):s.add===0&&s.cards===0,'tab '+name);
            evidence.rightTabs.push({cycle:i+1,tab:name,add:s.add,cards:s.cards});
        }
    }
    const snap=async(label)=>{const s=await state();evidence.dialogs.push({label,groups:s.dialogs,sw:s.sw,nativeZ:s.nativeZ,swZ:s.swZ,swOnTop:s.top,focusOwner:s.focusOwner,focus:s.focus,layer:s.layer,decisions:s.did});return s;};
    function check(condition, message) {
        if (!condition) evidence.defects.push(message);
    }
    const onlyGroup = (s, group) => s.dialogs.length === 1 && s.dialogs[0] === group;
    const swIsTopLayer = s => s.layer?.type === 'modal' && s.layer.priority === 1065;
    const clickSnooze = () => click('稍后提醒（7天）', `document.querySelector('.mss-modal')`);
    // Recover only after the measured keystrokes so a failure cannot mask the next scenario.
    async function clearDialogs() {
        if ((await state()).sw) {
            await clickSnooze();
            await wait(s=>s.sw===0,'cleanup SW');
        }
        if ((await state()).dialogs.length) {
            await click('取消',`document.querySelector('[role=dialog]')`);
            await wait(s=>s.dialogs.length===0,'cleanup group');
        }
    }
    await evaluate('fireSetupPrompt()');
    const alone = await wait(s=>s.sw===1 && swIsTopLayer(s),'SW alone registered with layer stack');
    await esc();
    const swEscape=await snap('SW alone / Escape');
    check(swEscape.sw===0 && !swEscape.layer && swEscape.dialogs.length===0,'Standalone Escape must close and unregister the SolidWorks prompt');
    check(swEscape.did.length===alone.did.length,'Standalone Escape must preserve prompt preferences');
    await clearDialogs();
    for(const group of ['添加智能体','新建群聊']){
        const open=async()=>{await click(group==='添加智能体'?group:'打开建群');await wait(s=>onlyGroup(s,group)&&s.buttons.includes('全选'),'open '+group);};
        await open();await esc();await wait(s=>s.dialogs.length===0,'standalone escape '+group);
        await open();
        const isCreate=group==='新建群聊';
        // Keep the actual dialog node so a remount with a restored value cannot pass as preservation.
        await evaluate("window.audit.draftDialog=document.querySelector('[role=dialog]');void 0");
        const nameInput = "window.audit.draftDialog.querySelector('input[placeholder*=登录验证]')";
        const checkbox = "[...window.audit.draftDialog.querySelectorAll('fieldset label')].find(l=>l.textContent.includes('Antigravity')).querySelector('input')";
        if(isCreate){
            await evaluate(nameInput+'.focus()');
            await cdp.send('Input.insertText',{text:'保留此草稿'});
        }
        await evaluate(checkbox+'.click()');
        const readDraft=()=>evaluate(`window.audit.draftDialog === document.querySelector('[role=dialog]') ? {
            name: ${isCreate ? nameInput+'.value' : 'null'}, antigravityChecked: ${checkbox}.checked
        } : null`);
        const previousDraft = await readDraft();
        assert.deepEqual(previousDraft,{name:isCreate?'保留此草稿':null,antigravityChecked:true});
        await evaluate('fireSetupPrompt();fireSetupPrompt()');await wait(s=>s.sw===1&&onlyGroup(s,group)&&swIsTopLayer(s),'both open, SolidWorks registered on top');
        const above=await snap(group+' / SW on top');
        assert.ok(above.top && Number(above.swZ)>Number(above.nativeZ[0]),'SW overlay is visibly uppermost');
        check(swIsTopLayer(above),group+' / foreground prompt must own the top layer');
        await esc();
        const after=await snap(group+' / first Escape');
        check(after.sw===0 && onlyGroup(after,group),group+' / first Escape must close only SolidWorks');
        check(after.did.length===above.did.length,group+' / first Escape must preserve prompt preferences');
        const currentDraft = await readDraft();
        evidence.drafts.push({group,previousDraft,afterFirstEscape:currentDraft});
        check(currentDraft?.name===previousDraft.name && currentDraft?.antigravityChecked===true,
              group+' / first Escape must preserve the draft in the original dialog');
        await esc();
        const second=await snap(group+' / second Escape');
        check(second.sw===0 && second.dialogs.length===0 && !second.layer,group+' / second Escape must close the group dialog');
        await clearDialogs();
        await open();
        await evaluate('fireSetupPrompt()');await wait(s=>s.sw===1,'SW above '+group);
        await clickSnooze();await wait(s=>s.sw===0,'click close SW');
        const afterClick=await snap(group+' / explicit SW dismissal');
        assert.equal(afterClick.dialogs.length,1,'explicit SW dismissal preserves group dialog');
        await click('取消',`document.querySelector('[role=dialog]')`);await wait(s=>s.dialogs.length===0,'close group dialog');
        // A second dialog can be requested by application code while the SW prompt is up.
        // Its opener must be blocked to physical pointer input. This extra scenario deliberately
        // opens it programmatically, separate from the user-reachable startup race above.
        await evaluate('fireSetupPrompt()');await wait(s=>s.sw===1&&swIsTopLayer(s),'SW first');
        const reverse=await evaluate(`(()=>{const b=${isCreate?"document.querySelector('#fixture-create')":"[...document.querySelectorAll('button')].find(n=>n.textContent.trim()==='添加智能体')"};const rect=b.getBoundingClientRect();const blocked=!b.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));b.click();return blocked;})()`);
        await wait(s=>s.sw===1&&s.dialogs.length===1,'group requested after SW');
        await delay(350); // allow native modal registration and deferred initial focus to settle
        const reversed=await snap(group+' / opened programmatically after SW');
        assert.ok(reverse && reversed.top);
        check(reversed.focusOwner==='SolidWorks',group+' / later group mount must leave focus in SolidWorks');
        check(swIsTopLayer(reversed),group+' / later group mount must leave SolidWorks on top of the layer stack');
        await esc();
        const reverseEsc=await snap(group+' / reverse-order Escape');
        evidence.reverseOrder.push({group,openerBlockedToPointer:reverse,focusOwner:reversed.focusOwner,afterFirstEscape:{groups:reverseEsc.dialogs,sw:reverseEsc.sw}});
        check(reverseEsc.sw===0 && onlyGroup(reverseEsc,group),group+' / reverse-order Escape must close only SolidWorks');
        check(reverseEsc.did.length===reversed.did.length,group+' / reverse-order Escape must preserve prompt preferences');
        await clearDialogs();
    }
    evidence.runtimeFaults=(await state()).faults;
    evidence.configOrMembershipWrites=(await state()).writes;
    assert.deepEqual(evidence.runtimeFaults,[]);
    assert.deepEqual(evidence.configOrMembershipWrites,[]);
}
async function main(){
    const server=serving();
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const dir=await fsp.mkdtemp(path.join(__dirname,'.phase3-edge-'));
    const edge=process.env.MAESTRO_TEST_BROWSER||path.join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe');
    const proc=spawn(edge,['--headless=new','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--no-default-browser-check','--window-size=1320,900','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{windowsHide:true,stdio:'ignore'});
    const exited=once(proc,'exit');let browser,page;
    try {
        let port,route;
        for(let i=0;i<120&&!port;i++){try{[port,route]=(await fsp.readFile(path.join(dir,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/);}catch{await delay(50);}}
        assert.ok(port,'Edge startup');
        browser=await socket('ws://127.0.0.1:'+port+route);
        const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
        page=await socket(targets.find(x=>x.type==='page').webSocketDebuggerUrl);
        const origin='http://127.0.0.1:'+server.address().port+'/';
        const requiredModules=['group-chat-members.mjs','solidworks-setup-ui.mjs','useModalLayer-MYwpmS_x.js'];
        const parsedModules=new Set();
        evidence.consoleErrors=[];
        evidence.browserExceptions=[];
        page.ws.addEventListener('message',event=>{
            const {method,params}=JSON.parse(event.data);
            if(method==='Runtime.consoleAPICalled' && ['error','assert'].includes(params.type)){
                evidence.consoleErrors.push(params.args.map(a=>a.value??a.description).join(' '));
            }
            if(method==='Runtime.exceptionThrown')evidence.browserExceptions.push(params.exceptionDetails.exception?.description??params.exceptionDetails.text);
            if(method!=='Debugger.scriptParsed'||!params.isModule||!params.url.startsWith(origin))return;
            const name=params.url.slice(origin.length);
            if(requiredModules.includes(name))parsedModules.add(name);
        });
        await page.send('Debugger.enable');
        await page.send('Runtime.enable');
        await page.send('Page.navigate',{url:origin+(themeRun?'?themes':'')});
        if(themeRun) {
            await require('./theme-audit.cjs')(page,evidence);
            return;
        }
        await audit(page);
        assert.deepEqual(evidence.browserExceptions,[]);
        assert.deepEqual(evidence.consoleErrors,[]);
        evidence.parsedModules=[...parsedModules].sort();
        assert.deepEqual(evidence.parsedModules,requiredModules);
        assert.equal(evidence.defects.length,0,evidence.defects.join('\n'));
        console.log(JSON.stringify({tabChecks:evidence.rightTabs.length, dialogs:evidence.dialogs, defects:evidence.defects}));
    }catch(error){
        evidence.failure=error.stack||String(error);
        throw error;
    }finally{
        page?.ws.close();
        if(browser){browser.ws.send(JSON.stringify({id:500000,method:'Browser.close'}));browser.ws.close();}
        if(proc.exitCode===null){await Promise.race([exited,delay(2000)]);if(proc.exitCode===null){proc.kill();await Promise.race([exited,delay(1000)]);}}
        server.closeAllConnections();server.close();
        fs.writeFileSync(report,JSON.stringify(evidence,null,2)+'\n');
        await fsp.rm(dir,{recursive:true,force:true,maxRetries:12,retryDelay:150});
    }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
