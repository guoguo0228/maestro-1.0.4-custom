'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeCodexServiceTier } = require('./codex-service-tier');

// Only the local model catalog is needed. A configured home belongs to a
// particular Codex account; do not fall through to another home on failure.
function readVisibleCodexModels(codexHome = process.env.CODEX_HOME) {
  try {
    const home = codexHome || path.join(os.homedir(), '.codex');
    const raw = fs.readFileSync(path.join(home, 'models_cache.json'), 'utf8');
    const catalog = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!Array.isArray(catalog?.models)) return null;
    return catalog.models.filter(model =>
      typeof model?.slug === 'string' && model.slug.length > 0 && model.visibility !== 'hide');
  } catch {
    return null;
  }
}

function modelServiceTiers(model) {
  // Prefer the catalog's structured list, including an explicitly empty
  // list. Old caches only advertised speed names in additional_speed_tiers.
  const entries = Array.isArray(model.service_tiers)
    ? model.service_tiers
    : (Array.isArray(model.additional_speed_tiers) ? model.additional_speed_tiers : []);
  const tiers = new Map();
  for (const entry of entries) {
    const id = normalizeCodexServiceTier(typeof entry === 'string' ? entry : entry?.id);
    if (!id || tiers.has(id)) continue;
    const name = typeof entry?.name === 'string' && entry.name.trim() ? entry.name : id;
    const description = typeof entry?.description === 'string' ? entry.description : '';
    tiers.set(id, { id, name, description });
  }
  return Array.from(tiers.values());
}

function getCodexModelCapabilities(agentId, { codexHome, sshRemoteId } = {}) {
  const visible = agentId === 'codex' && !sshRemoteId ? readVisibleCodexModels(codexHome) : null;
  if (!visible) return { models: {}, source: 'fallback' };
  return {
    models: Object.fromEntries(visible.map(model => [model.slug, { serviceTiers: modelServiceTiers(model) }])),
    source: 'cache',
  };
}

function supportsCodexUltrafast(model, { codexHome, sshRemoteId } = {}) {
  if (!model || sshRemoteId) return false;
  const entry = readVisibleCodexModels(codexHome)?.find(candidate => candidate.slug === model);
  return !!entry && modelServiceTiers(entry).some(tier => tier.id === 'ultrafast');
}

module.exports = { readVisibleCodexModels, getCodexModelCapabilities, supportsCodexUltrafast };
