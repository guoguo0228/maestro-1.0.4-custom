"use strict";
/**
 * Tier 0 (data-only) plugin contributions.
 *
 * A plugin declares what it adds to Maestro under `contributes` in its
 * plugin.json. Tier 0 contributions are pure data - no code executes - so they
 * are validated with the same hand-rolled, bundle-safe approach as the manifest
 * itself, then aggregated across all active plugins into typed buckets the host
 * registries can consume.
 *
 * Ids are namespaced by plugin id (`<pluginId>/<localId>`) so two plugins can
 * declare a theme called "midnight" without colliding, and so any contribution
 * can always be traced back to the plugin that supplied it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.HOST_VIEW_SURFACES = exports.isUiSurface = exports.PROTECTED_UI_SURFACES = exports.UI_SURFACES = exports.MAX_PANEL_POST_BYTES = exports.MAX_HOST_VIEW_BLOCKS_BYTES = void 0;
exports.serializedJsonByteLength = serializedJsonByteLength;
exports.isProtectedUiSurface = isProtectedUiSurface;
exports.isPluginUiSurface = isPluginUiSurface;
exports.isHostUiSurface = isHostUiSurface;
exports.validatePluginUiMount = validatePluginUiMount;
exports.isHostViewSurface = isHostViewSurface;
exports.matchesGroupingPattern = matchesGroupingPattern;
exports.groupingRuleMatches = groupingRuleMatches;
exports.collectContributions = collectContributions;
exports.aggregateContributions = aggregateContributions;
exports.isHostViewBlocks = isHostViewBlocks;
exports.gateContributions = gateContributions;
/**
 * Maximum UTF-8 size of one host view's serialized BlockView data. This pure
 * contract is shared by declaration parsing and runtime host-view updates so
 * plugin input cannot bypass the sandbox RPC message limit.
 */
exports.MAX_HOST_VIEW_BLOCKS_BYTES = 1000000;
/**
 * Maximum UTF-8 size of ONE host-to-panel push (`ui.panelPost`). Panel data is
 * a live update stream, not a bulk transfer, so the per-message cap is small
 * and deliberate: it bounds what a plugin can force through the sandbox RPC,
 * the main-to-renderer IPC, and the webview bridge in a single call.
 */
exports.MAX_PANEL_POST_BYTES = 64 * 1024;
/**
 * Size of JSON data as it crosses a UTF-8 message boundary. Returns null when
 * the value is not serializable, rather than throwing from an input validator.
 */
function serializedJsonByteLength(value) {
    let serialized;
    try {
        serialized = JSON.stringify(value);
    }
    catch {
        return null;
    }
    if (typeof serialized !== 'string')
        return null;
    let bytes = 0;
    for (let index = 0; index < serialized.length; index += 1) {
        const codePoint = serialized.codePointAt(index);
        if (codePoint === undefined)
            continue;
        if (codePoint <= 0x7f) {
            bytes += 1;
        }
        else if (codePoint <= 0x7ff) {
            bytes += 2;
        }
        else if (codePoint <= 0xffff) {
            bytes += 3;
        }
        else {
            bytes += 4;
            index += 1;
        }
    }
    return bytes;
}
/**
 * Host-mediated regions a plugin may target with a declarative `uiItem`.
 * Add a future surface by appending one literal here; the union and all
 * allowlist checks derive from this registry.
 */
exports.UI_SURFACES = [
    'status-bar',
    'menu',
    'sidebar',
    'activity-bar',
    'toolbar',
    'tabBar',
    'sessionRowBadge',
    'groupHeaderBadge',
    'settingsSection',
    'rightPanelTab',
    'contextMenuItem',
    'emptyState',
];
/**
 * Host-owned chrome that is permanently unavailable to every plugin render
 * tier. Keep these semantic targets separate from contribution ids: ids are
 * only provenance/uniqueness, never an authority to mount into a region.
 */
exports.PROTECTED_UI_SURFACES = [
    'plugin-management',
    'permission-consent',
    'uninstall-grant-revoke',
    'security-indicators',
];
/** Is `value` a host zone that plugins may never target or nest beneath? */
function isProtectedUiSurface(value) {
    return typeof value === 'string' && exports.PROTECTED_UI_SURFACES.includes(value);
}
/** Type guard for the positive allowlist of plugin-contributable host slots. */
function isPluginUiSurface(value) {
    return typeof value === 'string' && exports.UI_SURFACES.includes(value);
}
/** Host-internal target guard; unknown strings fail closed. */
function isHostUiSurface(value) {
    return isPluginUiSurface(value) || isProtectedUiSurface(value);
}
/** Backward-compatible name for the original public surface guard. */
exports.isUiSurface = isPluginUiSurface;
/**
 * Shared trusted-chrome admission policy for declarative items and the
 * high-trust `ui:render-unsafe` tier. The latter has no current mount API, but
 * any future unsafe renderer must use this exact registry-level check before it
 * selects a host slot.
 */
function validatePluginUiMount({ pluginId, tier, target, }) {
    if (isProtectedUiSurface(target)) {
        return {
            allowed: false,
            error: `[${pluginId}] ${tier} surface "${target}" is protected chrome and was dropped`,
        };
    }
    if (!isPluginUiSurface(target)) {
        return {
            allowed: false,
            error: `[${pluginId}] ${tier} surface "${String(target)}" is invalid or unavailable`,
        };
    }
    return { allowed: true };
}
exports.HOST_VIEW_SURFACES = ['movement', 'cadenza'];
/** Type guard for the two host-rendered view surfaces. */
function isHostViewSurface(value) {
    return typeof value === 'string' && exports.HOST_VIEW_SURFACES.includes(value);
}
/** Safe, linear wildcard matching: `*` matches any characters, everything else is literal. */
function matchesGroupingPattern(value, pattern) {
    const parts = pattern.split('*');
    let offset = 0;
    if (!pattern.startsWith('*')) {
        if (!value.startsWith(parts[0]))
            return false;
        offset = parts[0].length;
    }
    for (let index = pattern.startsWith('*') ? 0 : 1; index < parts.length; index += 1) {
        const part = parts[index];
        if (!part)
            continue;
        const found = value.indexOf(part, offset);
        if (found === -1)
            return false;
        offset = found + part.length;
    }
    return pattern.endsWith('*') || offset === value.length;
}
function groupingRuleMatches(session, rule) {
    const { toolType, cwdGlob, namePattern } = rule.match;
    return ((toolType === undefined || session.toolType === toolType) &&
        (cwdGlob === undefined || matchesGroupingPattern(session.cwd ?? '', cwdGlob)) &&
        (namePattern === undefined || matchesGroupingPattern(session.name ?? '', namePattern)));
}
/** Local-id shape for a contribution: kebab/dotted, starts with a letter. */
const LOCAL_ID_PATTERN = /^[a-z][a-z0-9]*([._-][a-z0-9]+)*$/;
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim() !== '';
}
function namespaced(pluginId, localId) {
    return `${pluginId}/${localId}`;
}
function asArray(value) {
    return Array.isArray(value) ? value : [];
}
/**
 * Validate and collect one plugin's Tier 0 contributions. Invalid individual
 * items are dropped with an error message rather than failing the whole plugin -
 * a typo in one theme should not hide a plugin's good prompts.
 */
function collectContributions(manifest) {
    const out = {
        themes: [],
        iconPacks: [],
        prompts: [],
        settings: [],
        commandMacros: [],
        cueTriggers: [],
        commands: [],
        panels: [],
        agents: [],
        tools: [],
        keybindings: [],
        uiItems: [],
        hostViews: [],
        groupings: [],
        errors: [],
    };
    const contributes = manifest.contributes;
    if (!contributes)
        return out;
    const pluginId = manifest.id;
    // commands and panels run plugin code; only tier >= 1 may declare them.
    const isCodeTier = manifest.tier >= 1;
    for (const raw of asArray(contributes.themes)) {
        const t = parseTheme(pluginId, raw, out.errors);
        if (t)
            out.themes.push(t);
    }
    for (const raw of asArray(contributes.iconPacks)) {
        const pack = parseIconPack(pluginId, raw, out.errors);
        if (pack)
            out.iconPacks.push(pack);
    }
    for (const raw of asArray(contributes.prompts)) {
        const p = parsePrompt(pluginId, raw, out.errors);
        if (p)
            out.prompts.push(p);
    }
    for (const raw of asArray(contributes.settings)) {
        const s = parseSetting(pluginId, raw, out.errors);
        if (s)
            out.settings.push(s);
    }
    for (const raw of asArray(contributes.commandMacros)) {
        const m = parseCommandMacro(pluginId, raw, out.errors);
        if (m)
            out.commandMacros.push(m);
    }
    for (const raw of asArray(contributes.cueTriggers)) {
        const t = parseCueTrigger(pluginId, raw, out.errors);
        if (t)
            out.cueTriggers.push(t);
    }
    for (const raw of asArray(contributes.groupings)) {
        const grouping = parseGrouping(pluginId, manifest.name, raw, out.errors);
        if (grouping)
            out.groupings.push(grouping);
    }
    if (contributes.commands !== undefined) {
        if (!isCodeTier) {
            out.errors.push(`[${pluginId}] commands require tier >= 1 (they run plugin code)`);
        }
        else {
            for (const raw of asArray(contributes.commands)) {
                const cmd = parseCommand(pluginId, raw, out.errors);
                if (cmd)
                    out.commands.push(cmd);
            }
        }
    }
    if (contributes.panels !== undefined) {
        if (!isCodeTier) {
            out.errors.push(`[${pluginId}] panels require tier >= 1 (they run plugin UI)`);
        }
        else {
            for (const raw of asArray(contributes.panels)) {
                const panel = parsePanel(pluginId, raw, out.errors);
                if (panel)
                    out.panels.push(panel);
            }
        }
    }
    if (contributes.agents !== undefined) {
        if (!isCodeTier) {
            out.errors.push(`[${pluginId}] agents require tier >= 1 (they launch a CLI)`);
        }
        else {
            for (const raw of asArray(contributes.agents)) {
                const agent = parseAgent(pluginId, raw, out.errors);
                if (agent)
                    out.agents.push(agent);
            }
        }
    }
    if (contributes.tools !== undefined) {
        if (!isCodeTier) {
            out.errors.push(`[${pluginId}] tools require tier >= 1 (they run plugin code)`);
        }
        else {
            for (const raw of asArray(contributes.tools)) {
                const tool = parseTool(pluginId, raw, out.errors);
                if (tool)
                    out.tools.push(tool);
            }
        }
    }
    if (contributes.keybindings !== undefined) {
        if (!isCodeTier) {
            out.errors.push(`[${pluginId}] keybindings require tier >= 1 (they invoke plugin commands)`);
        }
        else {
            for (const raw of asArray(contributes.keybindings)) {
                const kb = parseKeybinding(pluginId, raw, out.errors);
                if (kb)
                    out.keybindings.push(kb);
            }
        }
    }
    if (contributes.uiItems !== undefined) {
        if (!isCodeTier) {
            out.errors.push(`[${pluginId}] uiItems require tier >= 1 (they invoke plugin commands)`);
        }
        else {
            for (const raw of asArray(contributes.uiItems)) {
                const item = parseUiItem(pluginId, raw, out.errors);
                if (item)
                    out.uiItems.push(item);
            }
        }
    }
    if (contributes.hostViews !== undefined) {
        for (const raw of asArray(contributes.hostViews)) {
            const hostView = parseHostView(pluginId, raw, out.errors);
            if (hostView)
                out.hostViews.push(hostView);
        }
    }
    return out;
}
/**
 * Aggregate contributions across active plugins. On a namespaced-id collision
 * (should be impossible since ids are plugin-scoped, but defended anyway) the
 * first wins and the duplicate is recorded as an error. Pass `hasCapabilityFor`
 * (the verified per-plugin grants) to gate capability-scoped contributions
 * (`ui:contribute` items, `ui:panel` panels) DURING aggregation - the secure
 * default for the production path, so a render host can't forget to filter.
 */
function aggregateContributions(manifests, hasCapabilityFor) {
    var _a, _b;
    const agg = {
        themes: [],
        iconPacks: [],
        prompts: [],
        settings: [],
        commandMacros: [],
        cueTriggers: [],
        commands: [],
        panels: [],
        agents: [],
        tools: [],
        keybindings: [],
        uiItems: [],
        hostViews: [],
        groupings: [],
        errorsByPlugin: {},
    };
    const seen = new Set();
    const pushUnique = (bucket, list, item) => {
        var _a, _b;
        // Uniqueness is per contribution TYPE: one plugin may legitimately reuse a
        // localId across types (a keybinding bound to its own command, or a tool
        // sharing a command's name), so key the dedup by bucket, not id alone.
        const key = `${bucket}:${item.id}`;
        if (seen.has(key)) {
            ((_a = agg.errorsByPlugin)[_b = item.pluginId] ?? (_a[_b] = [])).push(`duplicate ${bucket} contribution id "${item.id}"`);
            return;
        }
        seen.add(key);
        list.push(item);
    };
    for (const manifest of manifests) {
        const collected = collectContributions(manifest);
        const c = hasCapabilityFor
            ? gateContributions(collected, (cap) => hasCapabilityFor(manifest.id, cap))
            : collected;
        if (c.errors.length > 0) {
            ((_a = agg.errorsByPlugin)[_b = manifest.id] ?? (_a[_b] = [])).push(...c.errors);
        }
        c.themes.forEach((t) => pushUnique('themes', agg.themes, t));
        c.iconPacks.forEach((pack) => pushUnique('iconPacks', agg.iconPacks, pack));
        c.prompts.forEach((p) => pushUnique('prompts', agg.prompts, p));
        c.settings.forEach((s) => pushUnique('settings', agg.settings, s));
        c.commandMacros.forEach((m) => pushUnique('commandMacros', agg.commandMacros, m));
        c.cueTriggers.forEach((t) => pushUnique('cueTriggers', agg.cueTriggers, t));
        c.commands.forEach((cmd) => pushUnique('commands', agg.commands, cmd));
        c.panels.forEach((panel) => pushUnique('panels', agg.panels, panel));
        c.agents.forEach((agent) => pushUnique('agents', agg.agents, agent));
        c.tools.forEach((t) => pushUnique('tools', agg.tools, t));
        c.keybindings.forEach((k) => pushUnique('keybindings', agg.keybindings, k));
        c.uiItems.forEach((item) => {
            var _a, _b;
            // Defense in depth: collection already validates the raw surface, but
            // aggregation is the last shared registry boundary before IPC exposes
            // these records to every renderer. Never trust a forged intermediate
            // object or a future collection path to have done that validation.
            const mount = validatePluginUiMount({
                pluginId: item.pluginId,
                tier: 'ui:contribute',
                target: item.surface,
            });
            if (!mount.allowed) {
                ((_a = agg.errorsByPlugin)[_b = item.pluginId] ?? (_a[_b] = [])).push(mount.error);
                return;
            }
            pushUnique('uiItems', agg.uiItems, item);
        });
        c.hostViews.forEach((view) => pushUnique('hostViews', agg.hostViews, view));
        c.groupings.forEach((grouping) => pushUnique('groupings', agg.groupings, grouping));
    }
    return agg;
}
function parseLocalId(pluginId, raw, errors) {
    const localId = raw.id;
    if (!isNonEmptyString(localId)) {
        errors.push(`[${pluginId}] contribution is missing a string id`);
        return null;
    }
    if (!LOCAL_ID_PATTERN.test(localId)) {
        errors.push(`[${pluginId}] contribution id "${localId}" is not a valid id`);
        return null;
    }
    return localId;
}
function parseTheme(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a theme contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.name)) {
        errors.push(`[${pluginId}] theme "${localId}" is missing a name`);
        return null;
    }
    if (raw.mode !== 'light' && raw.mode !== 'dark') {
        errors.push(`[${pluginId}] theme "${localId}" mode must be "light" or "dark"`);
        return null;
    }
    if (!isPlainObject(raw.colors)) {
        errors.push(`[${pluginId}] theme "${localId}" is missing a colors object`);
        return null;
    }
    const colors = {};
    for (const [k, v] of Object.entries(raw.colors)) {
        if (typeof v === 'string')
            colors[k] = v;
    }
    if (Object.keys(colors).length === 0) {
        errors.push(`[${pluginId}] theme "${localId}" has no string colors`);
        return null;
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        name: raw.name.trim(),
        mode: raw.mode,
        colors,
    };
}
const MAX_SVG_PATH_LENGTH = 4096;
const SVG_PATH_DATA_PATTERN = /^[MmLlHhVvCcSsQqTtAaZz0-9 ,.+\-eE]+$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const SVG_NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
function parseSvgViewBox(pluginId, packLocalId, iconLocalId, value, errors) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string') {
        errors.push(`[${pluginId}] icon pack "${packLocalId}" icon "${iconLocalId}" viewBox must be four numbers`);
        return null;
    }
    const parts = value.trim().split(/[ ,]+/);
    if (parts.length !== 4 ||
        parts.some((part) => !SVG_NUMBER_PATTERN.test(part) || !Number.isFinite(Number(part)))) {
        errors.push(`[${pluginId}] icon pack "${packLocalId}" icon "${iconLocalId}" viewBox must be four numbers`);
        return null;
    }
    return value.trim();
}
function parseIconPackIcon(pluginId, packId, packLocalId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] an icon pack icon is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.label)) {
        errors.push(`[${pluginId}] icon pack "${packLocalId}" icon "${localId}" is missing a label`);
        return null;
    }
    if (!isNonEmptyString(raw.path) ||
        raw.path.length > MAX_SVG_PATH_LENGTH ||
        !SVG_PATH_DATA_PATTERN.test(raw.path)) {
        errors.push(`[${pluginId}] icon pack "${packLocalId}" icon "${localId}" path must be safe SVG path data`);
        return null;
    }
    const viewBox = parseSvgViewBox(pluginId, packLocalId, localId, raw.viewBox, errors);
    if (viewBox === null)
        return null;
    return {
        id: namespaced(packId, localId),
        localId,
        label: raw.label.trim(),
        path: raw.path,
        ...(viewBox !== undefined ? { viewBox } : {}),
    };
}
function parseIconPackColor(pluginId, packId, packLocalId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] an icon pack color is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.label)) {
        errors.push(`[${pluginId}] icon pack "${packLocalId}" color "${localId}" is missing a label`);
        return null;
    }
    if (!isNonEmptyString(raw.value) || !HEX_COLOR_PATTERN.test(raw.value)) {
        errors.push(`[${pluginId}] icon pack "${packLocalId}" color "${localId}" value must be #rrggbb`);
        return null;
    }
    return {
        id: namespaced(packId, localId),
        localId,
        label: raw.label.trim(),
        value: raw.value,
    };
}
function parseIconPack(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] an icon pack contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.label)) {
        errors.push(`[${pluginId}] icon pack "${localId}" is missing a label`);
        return null;
    }
    const id = namespaced(pluginId, localId);
    const icons = [];
    const colors = [];
    const iconIds = new Set();
    const colorIds = new Set();
    if (raw.icons !== undefined && !Array.isArray(raw.icons)) {
        errors.push(`[${pluginId}] icon pack "${localId}" icons must be an array`);
    }
    else {
        for (const item of asArray(raw.icons)) {
            const icon = parseIconPackIcon(pluginId, id, localId, item, errors);
            if (!icon)
                continue;
            if (iconIds.has(icon.id)) {
                errors.push(`[${pluginId}] icon pack "${localId}" has duplicate icon id "${icon.localId}"`);
                continue;
            }
            iconIds.add(icon.id);
            icons.push(icon);
        }
    }
    if (raw.colors !== undefined && !Array.isArray(raw.colors)) {
        errors.push(`[${pluginId}] icon pack "${localId}" colors must be an array`);
    }
    else {
        for (const item of asArray(raw.colors)) {
            const color = parseIconPackColor(pluginId, id, localId, item, errors);
            if (!color)
                continue;
            if (colorIds.has(color.id)) {
                errors.push(`[${pluginId}] icon pack "${localId}" has duplicate color id "${color.localId}"`);
                continue;
            }
            colorIds.add(color.id);
            colors.push(color);
        }
    }
    if (icons.length === 0 && colors.length === 0) {
        errors.push(`[${pluginId}] icon pack "${localId}" has no valid icons or colors`);
        return null;
    }
    return { id, localId, pluginId, label: raw.label.trim(), icons, colors };
}
function parsePrompt(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a prompt contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.title)) {
        errors.push(`[${pluginId}] prompt "${localId}" is missing a title`);
        return null;
    }
    if (!isNonEmptyString(raw.content)) {
        errors.push(`[${pluginId}] prompt "${localId}" is missing content`);
        return null;
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        title: raw.title.trim(),
        content: raw.content,
        ...(isNonEmptyString(raw.description) ? { description: raw.description.trim() } : {}),
    };
}
function parseSetting(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a setting contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.key)) {
        errors.push(`[${pluginId}] setting "${localId}" is missing a key`);
        return null;
    }
    const settingKey = raw.key.trim();
    // The declarative path must mirror the runtime settings.set guards: a contributed
    // key is namespaced by the consumer, so reject anything that could escape that
    // namespace or hit a sensitive target - prototype-polluting segments, the feature
    // gate, secret-looking names, or path-style separators/traversal.
    if (/(^|\.)(__proto__|prototype|constructor)(\.|$)/.test(settingKey)) {
        errors.push(`[${pluginId}] setting "${localId}" key uses a reserved prototype segment`);
        return null;
    }
    if (/encorefeatures/i.test(settingKey)) {
        errors.push(`[${pluginId}] setting "${localId}" key may not target the feature gate`);
        return null;
    }
    if (/key|token|secret|password|credential|apikey|auth|bearer|oauth|jwt|private|cert|signing/i.test(settingKey)) {
        errors.push(`[${pluginId}] setting "${localId}" key looks secret-bearing and is not allowed`);
        return null;
    }
    if (/[\\/]|\.\./.test(settingKey)) {
        errors.push(`[${pluginId}] setting "${localId}" key may not contain path separators`);
        return null;
    }
    if (raw.type !== 'boolean' && raw.type !== 'string' && raw.type !== 'number') {
        errors.push(`[${pluginId}] setting "${localId}" type must be boolean, string, or number`);
        return null;
    }
    const def = raw.default;
    const defOk = (raw.type === 'boolean' && typeof def === 'boolean') ||
        (raw.type === 'string' && typeof def === 'string') ||
        (raw.type === 'number' && typeof def === 'number');
    if (!defOk) {
        errors.push(`[${pluginId}] setting "${localId}" default does not match its type`);
        return null;
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        key: raw.key.trim(),
        type: raw.type,
        default: def,
        ...(isNonEmptyString(raw.description) ? { description: raw.description.trim() } : {}),
    };
}
function parseCommandMacro(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a commandMacro contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.title)) {
        errors.push(`[${pluginId}] commandMacro "${localId}" is missing a title`);
        return null;
    }
    if (!isNonEmptyString(raw.prompt)) {
        errors.push(`[${pluginId}] commandMacro "${localId}" is missing a prompt`);
        return null;
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        title: raw.title.trim(),
        prompt: raw.prompt,
        ...(isNonEmptyString(raw.description) ? { description: raw.description.trim() } : {}),
    };
}
/** HH:MM 24-hour clock time. */
const DAILY_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
function parseCueTrigger(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a cueTrigger contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.title)) {
        errors.push(`[${pluginId}] cueTrigger "${localId}" is missing a title`);
        return null;
    }
    const sched = isPlainObject(raw.schedule) ? raw.schedule : undefined;
    if (!sched) {
        errors.push(`[${pluginId}] cueTrigger "${localId}" is missing a schedule`);
        return null;
    }
    let schedule;
    if (sched.kind === 'interval') {
        const every = sched.everyMinutes;
        if (typeof every !== 'number' || !Number.isFinite(every) || every < 1) {
            errors.push(`[${pluginId}] cueTrigger "${localId}" everyMinutes must be a number >= 1`);
            return null;
        }
        schedule = { kind: 'interval', everyMinutes: Math.floor(every) };
    }
    else if (sched.kind === 'dailyTimes') {
        const times = Array.isArray(sched.times)
            ? sched.times.filter((t) => typeof t === 'string' && DAILY_TIME_PATTERN.test(t))
            : [];
        if (times.length === 0) {
            errors.push(`[${pluginId}] cueTrigger "${localId}" needs at least one HH:MM time`);
            return null;
        }
        schedule = { kind: 'dailyTimes', times };
    }
    else {
        errors.push(`[${pluginId}] cueTrigger "${localId}" schedule.kind must be interval or dailyTimes`);
        return null;
    }
    const action = raw.action === 'dispatch' ? 'dispatch' : raw.action === 'notify' ? 'notify' : null;
    if (!action) {
        errors.push(`[${pluginId}] cueTrigger "${localId}" action must be notify or dispatch`);
        return null;
    }
    if (!isNonEmptyString(raw.payload)) {
        errors.push(`[${pluginId}] cueTrigger "${localId}" is missing a payload`);
        return null;
    }
    if (action === 'dispatch' && !isNonEmptyString(raw.agentId)) {
        errors.push(`[${pluginId}] cueTrigger "${localId}" dispatch action requires an agentId`);
        return null;
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        title: raw.title.trim(),
        schedule,
        action,
        payload: raw.payload,
        ...(action === 'dispatch' && isNonEmptyString(raw.agentId)
            ? { agentId: raw.agentId.trim() }
            : {}),
    };
}
function parseCommand(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a command contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.title)) {
        errors.push(`[${pluginId}] command "${localId}" is missing a title`);
        return null;
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        title: raw.title.trim(),
        ...(isNonEmptyString(raw.description) ? { description: raw.description.trim() } : {}),
    };
}
function parseTool(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a tool contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.name)) {
        errors.push(`[${pluginId}] tool "${localId}" is missing a name`);
        return null;
    }
    if (!isNonEmptyString(raw.description)) {
        errors.push(`[${pluginId}] tool "${localId}" is missing a description`);
        return null;
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        name: raw.name.trim(),
        description: raw.description.trim(),
        ...(isPlainObject(raw.inputSchema) ? { inputSchema: raw.inputSchema } : {}),
    };
}
function parseKeybinding(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a keybinding contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.key)) {
        errors.push(`[${pluginId}] keybinding "${localId}" is missing a key chord`);
        return null;
    }
    if (!isNonEmptyString(raw.command) || !LOCAL_ID_PATTERN.test(raw.command.trim())) {
        errors.push(`[${pluginId}] keybinding "${localId}" command must be a plugin-local command id`);
        return null;
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        key: raw.key.trim(),
        command: raw.command.trim(),
        ...(isNonEmptyString(raw.description) ? { description: raw.description.trim() } : {}),
    };
}
function parseUiItem(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a uiItem contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    const mount = validatePluginUiMount({
        pluginId,
        tier: 'ui:contribute',
        target: raw.surface,
    });
    if (!mount.allowed) {
        errors.push(mount.error);
        return null;
    }
    if (!isNonEmptyString(raw.label)) {
        errors.push(`[${pluginId}] uiItem "${localId}" is missing a label`);
        return null;
    }
    if (!isNonEmptyString(raw.command) || !LOCAL_ID_PATTERN.test(raw.command.trim())) {
        errors.push(`[${pluginId}] uiItem "${localId}" command must be a plugin-local command id`);
        return null;
    }
    const priority = typeof raw.priority === 'number' && Number.isFinite(raw.priority) ? raw.priority : undefined;
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        surface: raw.surface,
        label: raw.label.trim(),
        command: raw.command.trim(),
        ...(isNonEmptyString(raw.icon) ? { icon: raw.icon.trim() } : {}),
        ...(isNonEmptyString(raw.tooltip) ? { tooltip: raw.tooltip.trim() } : {}),
        ...(isNonEmptyString(raw.group) ? { group: raw.group.trim() } : {}),
        ...(priority !== undefined ? { priority } : {}),
    };
}
function isHostViewBlocks(value) {
    return Array.isArray(value);
}
function parseHostView(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a hostView contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isHostViewSurface(raw.surface)) {
        errors.push(`[${pluginId}] hostView "${localId}" has an invalid or missing surface`);
        return null;
    }
    if (!isNonEmptyString(raw.title)) {
        errors.push(`[${pluginId}] hostView "${localId}" is missing a title`);
        return null;
    }
    if (raw.blocks !== undefined) {
        if (!isHostViewBlocks(raw.blocks)) {
            errors.push(`[${pluginId}] hostView "${localId}" blocks must be BlockView data`);
            return null;
        }
        const blockBytes = serializedJsonByteLength(raw.blocks);
        if (blockBytes === null) {
            errors.push(`[${pluginId}] hostView "${localId}" blocks must be JSON-serializable`);
            return null;
        }
        if (blockBytes > exports.MAX_HOST_VIEW_BLOCKS_BYTES) {
            errors.push(`[${pluginId}] hostView "${localId}" blocks exceed the ${exports.MAX_HOST_VIEW_BLOCKS_BYTES}-byte size limit`);
            return null;
        }
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        surface: raw.surface,
        title: raw.title.trim(),
        ...(isNonEmptyString(raw.description) ? { description: raw.description.trim() } : {}),
        ...(raw.blocks !== undefined ? { blocks: raw.blocks } : {}),
    };
}
const MAX_GROUPING_PATTERN_LENGTH = 256;
const MAX_GROUPING_LABEL_LENGTH = 120;
function isSafeGroupingPattern(value) {
    return (typeof value === 'string' &&
        value.length > 0 &&
        value.length <= MAX_GROUPING_PATTERN_LENGTH &&
        !/[\0\r\n]/.test(value));
}
function parseGrouping(pluginId, pluginName, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a grouping contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.label) || raw.label.trim().length > MAX_GROUPING_LABEL_LENGTH) {
        errors.push(`[${pluginId}] grouping "${localId}" has an invalid label`);
        return null;
    }
    let rules;
    if (raw.rules !== undefined) {
        if (!Array.isArray(raw.rules)) {
            errors.push(`[${pluginId}] grouping "${localId}" rules must be an array`);
            return null;
        }
        rules = [];
        for (const rawRule of raw.rules) {
            if (!isPlainObject(rawRule) ||
                !isPlainObject(rawRule.match) ||
                !isNonEmptyString(rawRule.group)) {
                errors.push(`[${pluginId}] grouping "${localId}" has an invalid rule`);
                return null;
            }
            const { toolType, cwdGlob, namePattern } = rawRule.match;
            if ((toolType !== undefined && !isNonEmptyString(toolType)) ||
                (cwdGlob !== undefined && !isSafeGroupingPattern(cwdGlob)) ||
                (namePattern !== undefined && !isSafeGroupingPattern(namePattern)) ||
                (rawRule.parentGroup !== undefined && !isNonEmptyString(rawRule.parentGroup)) ||
                rawRule.group.trim().length > MAX_GROUPING_LABEL_LENGTH) {
                errors.push(`[${pluginId}] grouping "${localId}" has an invalid rule pattern or label`);
                return null;
            }
            rules.push({
                match: {
                    ...(toolType !== undefined ? { toolType: toolType.trim() } : {}),
                    ...(cwdGlob !== undefined ? { cwdGlob } : {}),
                    ...(namePattern !== undefined ? { namePattern } : {}),
                },
                group: rawRule.group.trim(),
                ...(rawRule.parentGroup !== undefined ? { parentGroup: rawRule.parentGroup.trim() } : {}),
            });
        }
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        pluginName,
        label: raw.label.trim(),
        ...(isNonEmptyString(raw.description) ? { description: raw.description.trim() } : {}),
        ...(rules !== undefined ? { rules } : {}),
    };
}
/**
 * Drop capability-gated contributions a plugin does NOT hold the grant for. The
 * render host calls this with the plugin's VERIFIED grants so customization is
 * gated per-capability, not merely by the plugin being enabled: UI items need
 * `ui:contribute` and panels need `ui:panel`. `hostViews` are data-only
 * contributions, so static views are deliberately available to tier-0 plugins;
 * `ui:hostView` gates only their tier-1 runtime update/remove methods.
 */
function gateContributions(plugin, hasCapability) {
    return {
        ...plugin,
        uiItems: hasCapability('ui:contribute') ? plugin.uiItems : [],
        panels: hasCapability('ui:panel') ? plugin.panels : [],
    };
}
/** A panel entry must be a relative path inside the plugin (no traversal). */
function isSafeRelativeEntry(entry) {
    if (entry.startsWith('~') || entry.startsWith('/') || entry.startsWith('\\'))
        return false;
    if (/^[a-zA-Z]:[\\/]/.test(entry))
        return false;
    return !entry.split(/[\\/]+/).includes('..');
}
const PANEL_PLACEMENTS = ['modal', 'left', 'right', 'main', 'settings'];
/** Parse an optional panel placement, defaulting to `modal`; an invalid value is
 * an error but never drops the panel (it docks in the safe default slot). */
function parsePanelPlacement(pluginId, localId, raw, errors) {
    if (raw === undefined)
        return 'modal';
    if (typeof raw === 'string' && PANEL_PLACEMENTS.includes(raw)) {
        return raw;
    }
    errors.push(`[${pluginId}] panel "${localId}" has an invalid placement; defaulting to modal`);
    return 'modal';
}
const PANEL_SIZES = ['default', 'full'];
/** Parse an optional panel size, defaulting to `default`; an invalid value is an
 * error but never drops the panel (it renders at the safe default size). Absent
 * is NOT an error, so every manifest written before this field behaves exactly
 * as it did - which matters because bundled plugins are signature-pinned. */
function parsePanelSize(pluginId, localId, raw, errors) {
    if (raw === undefined)
        return 'default';
    if (typeof raw === 'string' && PANEL_SIZES.includes(raw)) {
        return raw;
    }
    errors.push(`[${pluginId}] panel "${localId}" has an invalid size; defaulting to default`);
    return 'default';
}
function parsePanel(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] a panel contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.title)) {
        errors.push(`[${pluginId}] panel "${localId}" is missing a title`);
        return null;
    }
    if (!isNonEmptyString(raw.entry) || !isSafeRelativeEntry(raw.entry.trim())) {
        errors.push(`[${pluginId}] panel "${localId}" entry must be a relative path inside the plugin`);
        return null;
    }
    const placement = parsePanelPlacement(pluginId, localId, raw.placement, errors);
    const size = parsePanelSize(pluginId, localId, raw.size, errors);
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        title: raw.title.trim(),
        entry: raw.entry.trim(),
        placement,
        size,
    };
}
/** A binary name must be a bare command - no path separators, no traversal,
 * no shell metacharacters. The host resolves it on PATH; absolute paths and
 * relative climbs are rejected so a plugin cannot point at an arbitrary file. */
function isSafeBinaryName(name) {
    if (name.includes('/') || name.includes('\\'))
        return false;
    if (name.includes('..') || name.startsWith('~'))
        return false;
    return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name);
}
function parseAgent(pluginId, raw, errors) {
    if (!isPlainObject(raw)) {
        errors.push(`[${pluginId}] an agent contribution is not an object`);
        return null;
    }
    const localId = parseLocalId(pluginId, raw, errors);
    if (!localId)
        return null;
    if (!isNonEmptyString(raw.displayName)) {
        errors.push(`[${pluginId}] agent "${localId}" is missing a displayName`);
        return null;
    }
    if (!isNonEmptyString(raw.binaryName) || !isSafeBinaryName(raw.binaryName.trim())) {
        errors.push(`[${pluginId}] agent "${localId}" binaryName must be a bare command name`);
        return null;
    }
    // baseArgs: keep only string entries; a non-array or stray non-strings are dropped silently.
    const baseArgs = Array.isArray(raw.baseArgs)
        ? raw.baseArgs.filter((a) => typeof a === 'string')
        : [];
    // capabilities: keep only boolean-valued keys; unknown shapes collapse to {}.
    const capabilities = {};
    if (isPlainObject(raw.capabilities)) {
        for (const [k, v] of Object.entries(raw.capabilities)) {
            if (typeof v === 'boolean')
                capabilities[k] = v;
        }
    }
    return {
        id: namespaced(pluginId, localId),
        localId,
        pluginId,
        displayName: raw.displayName.trim(),
        binaryName: raw.binaryName.trim(),
        baseArgs,
        capabilities,
    };
}
