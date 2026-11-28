"use strict";
/**
 * Network Utilities
 *
 * Provides utilities for network-related operations, including
 * detecting the local IP address that routes to the internet.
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
exports.getLocalIpAddress = getLocalIpAddress;
exports.getLocalIpAddressSync = getLocalIpAddressSync;
exports.getIpv4InterfaceFingerprint = getIpv4InterfaceFingerprint;
const os_1 = require("os");
const dgram = __importStar(require("dgram"));
/**
 * Get the local IP address that routes to the internet.
 *
 * This uses a UDP socket to connect to an external IP (8.8.8.8 - Google DNS)
 * without actually sending data. The OS will pick the right interface,
 * and we can get the local address from the socket.
 *
 * Falls back to scanning network interfaces if the UDP approach fails.
 *
 * @returns Promise resolving to the local IP address, or 'localhost' if none found
 */
async function getLocalIpAddress() {
    // Try UDP socket approach first - most reliable
    try {
        const ip = await getIpViaUdp();
        if (ip && ip !== '127.0.0.1') {
            return ip;
        }
    }
    catch {
        // Fall through to interface scanning
    }
    // Fall back to scanning network interfaces
    return getIpFromInterfaces();
}
/**
 * Get local IP by creating a UDP socket that "connects" to an external address.
 * The OS routes the connection and we can read which local IP it would use.
 */
function getIpViaUdp() {
    return new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        let settled = false;
        const cleanup = () => {
            if (!settled) {
                settled = true;
                socket.removeAllListeners();
                try {
                    socket.close();
                }
                catch {
                    // Ignore close errors
                }
            }
        };
        socket.on('error', (err) => {
            if (settled)
                return;
            cleanup();
            reject(err);
        });
        // Connect to Google DNS - doesn't actually send data
        socket.connect(53, '8.8.8.8', () => {
            if (settled)
                return;
            try {
                const address = socket.address();
                cleanup();
                resolve(address.address);
            }
            catch (err) {
                cleanup();
                reject(err);
            }
        });
        // Timeout after 1 second
        setTimeout(() => {
            if (settled)
                return;
            cleanup();
            reject(new Error('Timeout'));
        }, 1000);
    });
}
/**
 * Get local IP by scanning network interfaces.
 * Prefers interfaces that look like they connect to the internet.
 */
function getIpFromInterfaces() {
    const interfaces = (0, os_1.networkInterfaces)();
    const candidates = [];
    for (const [name, addrs] of Object.entries(interfaces)) {
        if (!addrs)
            continue;
        for (const addr of addrs) {
            // Skip internal and non-IPv4 addresses
            if (addr.internal || addr.family !== 'IPv4')
                continue;
            if (addr.address === '127.0.0.1')
                continue;
            // Prioritize interfaces that are likely to route to internet
            let priority = 0;
            // Ethernet interfaces (en0, eth0) get highest priority
            if (/^(en|eth)\d+$/.test(name)) {
                priority = 100;
            }
            // WiFi interfaces
            else if (/wifi|wlan|wl/i.test(name)) {
                priority = 90;
            }
            // Bridge interfaces (common on Mac for internet sharing)
            else if (/bridge/i.test(name)) {
                priority = 50;
            }
            // Virtual interfaces get lower priority
            else if (/veth|docker|vmnet|vbox|tun|tap/i.test(name)) {
                priority = 10;
            }
            // Other interfaces
            else {
                priority = 30;
            }
            // Private IP ranges are preferred over other ranges
            if (isPrivateIp(addr.address)) {
                priority += 5;
            }
            candidates.push({ ip: addr.address, priority });
        }
    }
    if (candidates.length === 0) {
        return 'localhost';
    }
    // Sort by priority (highest first) and return the best
    candidates.sort((a, b) => b.priority - a.priority);
    return candidates[0].ip;
}
/**
 * Check if an IP address is in a private range
 */
function isPrivateIp(ip) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4)
        return false;
    // 10.0.0.0 - 10.255.255.255
    if (parts[0] === 10)
        return true;
    // 172.16.0.0 - 172.31.255.255
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
        return true;
    // 192.168.0.0 - 192.168.255.255
    if (parts[0] === 192 && parts[1] === 168)
        return true;
    return false;
}
/**
 * Synchronous version that only uses interface scanning.
 * Use this when async is not available.
 */
function getLocalIpAddressSync() {
    return getIpFromInterfaces();
}
/**
 * Stable fingerprint of every non-internal IPv4 address currently configured.
 *
 * Used to detect that the machine moved networks without paying for a route
 * lookup on every poll: `getifaddrs()` plus a string compare is cheap, the UDP
 * probe in `getLocalIpAddress()` is not. Sorted so interface enumeration order
 * cannot masquerade as a change.
 */
function getIpv4InterfaceFingerprint() {
    const parts = [];
    for (const [name, addrs] of Object.entries((0, os_1.networkInterfaces)())) {
        if (!addrs)
            continue;
        for (const addr of addrs) {
            if (addr.internal || addr.family !== 'IPv4')
                continue;
            parts.push(`${name}=${addr.address}`);
        }
    }
    return parts.sort().join(',');
}
