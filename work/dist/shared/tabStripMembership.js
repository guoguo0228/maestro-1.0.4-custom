"use strict";
/**
 * Which of an agent's tabs the tab strip draws.
 *
 * A tab draws a chip when it has a slot in the strip: a standalone ref in
 * `unifiedTabOrder`, or a leaf in one of the agent's tiled groups (the group
 * ref stands in for its members). A hidden AI tab (`AITab.hidden`: consults,
 * background dispatches, Quick Chat, archived relays) keeps its slot but draws
 * no chip until the user reveals it.
 *
 * A tab with no slot at all is ORPHANED. Nothing creates one on purpose: it is
 * a tab the user closed, snoozed or moved whose record survived the write
 * (#2008). The renderer's restore repair appends every slotless tab to the
 * order, so an orphan left on disk comes back as a chip on the next launch.
 *
 * Pure and structural (no renderer types), because three places must agree
 * exactly: `maestro-cli session list` (main, from the store), the Usage
 * Dashboard "Open Tabs" card (renderer, from memory), and the load-time repair
 * that clears orphans from the store.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.STRIP_TAB_FIELDS = void 0;
exports.stripTabKey = stripTabKey;
exports.collectGroupMemberTabKeys = collectGroupMemberTabKeys;
exports.tabStripSlotKeys = tabStripSlotKeys;
exports.tabStripVisibility = tabStripVisibility;
exports.countTabStrip = countTabStrip;
exports.countOpenTabs = countOpenTabs;
exports.dropOrphanedTabs = dropOrphanedTabs;
/** The session field that holds each kind of tab. */
exports.STRIP_TAB_FIELDS = {
    ai: 'aiTabs',
    file: 'filePreviewTabs',
    browser: 'browserTabs',
    terminal: 'terminalTabs',
};
const STRIP_TAB_TYPES = Object.keys(exports.STRIP_TAB_FIELDS);
/** The `type:id` key a strip slot is identified by. */
function stripTabKey(type, id) {
    return `${type}:${id}`;
}
function asArray(value) {
    return Array.isArray(value) ? value : [];
}
/** The `type:id` key of every tab that is a leaf in one of the agent's tiled groups. */
function collectGroupMemberTabKeys(record) {
    const session = record;
    const keys = new Set();
    const walk = (node) => {
        if (!node || typeof node !== 'object')
            return;
        const n = node;
        if (n.kind === 'leaf') {
            if (typeof n.tab?.type === 'string' && typeof n.tab.id === 'string') {
                keys.add(stripTabKey(n.tab.type, n.tab.id));
            }
            return;
        }
        asArray(n.children).forEach(walk);
    };
    for (const group of asArray(session.tabGroups)) {
        walk(group?.layout);
    }
    return keys;
}
/**
 * Every slot the strip has for this agent: standalone order refs plus tiled
 * group leaves. Null for a legacy record with no `unifiedTabOrder` array: the
 * restore builds that order from the tab lists, so none of its tabs is orphaned.
 */
function tabStripSlotKeys(record) {
    const session = record;
    if (!Array.isArray(session.unifiedTabOrder))
        return null;
    const keys = collectGroupMemberTabKeys(session);
    for (const ref of session.unifiedTabOrder) {
        const r = ref;
        if (typeof r?.type === 'string' && typeof r.id === 'string') {
            keys.add(stripTabKey(r.type, r.id));
        }
    }
    return keys;
}
/**
 * Where one tab stands. A hidden AI tab is `hidden` whether or not it has a
 * slot: it draws no chip either way, and `hidden` is the state a user can act on.
 *
 * @param slots The agent's `tabStripSlotKeys()`, computed once per agent.
 */
function tabStripVisibility(type, tab, slots) {
    if (type === 'ai' && tab.hidden === true)
        return 'hidden';
    if (!slots || typeof tab.id !== 'string')
        return 'visible';
    return slots.has(stripTabKey(type, tab.id)) ? 'visible' : 'orphaned';
}
/** Count an agent's tabs by kind and visibility. */
function countTabStrip(record) {
    const session = record;
    const slots = tabStripSlotKeys(session);
    const counts = {};
    for (const type of STRIP_TAB_TYPES) {
        const bucket = { visible: 0, hidden: 0, orphaned: 0 };
        for (const tab of asArray(session[exports.STRIP_TAB_FIELDS[type]])) {
            if (!tab || typeof tab !== 'object')
                continue;
            bucket[tabStripVisibility(type, tab, slots)]++;
        }
        counts[type] = bucket;
    }
    return counts;
}
/**
 * Tabs the strip draws a chip for, every kind together. The Usage Dashboard
 * "Open Tabs" card and the default `maestro-cli session list --type all` count
 * both come from this, so the two numbers agree.
 */
function countOpenTabs(session) {
    const counts = countTabStrip(session);
    return STRIP_TAB_TYPES.reduce((total, type) => total + counts[type].visible, 0);
}
/**
 * The record without its orphaned tabs, and how many were dropped. The record
 * is the same reference when it has none.
 *
 * Hidden AI tabs are kept even without a slot: a non-persistent Quick Chat can
 * legitimately sit outside the order, and a hidden tab never comes back as a
 * chip. Each dropped tab's transcript stays in its provider session, the same
 * as any closed tab's.
 */
function dropOrphanedTabs(session) {
    const slots = tabStripSlotKeys(session);
    if (!slots)
        return { session, dropped: 0 };
    let next = null;
    let dropped = 0;
    for (const type of STRIP_TAB_TYPES) {
        const field = exports.STRIP_TAB_FIELDS[type];
        const tabs = session[field];
        if (!Array.isArray(tabs))
            continue;
        const kept = tabs.filter((tab) => !tab ||
            typeof tab !== 'object' ||
            tabStripVisibility(type, tab, slots) !== 'orphaned');
        if (kept.length === tabs.length)
            continue;
        dropped += tabs.length - kept.length;
        next = { ...(next ?? session), [field]: kept };
    }
    return { session: next ?? session, dropped };
}
