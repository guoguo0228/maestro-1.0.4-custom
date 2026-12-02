'use strict';

function normalizeCodexServiceTier(value) {
    switch (value) {
        case 'standard':
        case 'default': return 'default';
        case 'fast':
        case 'priority': return 'priority';
        case 'ultrafast': return 'ultrafast';
        default: return undefined;
    }
}

function serviceTierArgs(value) {
    const tier = normalizeCodexServiceTier(value);
    return tier ? ['-c', 'service_tier="' + tier + '"'] : [];
}

function parseTierValue(raw) {
    if (typeof raw !== 'string' || /[\r\n]/.test(raw)) return undefined;
    const value = raw.trim();
    const quoted = /^(["'])([^"']*)\1$/.exec(value);
    return normalizeCodexServiceTier(quoted ? quoted[2] : value);
}

function resolveCodexServiceTier(overrides, fallback) {
    const room = overrides.roomModelSettings;
    const settings = overrides.agentConfigValues;
    const selected = [room?.customServiceTier, overrides.sessionCustomServiceTier, settings?.serviceTier, fallback]
        .map(normalizeCodexServiceTier).find(Boolean);
    const model = room?.customModel || overrides.sessionCustomModel || settings?.model;
    const env = overrides.sessionCustomEnvVars ?? settings?.customEnvVars;
    let ultraSupported;
    function supported(tier) {
        if (tier !== 'ultrafast') return tier;
        if (ultraSupported === undefined) {
            ultraSupported = !overrides.isSshEnabled && !overrides.sshRemoteId &&
                require('./codex-model-catalog').supportsCodexUltrafast(model, {codexHome: env?.CODEX_HOME});
        }
        return ultraSupported ? tier : undefined;
    }
    return {
        value: supported(selected),
        filterCustomArgs(args) {
            const kept = [];
            for (let i = 0; i < args.length; i++) {
                const arg = args[i];
                const separate = arg === '-c' || arg === '--config';
                const assignment = separate ? args[i + 1] : /^(?:--config=|-c=?)([\s\S]+)$/.exec(arg)?.[1];
                const match = typeof assignment === 'string' && /^\s*(?:service_tier|"service_tier"|'service_tier')\s*=([\s\S]*)$/.exec(assignment);
                if (!match) {
                    kept.push(arg);
                    continue;
                }
                if (separate) i++;
                if (!selected) kept.push(...serviceTierArgs(supported(parseTierValue(match[1]))));
            }
            return kept;
        },
    };
}

module.exports = {normalizeCodexServiceTier, parseTierValue, resolveCodexServiceTier, serviceTierArgs};
