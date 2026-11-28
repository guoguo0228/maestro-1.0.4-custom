"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EGRESS_CAPABILITIES = void 0;
exports.transcriptReadEgressConflict = transcriptReadEgressConflict;
/** Capabilities that can move data off the machine. */
exports.EGRESS_CAPABILITIES = [
    'net:fetch',
    'net:connect',
    'process:spawn',
];
/**
 * Denial reason when an UNTRUSTED plugin holds `transcripts:read` together with
 * an egress capability, else null. `trusted` means the plugin's signature
 * resolves to a key in the trusted set. Works on requests (consent time) or
 * grants (call time) - both carry `.capability`.
 */
function transcriptReadEgressConflict(held, opts) {
    if (opts.trusted)
        return null;
    const hasTranscripts = held.some((h) => h.capability === 'transcripts:read');
    if (!hasTranscripts)
        return null;
    const egress = held.find((h) => exports.EGRESS_CAPABILITIES.includes(h.capability));
    if (!egress)
        return null;
    return (`transcripts:read cannot be combined with ${egress.capability} for an untrusted plugin ` +
        `(conversation content could be exfiltrated). Sign the plugin with a trusted key to allow this combination.`);
}
