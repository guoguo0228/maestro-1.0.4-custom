'use strict';

/**
 * Public facade for the security policy modules. Consumers may require this
 * file or the individual module for a smaller dependency surface.
 */

const atomic = require('./atomic-write');
const audit = require('./audit-log');
const boundary = require('./path-boundary');
const classifier = require('./tool-classifier');
const approvals = require('./approval-ledger');
const session = require('./session-boundary');
const protection = require('./protection-level');

module.exports = {
  ...atomic,
  ...audit,
  ...boundary,
  ...classifier,
  ...approvals,
  ...session,
  ...protection,
  atomic,
  audit,
  boundary,
  classifier,
  approvals,
  session,
  protection,
  setProviderSandboxConsent: boundary.setProviderSandboxConsent,
};
