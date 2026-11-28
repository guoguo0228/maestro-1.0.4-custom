"use strict";
/**
 * System Info Collector
 *
 * Collects OS, hardware, and app version information.
 * No sensitive data is collected here.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectSystemInfo = collectSystemInfo;
const os_1 = __importDefault(require("os"));
const electron_1 = require("electron");
/**
 * Collect system information.
 * All data here is non-sensitive system metadata.
 */
function collectSystemInfo() {
    return {
        os: {
            platform: os_1.default.platform(),
            release: os_1.default.release(),
            arch: os_1.default.arch(),
            version: os_1.default.version(),
        },
        hardware: {
            cpus: os_1.default.cpus().length,
            totalMemoryMB: Math.round(os_1.default.totalmem() / 1024 / 1024),
            freeMemoryMB: Math.round(os_1.default.freemem() / 1024 / 1024),
        },
        app: {
            version: electron_1.app.getVersion(),
            electronVersion: process.versions.electron || 'unknown',
            nodeVersion: process.versions.node,
            chromeVersion: process.versions.chrome || 'unknown',
        },
        runtime: {
            uptimeSeconds: (() => {
                try {
                    return Math.round(os_1.default.uptime());
                }
                catch {
                    return 0;
                }
            })(),
            appUptimeSeconds: Math.round(process.uptime()),
        },
    };
}
