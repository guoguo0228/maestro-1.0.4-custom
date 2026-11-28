"use strict";
/**
 * OpenCode installer - writes the `maestro-coworking` MCP entry into
 * `~/.config/opencode/opencode.json` (XDG-style location). OpenCode's stdio
 * MCP shape uses `type: "local"` and a single combined `command` array.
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
exports.opencodeInstaller = void 0;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const commentJson = require('comment-json');
const atomic_json_store_1 = require("../../utils/atomic-json-store");
const coworking_types_1 = require("../coworking-types");
function configDir() {
    const xdg = process.env.XDG_CONFIG_HOME;
    if (xdg && xdg.trim().length > 0)
        return path.join(xdg, 'opencode');
    return path.join(os.homedir(), '.config', 'opencode');
}
function configPath() {
    return path.join(configDir(), 'opencode.json');
}
async function readConfig() {
    try {
        const raw = await fs.promises.readFile(configPath(), 'utf8');
        return commentJson.parse(raw);
    }
    catch (err) {
        if (err?.code === 'ENOENT') {
            return commentJson.parse('{}');
        }
        throw err;
    }
}
async function writeConfig(config) {
    await fs.promises.mkdir(configDir(), { recursive: true });
    const out = commentJson.stringify(config, null, 2) + '\n';
    // Atomic write so a crash mid-write can't truncate the user's opencode.json.
    await (0, atomic_json_store_1.atomicWriteFile)(configPath(), out);
}
exports.opencodeInstaller = {
    agentId: 'opencode',
    configPath,
    async isInstalled() {
        const cfg = (await readConfig());
        const mcp = cfg?.mcp;
        return !!mcp && Object.prototype.hasOwnProperty.call(mcp, coworking_types_1.COWORKING_MCP_SERVER_NAME);
    },
    async install(spec) {
        const cfg = (await readConfig());
        if (!cfg.mcp || typeof cfg.mcp !== 'object') {
            cfg.mcp = commentJson.parse('{}');
        }
        const mcp = cfg.mcp;
        mcp[coworking_types_1.COWORKING_MCP_SERVER_NAME] = {
            type: 'local',
            command: [spec.command, ...spec.args],
            environment: spec.env,
            enabled: true,
        };
        await writeConfig(cfg);
    },
    async uninstall() {
        const cfg = (await readConfig());
        const mcp = cfg?.mcp;
        if (!mcp)
            return;
        if (!Object.prototype.hasOwnProperty.call(mcp, coworking_types_1.COWORKING_MCP_SERVER_NAME))
            return;
        delete mcp[coworking_types_1.COWORKING_MCP_SERVER_NAME];
        if (Object.keys(mcp).length === 0) {
            delete cfg.mcp;
        }
        await writeConfig(cfg);
    },
};
