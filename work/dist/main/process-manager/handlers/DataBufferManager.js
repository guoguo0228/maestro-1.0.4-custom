"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DataBufferManager = void 0;
const logger_1 = require("../../utils/logger");
const constants_1 = require("../constants");
const sentry_1 = require("../../utils/sentry");
/**
 * Manages data buffering for process output to reduce IPC event frequency.
 */
class DataBufferManager {
    constructor(processes, emitter) {
        this.processes = processes;
        this.emitter = emitter;
    }
    /**
     * Buffer data and emit in batches.
     * Data is accumulated and flushed every 50ms or when buffer exceeds 8KB.
     */
    emitDataBuffered(sessionId, data, process) {
        const managedProcess = process ?? this.processes.get(sessionId);
        if (!managedProcess) {
            this.emitter.emit('data', sessionId, data);
            return;
        }
        managedProcess.dataBuffer = (managedProcess.dataBuffer || '') + data;
        if (managedProcess.dataBuffer.length > constants_1.DATA_BUFFER_SIZE_THRESHOLD) {
            this.flushDataBuffer(sessionId, managedProcess);
            return;
        }
        if (!managedProcess.dataBufferTimeout) {
            managedProcess.dataBufferTimeout = setTimeout(() => {
                this.flushDataBuffer(sessionId, managedProcess);
            }, constants_1.DATA_BUFFER_FLUSH_INTERVAL);
        }
    }
    /**
     * Flush the data buffer for a session
     */
    flushDataBuffer(sessionId, process) {
        const managedProcess = process ?? this.processes.get(sessionId);
        if (!managedProcess)
            return;
        if (managedProcess.dataBufferTimeout) {
            clearTimeout(managedProcess.dataBufferTimeout);
            managedProcess.dataBufferTimeout = undefined;
        }
        if (managedProcess.dataBuffer) {
            try {
                this.emitter.emit('data', sessionId, managedProcess.dataBuffer);
            }
            catch (err) {
                void (0, sentry_1.captureException)(err);
                logger_1.logger.error('[ProcessManager] Error flushing data buffer', 'ProcessManager', {
                    sessionId,
                    error: String(err),
                });
            }
            managedProcess.dataBuffer = undefined;
        }
    }
}
exports.DataBufferManager = DataBufferManager;
