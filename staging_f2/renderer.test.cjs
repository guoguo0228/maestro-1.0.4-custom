'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { once } = require('node:events');
const { openTestBuild } = require('./test-build.cjs');
const { paths } = require('./patch.cjs');

function between(source, start, end) {
    const i=source.indexOf(start), j=source.indexOf(end,i+start.length);
    assert.ok(i>=0 && j>i,start);
    return source.slice(i,j);
}

function connect(ws) {
    let n=0;
    const responses=new Map();
    ws.addEventListener('message', e=>{
        const m=JSON.parse(e.data);
        const receive=responses.get(m.id);
        if(receive){responses.delete(m.id);receive(m);}
    });
    return async (method,params={})=>{
        const id=++n;
        const reply=new Promise(resolve=>responses.set(id,resolve));
        ws.send(JSON.stringify({id,method,params}));
        const result=await reply;
        if(result.error)throw Error(result.error.message);
        return result.result;
    };
}

async function exercise() {
    const wait = async predicate => {
        const deadline=performance.now()+4500;
        while(!predicate()){
            if(window.faults.length) throw Error(window.faults.join('\n'));
            if(performance.now()>deadline)throw Error('页面未达到预期状态：'+predicate+' '+document.body.innerText.slice(-650));
            await new Promise(resolve=>setTimeout(resolve,25));
        }
    };
    const check=(condition,text)=>{if(!condition)throw Error(text);};
    const all=(selector,scope=document)=>Array.from(scope.querySelectorAll(selector));
    const btn=(caption,scope=document)=>all('button',scope).find(e=>e.textContent===caption);
    const dialog=name=>document.querySelector('[role=dialog][aria-label="'+name+'"]');
    const labels=scope=>all('fieldset label',scope);
    const box=(scope,cwd)=>labels(scope).find(l=>l.textContent.includes(cwd)).querySelector('input');
    await wait(()=>dialog('新建群聊') && btn('添加智能体'));
    const form=dialog('新建群聊');
    check(labels(form).length===3 && !form.textContent.includes('C:/shell'),'终端过滤');
    check(getComputedStyle(form.querySelector('fieldset .overflow-y-auto')).overflowY==='auto','实际安装包的列表滚动样式');
    check(form.textContent.includes('Antigravity') && form.textContent.includes('DeepSeek Harness'),'提供方与工作目录显示');
    const input=form.querySelector('[aria-label="群聊名称"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'浏览器测试群');
    input.dispatchEvent(new Event('input',{bubbles:true}));
    btn('全选',form).click();
    await wait(()=>box(form,'workspace/one').checked && box(form,'workspace/two').checked);
    check(box(form,'workspace/same').disabled,'全选应避免同名冲突');
    btn('清空',form).click();await wait(()=>!box(form,'workspace/one').checked);
    box(form,'workspace/two').click();
    await wait(()=>!btn('创建',form).disabled);
    btn('创建',form).click();
    await wait(()=>window.toast);
    const created=window.calls[0];
    check(created[0]==='create' && created.length===7 && created[5]===undefined && created[6].join()==='two','创建传参错位');
    check(window.toast.message.includes('Antigravity') && window.toast.message.includes('重试'),'建群部分成功提示');
    const open=all('button').filter(b=>b.textContent==='添加智能体');
    check(open.length===2,'成员页顶端和空状态均应可添加');
    open[1].click();await wait(()=>dialog('添加智能体'));
    let picker=dialog('添加智能体');
    btn('全选',picker).click();
    window.failOnce=true;
    await wait(()=>!btn('确认添加',picker).disabled);
    btn('确认添加',picker).click();
    await wait(()=>picker.querySelector('[role=alert]') && document.querySelector('[data-card=Codex]'));
    check(picker.textContent.includes('已入群') && picker.textContent.includes('群内已有同名成员'),'成员或冲突未标注');
    check(box(picker,'workspace/one').disabled && box(picker,'workspace/same').disabled,'已加入或重名未禁用');
    check(box(picker,'workspace/two').checked,'失败项未保留');
    btn('确认添加',picker).click();await wait(()=>!dialog('添加智能体') && document.querySelector('[data-card=Antigravity]'));
    check(JSON.stringify(window.calls.slice(1))===JSON.stringify([['add','room',['one','two']],['add','room',['two']]]),'重试范围错误');
    btn('添加智能体').click();await wait(()=>dialog('添加智能体'));
    picker=dialog('添加智能体');check(btn('确认添加',picker).disabled,'全员已入群时不应确认');
    btn('取消',picker).click();await wait(()=>!dialog('添加智能体'));
    return {calls:window.calls.length,cards:all('[data-card]').map(n=>n.textContent)};
}

test('Edge renders installed 1.0.4 create / members components and exercises selection, notifications and retry', {timeout:45000}, async t=>{
    const build=openTestBuild();
    const index=build.read(paths.index), modal=build.read(paths.modal);
    const template=await fs.readFile(path.join(__dirname,'ui-fixture.mjs'),'utf8');
    const rightStart=index.indexOf('function Iee(');
    const right=index.slice(rightStart,index.indexOf('}function ',rightStart)+1);
    const fixture=template.replace('__MAESTRO_TEST_COMPONENTS__',()=>between(index,'function F2MemberList(','function rN(')+right)
        .replace('__MAESTRO_TEST_CREATE_HANDLER__',()=>between(modal,'async(e,t,n,r,i,ids)=>','},[s]),h=')+'}');
    const server=http.createServer((req,res)=>{
        try{
            const name=new URL(req.url,'http://localhost').pathname.slice(1);
            if(!name){
                res.setHeader('Content-Type','text/html; charset=utf-8');
                return res.end('<link rel="stylesheet" href="/index-DCrT44Za.css"><div id="root"></div><script>window.faults=[];onerror=(m,u,l,c,e)=>faults.push(String(e?.stack||m));onunhandledrejection=e=>faults.push(String(e.reason))</script><script type="module" src="/fixture.mjs"></script>');
            }
            if(!/^[\w.-]+$/.test(name)||name==='favicon.ico'){res.writeHead(404);return res.end();}
            res.setHeader('Content-Type',name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
            if(name==='fixture.mjs') return res.end(fixture);
            res.end(build.read('dist/renderer/assets/'+name));
        }catch{res.writeHead(404);res.end();}
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const profile=await fs.mkdtemp(path.join(__dirname,'.edge-test-'));
    const edge=process.env.MAESTRO_TEST_BROWSER || path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe');
    const browser=spawn(edge,['--headless=new','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
    const exited=once(browser,'exit');
    let ws, browserWs;
    t.after(async()=>{
        ws?.close();
        if(browserWs?.readyState===WebSocket.OPEN){browserWs.send(JSON.stringify({id:999,method:'Browser.close'}));browserWs.close();}
        if(browser.exitCode===null){
            await Promise.race([exited,delay(2200)]);
            if(browser.exitCode===null){browser.kill();await Promise.race([exited,delay(2200)]);}
        }
        server.closeAllConnections();server.close();build.close();
        await fs.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
    });
    let port, browserPath;
    for(let i=0;i<100&&!port;i++){
        try{[port,browserPath]=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/);}catch{await delay(75);}
    }
    assert.ok(port,'Edge failed to start with the isolated profile');
    browserWs=new WebSocket('ws://127.0.0.1:'+port+browserPath);await once(browserWs,'open');
    const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await once(ws,'open');
    const cmd=connect(ws);
    await cmd('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
    // The navigation may commit before, during, or after the command response.
    for(let i=0;i<100;i++){
        try{if((await cmd('Runtime.evaluate',{expression:'Array.isArray(window.faults)'})).result.value)break;}catch{}
        await delay(50);
    }
    const result=await cmd('Runtime.evaluate',{expression:'('+exercise.toString()+')()',awaitPromise:true,returnByValue:true});
    assert.equal(result.exceptionDetails,undefined,result.exceptionDetails?.exception?.description);
    assert.equal(result.result.value.calls,3);
});

