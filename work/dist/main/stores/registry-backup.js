"use strict";
/**
 * Registry backup: keep a copy of a stored list before an empty one replaces it.
 *
 * Two on-disk registries are the ONLY copy of what they hold. The group
 * registry (`maestro-groups.json`) carries every group's name, emoji and
 * collapsed state; agents reference groups by id alone. The session registry
 * (`maestro-sessions.json`) carries every agent, its tabs and its transcript
 * references. Empty either one and there is nothing on disk to rebuild it from.
 *
 * Both live under the configurable sync path, which may be a cloud folder that
 * has not finished mounting when the app starts. A read there answers "nothing
 * stored" rather than failing, so an empty write is not always the user's
 * intent - and emptying the registry is exactly what that failure produces.
 *
 * Deleting the last entry is still a legitimate action, so this does not block
 * the write. It keeps the outgoing registry first, which is what turns a
 * permanent loss into a recoverable one.
 */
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
exports.backupRegistryBeforeWipe = backupRegistryBeforeWipe;
const path = __importStar(require("path"));
const logger_1 = require("../utils/logger");
const atomic_json_store_1 = require("../utils/atomic-json-store");
/**
 * Snapshot `existing` beside the store when `incoming` is empty and `existing`
 * is not. No-ops when the incoming registry still has entries or when there
 * was nothing stored to lose. A backup failure is logged and swallowed - a
 * snapshot that cannot be written must not stop the user's actual change from
 * being saved.
 */
async function backupRegistryBeforeWipe(options) {
    const { existing, incoming, storePath, backupFilename, label } = options;
    if (incoming && incoming.length > 0) {
        return;
    }
    if (!existing || existing.length === 0) {
        return;
    }
    const backupPath = path.join(path.dirname(storePath), backupFilename);
    try {
        await (0, atomic_json_store_1.atomicWriteJson)(backupPath, {
            savedAt: new Date().toISOString(),
            reason: 'registry-emptied',
            entries: existing,
        });
        logger_1.logger.warn(`${label} registry emptied (${existing.length} removed). Previous registry backed up to ${backupPath}`, label);
    }
    catch (err) {
        logger_1.logger.warn(`Failed to back up ${label.toLowerCase()} before an empty write: ${err.message}`, label);
    }
}
