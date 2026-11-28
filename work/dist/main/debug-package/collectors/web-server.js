"use strict";
/**
 * Web Server Collector
 *
 * Collects web server and tunnel state.
 * - No actual URLs or tokens included
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectWebServer = collectWebServer;
const tunnel_manager_1 = require("../../tunnel-manager");
const cliDetection_1 = require("../../utils/cliDetection");
const sanitize_1 = require("./sanitize");
/**
 * Collect web server state information.
 */
async function collectWebServer(webServer) {
    const result = {
        isRunning: false,
        connectedClients: 0,
        liveSessions: [],
        tunnel: {
            cloudflaredInstalled: false,
            isRunning: false,
            hasUrl: false,
        },
    };
    // Get web server state
    if (webServer) {
        result.isRunning = webServer.isActive();
        result.port = webServer.getPort();
        result.connectedClients = webServer.getWebClientCount();
        // Get live sessions (just IDs, not content)
        const liveSessions = webServer.getLiveSessions() || [];
        result.liveSessions = liveSessions.map((session) => ({
            sessionId: session.id || session.sessionId || 'unknown',
            enabledAt: session.enabledAt || Date.now(),
        }));
    }
    // Check cloudflared installation
    try {
        result.tunnel.cloudflaredInstalled = await (0, cliDetection_1.isCloudflaredInstalled)();
    }
    catch {
        result.tunnel.cloudflaredInstalled = false;
    }
    // Get tunnel status
    try {
        const tunnelStatus = tunnel_manager_1.tunnelManager.getStatus();
        result.tunnel.isRunning = tunnelStatus.isRunning || false;
        result.tunnel.hasUrl = !!tunnelStatus.url;
        // Tunnel errors quote the tunnel URL and local paths
        result.tunnel.error = tunnelStatus.error ? (0, sanitize_1.redactAndTruncate)(tunnelStatus.error) : undefined;
    }
    catch {
        // Tunnel status unavailable
    }
    return result;
}
