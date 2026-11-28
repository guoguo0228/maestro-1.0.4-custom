"use strict";
/**
 * macOS application menu.
 *
 * Maestro is keyboard-first and every shortcut is matched in the renderer's
 * window keydown handler (`useMainKeyboardHandler`). That makes the native menu
 * a discovery surface rather than a dispatch surface: it exists so users can
 * *find* features and *learn* the keystroke, not so macOS can own the keystroke.
 *
 * Two rules follow from that, and both are load-bearing:
 *
 * 1. No command item sets `accelerator`. The keystroke is drawn as part of the
 *    LABEL instead, so it is visible without being registered with NSMenu and
 *    the keydown still reaches the renderer exactly as it does today. This is
 *    the same trap documented below for `role: 'close'` (Cmd+W) and `role: 'undo'`
 *    (Cmd+Z) - a registered accelerator is swallowed at the OS layer before the
 *    web contents ever sees it.
 *
 *    `registerAccelerator: false` is NOT a way around this. Electron marks that
 *    property `@platform linux,win32` (see electron.d.ts) and macOS ignores it
 *    outright, because NSMenuItem has no notion of an accelerator that displays
 *    but does not fire. Since this menu only exists on macOS, setting it would
 *    do nothing at all while reading like protection. There is no supported
 *    Electron API for a display-only accelerator; a label is the workaround.
 *
 *    This is not hypothetical. `Alt+N` (New File Tab) is Option+N on a Mac,
 *    which composes 'n' - registering it would eat the dead key and stop users
 *    typing accented characters into the composer. Every other item would lose
 *    its focus context too: an intercepted keystroke never reaches the focused
 *    xterm or browser webview, and the replayed synthetic event targets
 *    `window` rather than whatever the user was actually typing into.
 *
 * 2. Clicking an item does not call a handler directly. It sends the command's
 *    shortcut id to the focused window, and the renderer replays it as a
 *    synthetic keydown (see `useAppMenuBridge`). Menu clicks therefore run the
 *    exact same, already-tested code path as the keystroke - no parallel
 *    dispatch tree to keep in sync with App.tsx's handlers.
 *
 * The keystrokes shown are the user's *current* bindings, not the bundled
 * defaults: the renderer pushes its merged shortcut map over IPC on mount and
 * whenever the user remaps something, and the menu is rebuilt from it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MENU_COMMAND_CHANNEL = void 0;
exports.installApplicationMenu = installApplicationMenu;
exports.setMenuShortcutKeys = setMenuShortcutKeys;
exports.resetMenuShortcutKeysForTesting = resetMenuShortcutKeysForTesting;
const electron_1 = require("electron");
const platformDetection_1 = require("../shared/platformDetection");
const shortcutKeys_1 = require("../shared/shortcutKeys");
const logger_1 = require("./utils/logger");
/** IPC channel the renderer listens on for menu clicks. */
exports.MENU_COMMAND_CHANNEL = 'menu:command';
/**
 * Items appended to the app (Maestro) menu, after About. macOS users expect
 * Preferences to live here, and it is the one place nobody thinks to look for
 * an in-app button.
 */
const APP_MENU_COMMANDS = [
    { label: "设置…", shortcutId: 'settings' },
    { label: "智能体设置…", shortcutId: 'agentSettings' },
    { label: "键盘快捷键", shortcutId: 'help' },
];
const FILE_MENU_COMMANDS = [
    { label: "新建智能体", shortcutId: 'newInstance' },
    { label: "通过向导新建智能体…", shortcutId: 'openWizard' },
    { label: "新建群聊", shortcutId: 'newGroupChat' },
    'separator',
    { label: "新建标签页", shortcutId: 'newTab' },
    { label: "新建文件标签页", shortcutId: 'newFileTab' },
    { label: "新建浏览器标签页", shortcutId: 'newBrowserTab' },
    'separator',
    { label: "查找文件…", shortcutId: 'fuzzyFileSearch' },
    { label: "重命名标签页", shortcutId: 'renameTab' },
    'separator',
    { label: "关闭标签页", shortcutId: 'closeTab' },
    { label: "关闭其他标签页", shortcutId: 'closeOtherTabs' },
    { label: "关闭所有标签页", shortcutId: 'closeAllTabs' },
    { label: "重新打开已关闭的标签页", shortcutId: 'reopenClosedTab' },
    'separator',
    { label: "移除智能体", shortcutId: 'killInstance' },
];
const VIEW_MENU_COMMANDS = [
    { label: "显示或隐藏左侧栏", shortcutId: 'toggleSidebar' },
    { label: "显示或隐藏右侧栏", shortcutId: 'toggleRightPanel' },
    'separator',
    { label: "切换 AI 对话与命令终端", shortcutId: 'toggleMode' },
    { label: "跳转到最近的终端", shortcutId: 'jumpToTerminal' },
    { label: "清空终端", shortcutId: 'clearTerminal' },
    'separator',
    { label: "文件", shortcutId: 'goToFiles' },
    { label: "历史记录", shortcutId: 'goToHistory' },
    { label: "自动执行", shortcutId: 'goToAutoRun' },
    'separator',
    { label: "上一个标签页", shortcutId: 'prevTab' },
    { label: "下一个标签页", shortcutId: 'nextTab' },
    { label: "上一个智能体", shortcutId: 'cyclePrev' },
    { label: "下一个智能体", shortcutId: 'cycleNext' },
    'separator',
    { label: "快捷操作…", shortcutId: 'quickAction' },
    { label: "切换智能体…", shortcutId: 'agentSwitcher' },
    'separator',
    { label: "用量面板", shortcutId: 'usageDashboard' },
    { label: "系统日志查看器", shortcutId: 'systemLogs' },
    { label: "进程监视器", shortcutId: 'processMonitor' },
    'separator',
    { label: "增大字号", shortcutId: 'fontSizeIncrease' },
    { label: "减小字号", shortcutId: 'fontSizeDecrease' },
    { label: "恢复默认字号", shortcutId: 'fontSizeReset' },
];
/** Last shortcut map pushed by the renderer, used on every menu rebuild. */
let shortcutKeys = {};
/** Serialized form of the above, so redundant pushes don't rebuild the menu. */
let shortcutKeysSignature = '';
/**
 * Gap between an item's name and its keystroke in the menu label.
 *
 * NSMenu right-aligns a real accelerator in its own column, but this is plain
 * label text, so the spacing is ours to choose. Wide enough to read as a
 * separate column at the widths these menus actually render at; U+2002 EN SPACE
 * rather than a tab because NSMenu does not expand tab stops in item titles.
 */
const LABEL_SHORTCUT_GAP = '\u2002\u2002\u2002';
/**
 * Build a menu label with the command's current keystroke appended.
 *
 * Returns the bare label when the shortcut is unknown or unbound, so an item
 * with no binding simply shows its name rather than a dangling separator.
 *
 * This is deliberately a label and not an `accelerator` - see rule 1 in the
 * module comment. Passing `true` for `isMac` is safe because nothing builds
 * this menu off macOS (`installApplicationMenu` bails first).
 */
function labelWithShortcut(label, shortcutId) {
    const keys = shortcutKeys[shortcutId];
    if (!keys || keys.length === 0)
        return label;
    return `${label}${LABEL_SHORTCUT_GAP}${(0, shortcutKeys_1.formatShortcutKeysFor)(keys, true, '')}`;
}
/**
 * Route a menu click to the window it was invoked from (falling back to the
 * focused window, which is what the app menu reports since it has no owning
 * window, and what a non-BrowserWindow BaseWindow would leave us with).
 */
function sendMenuCommand(clickedWindow, shortcutId) {
    const target = clickedWindow instanceof electron_1.BrowserWindow ? clickedWindow : electron_1.BrowserWindow.getFocusedWindow();
    if (!target || target.isDestroyed() || target.webContents.isDestroyed())
        return;
    target.webContents.send(exports.MENU_COMMAND_CHANNEL, shortcutId);
}
function buildSubmenu(entries) {
    return entries.map((entry) => entry === 'separator'
        ? { type: 'separator' }
        : {
            // The keystroke goes in the LABEL, never in `accelerator` -
            // see rule 1 in the module comment. Registering it would let
            // NSMenu swallow the keydown before the renderer sees it.
            label: labelWithShortcut(entry.label, entry.shortcutId),
            click: (_item, window) => sendMenuCommand(window, entry.shortcutId),
        });
}
function buildTemplate() {
    return [
        {
            // Explicit appMenu - uses a custom Quit item instead of `role: 'quit'`
            // so we can swallow Opt+Cmd+Q. macOS auto-binds Opt+Cmd+Q to any
            // quit role (as "Quit and Keep Windows"), and that keystroke sits
            // one modifier away from Opt+Q (Maestro Cue), causing accidental
            // quits. Click events from accelerators carry modifier flags, so
            // we can detect Option held and ignore the keystroke entirely.
            role: 'appMenu',
            submenu: [
                { role: 'about' },
                { type: 'separator' },
                ...buildSubmenu(APP_MENU_COMMANDS),
                { type: 'separator' },
                { role: 'services' },
                { type: 'separator' },
                { role: 'hide' },
                { role: 'hideOthers' },
                { role: 'unhide' },
                { type: 'separator' },
                {
                    label: "退出 Maestro",
                    accelerator: 'Cmd+Q',
                    click: (_item, _window, event) => {
                        if (event?.altKey) {
                            logger_1.logger.info('Ignoring Opt+Cmd+Q to prevent accidental quit (too close to Opt+Q for Maestro Cue)', 'Menu');
                            return;
                        }
                        electron_1.app.quit();
                    },
                },
            ],
        },
        {
            label: "文件",
            submenu: buildSubmenu(FILE_MENU_COMMANDS),
        },
        {
            // Custom Edit menu - equivalent to `role: 'editMenu'` minus
            // `undo` / `redo`. Those built-in roles register Cmd+Z /
            // Cmd+Shift+Z as NSMenu-level accelerators that intercept the
            // keystroke at the OS layer before the renderer can see it
            // (same trap as `role: 'close'` eating Cmd+W - see the note
            // at the top of this module). Removing them frees Cmd+Z for the
            // image annotator's stroke-undo handler.
            //
            // Side effect: Chromium in Electron relies on the Edit > Undo
            // menu role to deliver Cmd+Z to focused textareas/inputs on
            // macOS, so without it native text-field undo silently does
            // nothing. The renderer-side `useTextEditorUndo` hook
            // (src/renderer/hooks/keyboard/useTextEditorUndo.ts) restores
            // that behavior by calling `document.execCommand('undo')` on
            // text targets. The annotator's own Cmd+Z listener bails out
            // for text targets, so the two paths don't conflict.
            label: "编辑",
            submenu: [
                { role: 'cut' },
                { role: 'copy' },
                { role: 'paste' },
                { role: 'pasteAndMatchStyle' },
                { role: 'delete' },
                { type: 'separator' },
                { role: 'selectAll' },
            ],
        },
        {
            label: "视图",
            submenu: buildSubmenu(VIEW_MENU_COMMANDS),
        },
        {
            // IMPORTANT: Do NOT add { role: 'close' } here. It registers Cmd+W as a
            // native accelerator, which intercepts the keystroke at the NSMenu level
            // before it reaches the renderer, breaking Cmd+W tab-close in both AI and
            // terminal modes. Window closing is handled by the app lifecycle (Cmd+Q
            // quits, red traffic light hides) so the native Close item is unnecessary.
            label: "窗口",
            submenu: [{ role: 'minimize' }, { role: 'zoom' }],
        },
    ];
}
/**
 * Install the application menu.
 *
 * On macOS this also prevents the OS from injecting native "Show Previous Tab"
 * (Cmd+Shift+{) and "Show Next Tab" (Cmd+Shift+}) items into the default Window
 * menu - without a custom menu those are intercepted at the NSMenu level and
 * never reach the renderer.
 *
 * On Windows/Linux the menu bar is removed entirely; Maestro uses its own UI.
 */
function installApplicationMenu() {
    if (!(0, platformDetection_1.isMacOS)()) {
        electron_1.Menu.setApplicationMenu(null);
        return;
    }
    electron_1.Menu.setApplicationMenu(electron_1.Menu.buildFromTemplate(buildTemplate()));
}
/**
 * Store the renderer's current shortcut bindings and rebuild the menu so the
 * displayed accelerators match what the user actually has bound. No-ops when
 * the bindings are unchanged, so multiple windows pushing the same map (or a
 * settings write that didn't touch shortcuts) doesn't thrash the menu.
 */
function setMenuShortcutKeys(keys) {
    if (!(0, platformDetection_1.isMacOS)())
        return;
    const signature = JSON.stringify(keys);
    if (signature === shortcutKeysSignature)
        return;
    shortcutKeysSignature = signature;
    shortcutKeys = keys;
    installApplicationMenu();
}
/** Test seam: drop the cached bindings so the next push always rebuilds. */
function resetMenuShortcutKeysForTesting() {
    shortcutKeys = {};
    shortcutKeysSignature = '';
}
