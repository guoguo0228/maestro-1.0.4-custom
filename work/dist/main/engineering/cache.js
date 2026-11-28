'use strict';

/** Small TTL cache + single-flight helper (no dependencies). */

function createTtlCache({ ttlMs = 45000, now = Date.now } = {}) {
  const entries = new Map();

  function get(key) {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (now() - entry.at >= entry.ttl) {
      entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  function set(key, value, ttl = ttlMs) {
    entries.set(key, { value, at: now(), ttl });
    return value;
  }

  function has(key) {
    return get(key) !== undefined;
  }

  function invalidate(key) {
    if (key === undefined) entries.clear();
    else entries.delete(key);
  }

  return { get, set, has, invalidate, clear: invalidate, size: () => entries.size };
}

function createSingleFlight() {
  let current = null;

  function run(fn) {
    if (current) return current;
    current = Promise.resolve()
      .then(fn)
      .finally(() => {
        current = null;
      });
    return current;
  }

  return {
    run,
    isRunning: () => current !== null,
    wait: () => current || Promise.resolve(),
  };
}

module.exports = { createTtlCache, createSingleFlight };
