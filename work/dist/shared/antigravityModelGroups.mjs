// Browser-only build of the pure grouping utility; the backend regression verifies both builds.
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

export { groupAntigravityModels };
