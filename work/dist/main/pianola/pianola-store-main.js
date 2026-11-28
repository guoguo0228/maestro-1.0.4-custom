"use strict";
/**
 * Pianola main-process storage.
 *
 * Thin wrapper over the shared `createPianolaFsStore` factory: the desktop store
 * reads/writes the Maestro user-data dir with tab-indented JSON. All read /
 * validate / atomic-write / compaction logic is shared with the CLI store so the
 * two can never drift; only the data dir and JSON formatting differ here.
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
exports.removeSupervisorTarget = exports.upsertSupervisorTarget = exports.writeSupervisorTargets = exports.readSupervisorTargets = exports.supervisorFilePath = exports.setProfile = exports.getProfile = exports.writeProfiles = exports.readProfiles = exports.writeSuggestions = exports.readSuggestions = exports.upsertPlan = exports.getPlan = exports.writePlans = exports.readPlans = exports.readDecisions = exports.appendDecision = exports.writeRules = exports.readRules = exports.readRulesResult = void 0;
const electron_1 = require("electron");
const path = __importStar(require("path"));
const fs_store_1 = require("../../shared/pianola/fs-store");
/** Resolve the Maestro data dir, matching the CLI's getConfigDir semantics. */
function pianolaDir() {
    if (process.env.MAESTRO_USER_DATA)
        return path.resolve(process.env.MAESTRO_USER_DATA);
    return electron_1.app.getPath('userData');
}
const store = (0, fs_store_1.createPianolaFsStore)({
    resolveDir: pianolaDir,
    indent: '\t',
    trailingNewline: false,
});
exports.readRulesResult = store.readRulesResult;
exports.readRules = store.readRules;
exports.writeRules = store.writeRules;
exports.appendDecision = store.appendDecision;
exports.readDecisions = store.readDecisions;
exports.readPlans = store.readPlans;
exports.writePlans = store.writePlans;
exports.getPlan = store.getPlan;
exports.upsertPlan = store.upsertPlan;
exports.readSuggestions = store.readSuggestions;
exports.writeSuggestions = store.writeSuggestions;
exports.readProfiles = store.readProfiles;
exports.writeProfiles = store.writeProfiles;
exports.getProfile = store.getProfile;
exports.setProfile = store.setProfile;
exports.supervisorFilePath = store.supervisorFilePath;
exports.readSupervisorTargets = store.readSupervisorTargets;
exports.writeSupervisorTargets = store.writeSupervisorTargets;
exports.upsertSupervisorTarget = store.upsertSupervisorTarget;
exports.removeSupervisorTarget = store.removeSupervisorTarget;
