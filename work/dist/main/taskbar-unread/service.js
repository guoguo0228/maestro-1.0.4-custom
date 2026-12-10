'use strict';
const {app,BrowserWindow,ipcMain,nativeImage}=require('electron');
const path=require('node:path');
const {UnreadLedger}=require('./ledger');
const {makeIcon}=require('./icon');
const windows=new Map(), icons=new Map();
let ledger, db, timer, registered=false;
const valid=s=>typeof s==='string' && s.length>0 && s.length<=512;
function store() {
    if (ledger) return ledger;
    const Database=require('better-sqlite3');
    db=new Database(path.join(app.getPath('userData'),'taskbar-unread.sqlite3'));
    ledger=new UnreadLedger(db);
    return ledger;
}
function key(parts) { return JSON.stringify(parts); }
function focused(w) { return !w.isDestroyed() && w.isVisible() && !w.isMinimized() && w.isFocused(); }
function icon(n) {
    if (n === 0) return null;
    if (!icons.has(n)) {
        if (icons.size>=12) icons.delete(icons.keys().next().value);
        icons.set(n,makeIcon(nativeImage,n));
    }
    return icons.get(n);
}
function paint() {
    clearTimeout(timer);
    timer=setTimeout(()=>{
        timer=null;
        protect(()=>{
            const n=store().total();
            for(const [w,state] of windows){
                if(w.isDestroyed() || state.count===n) continue;
                protect(() => {
                    w.setOverlayIcon(icon(n), n === 0 ? '' : n + ' 条未读消息');
                    state.count=n;
                });
            }
        });
    },65);
}
function protect(fn) {
    try { return fn(); } catch(error) {
        console.warn('[Maestro taskbar unread]',error.message);
    }
}
function attach(w) {
    if(process.platform!=='win32' || windows.has(w)) return;
    const state={views:new Map(),count:null};
    windows.set(w,state);
    function invalidate(){state.views.clear();}
    w.on('blur',invalidate);
    w.on('hide',invalidate);
    function refreshOverlay() {
        state.count=null;
        paint();
    }
    // The taskbar button can be recreated when a window is shown or restored.
    w.on('show',refreshOverlay);
    w.on('restore',refreshOverlay);
    w.webContents.on('did-start-navigation',(_e,_url,inPlace,main)=>{if(main&&!inPlace) invalidate();});
    w.webContents.on('render-process-gone',invalidate);
    w.once('closed',()=>{
        windows.delete(w);
        // Explorer may change which window represents the grouped taskbar button.
        for(const survivor of windows.values()) survivor.count=null;
        if(windows.size) paint();
    });
    paint();
}
function add(k,id,marker) {
    const viewed=[...windows].some(([w,s])=>focused(w) && s.views.get(k)?.has(marker));
    if(store().add(k,id,marker,viewed)) paint();
}
function moderator(room,message) {
    if(process.platform!=='win32' || !valid(room) || message?.from!=='moderator' ||
        !valid(message.messageId) || !message.content?.trim()) return;
    protect(()=>add(key(['group',room]),message.messageId,message.messageId));
}
function register() {
    if(registered || process.platform!=='win32') return;
    registered=true;
    function sender(e) {
        if(e.senderFrame!==e.sender.mainFrame) return;
        const w=BrowserWindow.fromWebContents(e.sender);
        return windows.has(w)?w:undefined;
    }
    ipcMain.on('taskbarUnread:reply',(e,session,tab,user,reply)=>{
        if(!sender(e) || ![session,tab,user,reply].every(valid)) return;
        protect(()=>add(key(['tab',session,tab]),key([user,reply]),reply));
    });
    ipcMain.on('taskbarUnread:view',(e,views)=>{
        const w=sender(e);
        if(!w) return;
        const state=windows.get(w);
        state.views.clear();
        if(!focused(w) || !Array.isArray(views)) return;
        protect(()=>{
            let changed=false;
            for(const view of views.slice(0,64)){
                if(!Array.isArray(view) || view.length!==2) continue;
                const [parts,markers]=view;
                if(!Array.isArray(parts)||!parts.every(valid)||!Array.isArray(markers)) continue;
                if(!((parts[0]==='tab'&&parts.length===3)||(parts[0]==='group'&&parts.length===2))) continue;
                const k=key(parts), ids=markers.slice(-64).filter(valid);
                state.views.set(k,new Set(ids));
                if(store().read(k,ids)) changed=true;
            }
            if(changed) paint();
        });
    });
    app.once('will-quit',()=>{clearTimeout(timer);db?.close();db=null;ledger=null;icons.clear();});
}
module.exports={attach,register,moderator};
