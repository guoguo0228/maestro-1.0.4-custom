'use strict';

const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const MODEL_ID = /^[A-Za-z0-9][\w./:-]*$/;

function variantOf(id) {
    if (typeof id !== 'string' || !MODEL_ID.test(id)) return null;
    const cut = id.lastIndexOf('-');
    const effort = id.slice(cut + 1);
    return cut > 0 && EFFORTS.includes(effort) ? { base: id.slice(0, cut), effort } : null;
}

// A group key is for presentation. Only bareModelId and variantByEffort values are wire IDs.
function groupAntigravityModels(rows) {
    const groups = new Map();
    for (const row of rows || []) {
        const id = typeof row === 'string' ? row : row?.id;
        if (typeof id !== 'string' || !MODEL_ID.test(id)) continue;
        const variant = variantOf(id);
        const base = variant?.base ?? id;
        let group = groups.get(base);
        if (!group) {
            group = { baseModelId: base, efforts: [], defaultEffort: null, variantByEffort: {}, bareModelId: null };
            groups.set(base, group);
        }
        const name = typeof row?.displayName === 'string' ? row.displayName.trim() : '';
        if (variant) {
            group.variantByEffort[variant.effort] = id;
            if (!group.displayName && name) {
                const suffix = /\s*\(([^()]+)\)$/.exec(name);
                group.displayName = suffix?.[1].toLowerCase() === variant.effort
                    ? name.slice(0, suffix.index).trim() || base : name;
            }
        } else {
            group.bareModelId = id;
            if (name) group.displayName = name;
        }
    }
    for (const group of groups.values()) {
        group.efforts = EFFORTS.filter(level => Object.hasOwn(group.variantByEffort, level));
        group.defaultEffort = group.efforts.includes('medium') ? 'medium' : group.efforts[0] ?? null;
    }
    return [...groups.values()];
}

// Wire IDs observed in the supplied local capture. This compatibility table is never returned
// by discovery. A successful host catalog completely supersedes it, including missing siblings.
const referenceGroups = groupAntigravityModels([
    'gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high', 'gemini-4-neon-xhigh',
    'gemini-4-carbon-low', 'gemini-4-carbon-medium', 'gemini-4-carbon-high',
    'gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh',
    'claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high',
    'claude-sonnet-5-5-low', 'claude-sonnet-5-5-medium', 'claude-sonnet-5-5-high',
]);
const observed = new Map();
const pinned = Symbol("antigravity launch selection");
let snapshots;
function useSnapshots(adapter) { observed.clear(); snapshots = adapter; }

function catalogScope(remoteId, isRemote = false) {
    return remoteId || (isRemote ? false : null);
}

function rememberModels(scope, ids) {
    if (scope === false) return;
    observed.set(scope, groupAntigravityModels(ids));
    snapshots?.write(scope, ids);
}
function forgetModels(scope) { observed.delete(scope); snapshots?.remove(scope); }

function findGroup(model, scope = null) {
    let groups = observed.get(scope);
    if (!groups && scope !== false) {
        const ids = snapshots?.read(scope);
        if (ids) groups = groupAntigravityModels(ids);
    }
    groups ??= scope === null ? referenceGroups : [];
    const base = variantOf(model)?.base ?? model;
    return groups.find(group => group.baseModelId === base);
}

function resolveLaunchSelection(overrides = {}, modelId) {
    if (overrides[pinned]) return overrides[pinned];
    const room = overrides.roomModelSettings || {}, config = overrides.agentConfigValues || {};
    const session = {customModel: overrides.sessionCustomModel || modelId, customEffort: overrides.sessionCustomEffort};
    const layers = [room, session, {customModel: config.model, customEffort: config.effort}];
    const owner = layers.find(layer => layer.customModel);
    const effortOwner = layers.find(layer => layer.customEffort);
    if ((owner && typeof owner.customModel !== 'string') || (effortOwner && typeof effortOwner.customEffort !== 'string')) {
        throw new TypeError('Invalid Antigravity model or effort.');
    }
    const effort = effortOwner?.customEffort.trim() || undefined;
    const model = owner?.customModel.trim() || undefined;
    const group = model && findGroup(model, catalogScope(overrides.antigravityRemoteId, overrides.isSshEnabled));
    if (group && model === group.baseModelId && !group.bareModelId) {
        const level = effort && Object.hasOwn(group.variantByEffort, effort) ? effort : group.defaultEffort;
        return { model: group.variantByEffort[level], effort: undefined, encoded: true };
    }
    const encoded = Boolean(variantOf(model));
    if (encoded && effortOwner && layers.indexOf(effortOwner) < layers.indexOf(owner) && group && Object.hasOwn(group.variantByEffort, effort)) {
        return {model: group.variantByEffort[effort], effort: undefined, encoded: true};
    }
    // An old record may explicitly contain BOTH fields. Preserve that pair only if the
    // winning effort comes from the very same layer. Never pull an effort from a parent.
    return { model, effort: encoded ? (owner && owner === effortOwner ? effort : undefined) : effort, encoded };
}

function pinLaunchSelection(overrides = {}, modelId) {
    return overrides[pinned] ? overrides : {...overrides, [pinned]: resolveLaunchSelection(overrides, modelId)};
}

// Called after the regular security filter. Keep malformed value-less flags intact so that
// the existing managed-argv validator can reject them. Only consume recognized selectors.
function finalizeAntigravityArgs(args, selection) {
    const rest = [], manual = {};
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--') { rest.push(...args.slice(i)); break; }
        const match = /^--?(model|effort)(?:=(.*))?$/.exec(args[i]);
        if (!match) { rest.push(args[i]); continue; }
        const inline = match[2] !== undefined;
        const value = inline ? match[2] : args[i + 1];
        if (!value || value.startsWith('-') || /[\r\n\0]/.test(value)) { rest.push(args[i]); continue; }
        manual[match[1]] = value;
        if (!inline) i++;
    }
    const model = selection.model || manual.model;
    const effort = selection.encoded ? selection.effort
        : !selection.model && variantOf(manual.model) ? manual.effort
        : selection.effort || manual.effort;
    const flags = [];
    if (model) flags.push('--model', model);
    if (effort) flags.push('--effort', effort);
    return [...flags, ...rest];
}

// An explicit document effort can select a different observed variant. If no such sibling
// is known we retain the exact saved ID and expose a warning instead of inventing a slug.
function applyTurnEffort(model, effort, scope = null) {
    const variant = variantOf(model);
    const group = model && findGroup(model, scope);
    if (variant || (group && !group.bareModelId)) {
        const id = group && Object.hasOwn(group.variantByEffort, effort) ? group.variantByEffort[effort] : undefined;
        if (id || variant?.effort === effort) return { model: id || model, effort: undefined };
        return { model: variant ? model : group.variantByEffort[group.defaultEffort], effort: undefined,
            warning: 'Antigravity has no observed ' + effort + ' variant for ' + model + '; keeping the selected model.' };
    }
    return { model, effort };
}

module.exports = { groupAntigravityModels, variantOf, catalogScope, findGroup, rememberModels, forgetModels,
    useSnapshots, pinLaunchSelection, resolveLaunchSelection, finalizeAntigravityArgs, applyTurnEffort };
