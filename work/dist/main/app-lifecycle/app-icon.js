"use strict";
/**
 * Window icon for Linux.
 *
 * macOS and Windows read the app icon out of the bundle (`.icns` / the exe's
 * embedded `.ico`), so a BrowserWindow there needs no `icon` option. Linux has
 * no such thing: an ELF binary carries no icon, so unless the window sets one
 * the desktop can only find it by matching the window to an installed
 * `.desktop` entry. An AppImage has no installed entry at all, and a deb/rpm
 * only matches when `desktopName` lines up with `StartupWMClass` (see
 * `desktopName` + `build.linux.syncDesktopName` in package.json). Without this
 * the window and its taskbar entry draw the generic Electron/gear icon.
 *
 * - Packaged: `build/icon.png` ships via `linux.extraResources` as
 *   `<resources>/icon.png`.
 * - Dev: the repo's `build/icon.png` (this file compiles to
 *   `dist/main/app-lifecycle/app-icon.js`).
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
exports.LINUX_ICON_FILENAME = void 0;
exports.resolveLinuxWindowIconPath = resolveLinuxWindowIconPath;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const platformDetection_1 = require("../../shared/platformDetection");
exports.LINUX_ICON_FILENAME = 'icon.png';
/** Absolute path to the window icon on Linux, or undefined elsewhere / when absent. */
function resolveLinuxWindowIconPath() {
    if (!(0, platformDetection_1.isLinux)())
        return undefined;
    const candidates = [];
    if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
        candidates.push(path.join(process.resourcesPath, exports.LINUX_ICON_FILENAME));
    }
    candidates.push(path.resolve(__dirname, '..', '..', '..', 'build', exports.LINUX_ICON_FILENAME));
    return candidates.find((candidate) => fs.existsSync(candidate));
}
