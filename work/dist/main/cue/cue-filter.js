"use strict";
/**
 * Filter matching engine for Maestro Cue event payload filtering.
 *
 * Evaluates filter expressions against event payloads. Supports exact match,
 * negation, numeric comparison, glob patterns, and boolean matching.
 * All filter conditions are AND'd - every condition must pass.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.matchesFilter = matchesFilter;
exports.describeFilter = describeFilter;
const picomatch_1 = __importDefault(require("picomatch"));
/**
 * Strict numeric coercion that rejects null, undefined, empty/whitespace
 * strings, and non-finite values (NaN, Infinity).
 * Returns the numeric value, or null if the operand is not a valid number.
 */
function toComparableNumber(value) {
    if (value === null || value === undefined)
        return null;
    if (typeof value === 'string' && value.trim() === '')
        return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}
/**
 * Resolve a dot-notation key to a value in a nested object.
 * e.g., "source.status" accesses payload.source.status
 */
function resolveKey(obj, key) {
    return key.split('.').reduce((acc, part) => {
        if (acc !== null && acc !== undefined && typeof acc === 'object') {
            return acc[part];
        }
        return undefined;
    }, obj);
}
/**
 * Returns true if the payload matches ALL filter conditions.
 * Each filter key is a payload field name (supports dot-notation for nested access).
 * Each filter value is an expression evaluated against the payload field.
 */
function matchesFilter(payload, filter) {
    for (const [key, filterValue] of Object.entries(filter)) {
        const payloadValue = resolveKey(payload, key);
        // Field must exist
        if (payloadValue === undefined)
            return false;
        if (typeof filterValue === 'boolean') {
            if (payloadValue !== filterValue)
                return false;
        }
        else if (typeof filterValue === 'number') {
            if (payloadValue !== filterValue)
                return false;
        }
        else {
            // String filter expression
            if (filterValue.startsWith('>=')) {
                const threshold = toComparableNumber(filterValue.slice(2));
                const numPayload = toComparableNumber(payloadValue);
                if (threshold === null || numPayload === null)
                    return false;
                if (numPayload < threshold)
                    return false;
            }
            else if (filterValue.startsWith('<=')) {
                const threshold = toComparableNumber(filterValue.slice(2));
                const numPayload = toComparableNumber(payloadValue);
                if (threshold === null || numPayload === null)
                    return false;
                if (numPayload > threshold)
                    return false;
            }
            else if (filterValue.startsWith('>')) {
                const threshold = toComparableNumber(filterValue.slice(1));
                const numPayload = toComparableNumber(payloadValue);
                if (threshold === null || numPayload === null)
                    return false;
                if (numPayload <= threshold)
                    return false;
            }
            else if (filterValue.startsWith('<')) {
                const threshold = toComparableNumber(filterValue.slice(1));
                const numPayload = toComparableNumber(payloadValue);
                if (threshold === null || numPayload === null)
                    return false;
                if (numPayload >= threshold)
                    return false;
            }
            else if (filterValue.startsWith('!')) {
                const remainder = filterValue.slice(1);
                if (String(payloadValue) === remainder)
                    return false;
            }
            else if (filterValue.includes('*')) {
                const isMatch = (0, picomatch_1.default)(filterValue);
                if (!isMatch(String(payloadValue)))
                    return false;
            }
            else {
                // Plain string - exact match
                if (String(payloadValue) !== filterValue)
                    return false;
            }
        }
    }
    return true;
}
/**
 * Returns a human-readable description of a filter for logging.
 * e.g., 'path matches *.ts AND status != archived'
 */
function describeFilter(filter) {
    const parts = [];
    for (const [key, value] of Object.entries(filter)) {
        if (typeof value === 'boolean') {
            parts.push(`${key} is ${value}`);
        }
        else if (typeof value === 'number') {
            parts.push(`${key} == ${value}`);
        }
        else if (value.startsWith('>=')) {
            parts.push(`${key} >= ${value.slice(2)}`);
        }
        else if (value.startsWith('<=')) {
            parts.push(`${key} <= ${value.slice(2)}`);
        }
        else if (value.startsWith('>')) {
            parts.push(`${key} > ${value.slice(1)}`);
        }
        else if (value.startsWith('<')) {
            parts.push(`${key} < ${value.slice(1)}`);
        }
        else if (value.startsWith('!')) {
            parts.push(`${key} != ${value.slice(1)}`);
        }
        else if (value.includes('*')) {
            parts.push(`${key} matches ${value}`);
        }
        else {
            parts.push(`${key} == "${value}"`);
        }
    }
    return parts.join(' AND ');
}
