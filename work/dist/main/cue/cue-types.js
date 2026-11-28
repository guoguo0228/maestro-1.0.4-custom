"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.LEGACY_CUE_YAML_FILENAME = exports.CUE_YAML_FILENAME = exports.DEFAULT_CUE_SETTINGS = exports.CUE_SCHEDULE_DAYS = exports.CUE_GITHUB_STATES = exports.CUE_EVENT_TYPES = void 0;
exports.createCueEvent = createCueEvent;
const crypto = __importStar(require("crypto"));
var cue_1 = require("../../shared/cue");
Object.defineProperty(exports, "CUE_EVENT_TYPES", { enumerable: true, get: function () { return cue_1.CUE_EVENT_TYPES; } });
Object.defineProperty(exports, "CUE_GITHUB_STATES", { enumerable: true, get: function () { return cue_1.CUE_GITHUB_STATES; } });
Object.defineProperty(exports, "CUE_SCHEDULE_DAYS", { enumerable: true, get: function () { return cue_1.CUE_SCHEDULE_DAYS; } });
Object.defineProperty(exports, "DEFAULT_CUE_SETTINGS", { enumerable: true, get: function () { return cue_1.DEFAULT_CUE_SETTINGS; } });
/** Create a CueEvent with auto-generated id and timestamp */
function createCueEvent(type, triggerName, payload = {}) {
    return {
        id: crypto.randomUUID(),
        type,
        timestamp: new Date().toISOString(),
        triggerName,
        payload,
    };
}
/** Default filename for Cue configuration */
exports.CUE_YAML_FILENAME = 'maestro-cue.yaml';
/**
 * @deprecated Import CUE_CONFIG_PATH from shared/maestro-paths instead.
 * Kept for backwards compat references that check legacy location.
 */
exports.LEGACY_CUE_YAML_FILENAME = exports.CUE_YAML_FILENAME;
