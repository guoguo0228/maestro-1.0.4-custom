"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createNotificationApi = createNotificationApi;
/**
 * Preload API for notifications
 *
 * Provides the window.maestro.notification namespace for:
 * - Showing OS notifications
 * - Custom notification commands (e.g., TTS, logging, etc.)
 * - Notification command completion events
 */
const electron_1 = require("electron");
/**
 * Creates the notification API object for preload exposure
 */
function installTaskbarReadReceipts(send) {
    if (process.platform !== 'win32') return;
    const attribute='data-maestro-unread-view';
    const selector='['+attribute+']';
    let frame=0,last='';
    function publish(){
        frame=0;
        const views=[];
        if(document.visibilityState==='visible' && document.hasFocus()) {
            for(const region of document.querySelectorAll(selector)){
                if(!region.getClientRects().length || !region.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue;
                try {
                    const parts=JSON.parse(region.getAttribute(attribute));
                    const scroller=parts[0]==="tab"?region.querySelector(".overflow-y-auto"):region;
                    if(!scroller) continue;
                    const bounds=scroller.getBoundingClientRect();
                    const top=Math.max(0,bounds.top), bottom=Math.min(innerHeight,bounds.bottom);
                    const ids=new Set();
                    for(const row of region.querySelectorAll("[data-maestro-read-marker]")){
                        const rect=row.getBoundingClientRect();
                        if(rect.bottom<=top || !rect.width || !rect.height) continue;
                        if(rect.top>=bottom) break;
                        ids.add(row.getAttribute("data-maestro-read-marker"));
                    }
                    views.push([parts,[...ids]]);
                } catch { /* view was unmounted */ }
            }
        }
        const serialized=JSON.stringify(views);
        if(serialized!==last) { last=serialized;send(views); }
    }
    function next(){if(!frame) frame=requestAnimationFrame(publish);}
    function reset(){last='';next();}
    const relevant=selector+",[data-maestro-read-marker]";
    const includesRegion=node=>node.nodeType===1 && (node.matches(relevant)||node.querySelector(relevant));
    function start(){
        new MutationObserver(changes=>{
            if(changes.some(c=>c.type==="attributes"
                ? (c.attributeName===attribute || c.attributeName==="data-maestro-read-marker" ||
                    c.target.matches(selector) || c.target.querySelector(selector))
                : [...c.addedNodes,...c.removedNodes].some(includesRegion))) next();
        }).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:[attribute,"data-maestro-read-marker","class","hidden","style"]});
        document.addEventListener("scroll",next,{capture:true,passive:true});
        window.addEventListener("resize",next);
        window.addEventListener('focus',reset);
        window.addEventListener('blur',()=>{last='';send([]);});
        document.addEventListener('visibilitychange',reset);
        next();
    }
    if(document.readyState==='loading')window.addEventListener('DOMContentLoaded',start,{once:true});
    else start();
}

function createNotificationApi() {
    installTaskbarReadReceipts(views => electron_1.ipcRenderer.send("taskbarUnread:view",views));
    return {
        /** Apply a history mutation in the main process and wait for durable acknowledgement. */
        changeHistory: (change) => electron_1.ipcRenderer.invoke('notification:changeHistory', change),
        /** Observe the shared history after another window's committed mutation. */
        onHistoryChanged: (callback) => {
            const handler = (_event, snapshot) => callback(snapshot);
            electron_1.ipcRenderer.on('notification:historyChanged', handler);
            return () => electron_1.ipcRenderer.removeListener('notification:historyChanged', handler);
        },
        /** Focus the window and tab currently owning this source agent. */
        reportFinalReply: (session,tab,user,reply) => electron_1.ipcRenderer.send("taskbarUnread:reply",session,tab,user,reply),
        navigateToSource: (sessionId, tabId, action) => electron_1.ipcRenderer.invoke('notification:navigateToSource', sessionId, tabId, action),
        /** Run in the owning window and acknowledge whether its destination was available. */
        onActivateAction: (callback) => {
            const handler = async (_event, action, responseChannel) => {
                if (!responseChannel?.startsWith('notification:activateAction:response:'))
                    return;
                try {
                    electron_1.ipcRenderer.send(responseChannel, (await callback(action)) === true);
                }
                catch {
                    electron_1.ipcRenderer.send(responseChannel, false);
                }
            };
            electron_1.ipcRenderer.on('notification:activateAction', handler);
            return () => electron_1.ipcRenderer.removeListener('notification:activateAction', handler);
        },
        /**
         * Show an OS notification
         * @param title - Notification title
         * @param body - Notification body text
         * @param sessionId - Optional session ID for click-to-navigate
         * @param tabId - Optional tab ID for click-to-navigate
         */
        show: (title, body, sessionId, tabId) => electron_1.ipcRenderer.invoke('notification:show', title, body, sessionId, tabId),
        /**
         * Execute a custom notification command (e.g., TTS, logging)
         * @param text - Text to pass to the command via stdin
         * @param command - Command to execute (default: 'say' on macOS)
         * @param vars - Optional Maestro context exposed to the command as
         *   MAESTRO_NOTIFY_* environment variables (agent, tab, group, task)
         */
        speak: (text, command, vars) => 
        // Only append `vars` when provided so the wire call stays 3-arg for
        // existing callers (and their tests) that don't pass context.
        vars === undefined
            ? electron_1.ipcRenderer.invoke('notification:speak', text, command)
            : electron_1.ipcRenderer.invoke('notification:speak', text, command, vars),
        /**
         * Stop a running notification command process
         * @param notificationId - ID of the notification process to stop
         */
        stopSpeak: (notificationId) => electron_1.ipcRenderer.invoke('notification:stopSpeak', notificationId),
        /**
         * Subscribe to notification command completion events
         * @param handler - Callback when a notification command completes
         * @returns Cleanup function to unsubscribe
         */
        onCommandCompleted: (handler) => {
            const wrappedHandler = (_event, notificationId) => handler(notificationId);
            electron_1.ipcRenderer.on('notification:commandCompleted', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('notification:commandCompleted', wrappedHandler);
        },
        /** @deprecated Use onCommandCompleted instead */
        onTtsCompleted: (handler) => {
            const wrappedHandler = (_event, notificationId) => handler(notificationId);
            electron_1.ipcRenderer.on('notification:commandCompleted', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('notification:commandCompleted', wrappedHandler);
        },
    };
}
