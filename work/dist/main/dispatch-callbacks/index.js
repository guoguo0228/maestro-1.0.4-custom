"use strict";
/**
 * Dispatch callbacks - `maestro-cli dispatch --notify-on-complete <caller>`.
 *
 * See dispatch-callback-registry.ts for the correlation model and
 * dispatch-callback-service.ts for the delivery seam.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.disposeDispatchCallbacks = exports.getDispatchCallbackRegistry = exports.initDispatchCallbacks = exports.truncateDispatchOutput = exports.renderCallbackPrompt = exports.buildDispatchVariables = exports.DISPATCH_OUTPUT_MAX_CHARS = exports.DEFAULT_CALLBACK_PROMPT = exports.SPAWN_LOOKBACK_MS = exports.MAX_ARMED_CALLBACKS = exports.MAX_CALLBACK_TIMEOUT_MS = exports.DEFAULT_CALLBACK_TIMEOUT_MS = exports.AUTORUN_GRACE_MS = exports.buildProcessSessionId = exports.DispatchCallbackRegistry = void 0;
var dispatch_callback_registry_1 = require("./dispatch-callback-registry");
Object.defineProperty(exports, "DispatchCallbackRegistry", { enumerable: true, get: function () { return dispatch_callback_registry_1.DispatchCallbackRegistry; } });
Object.defineProperty(exports, "buildProcessSessionId", { enumerable: true, get: function () { return dispatch_callback_registry_1.buildProcessSessionId; } });
Object.defineProperty(exports, "AUTORUN_GRACE_MS", { enumerable: true, get: function () { return dispatch_callback_registry_1.AUTORUN_GRACE_MS; } });
Object.defineProperty(exports, "DEFAULT_CALLBACK_TIMEOUT_MS", { enumerable: true, get: function () { return dispatch_callback_registry_1.DEFAULT_CALLBACK_TIMEOUT_MS; } });
Object.defineProperty(exports, "MAX_CALLBACK_TIMEOUT_MS", { enumerable: true, get: function () { return dispatch_callback_registry_1.MAX_CALLBACK_TIMEOUT_MS; } });
Object.defineProperty(exports, "MAX_ARMED_CALLBACKS", { enumerable: true, get: function () { return dispatch_callback_registry_1.MAX_ARMED_CALLBACKS; } });
Object.defineProperty(exports, "SPAWN_LOOKBACK_MS", { enumerable: true, get: function () { return dispatch_callback_registry_1.SPAWN_LOOKBACK_MS; } });
var dispatch_callback_prompt_1 = require("./dispatch-callback-prompt");
Object.defineProperty(exports, "DEFAULT_CALLBACK_PROMPT", { enumerable: true, get: function () { return dispatch_callback_prompt_1.DEFAULT_CALLBACK_PROMPT; } });
Object.defineProperty(exports, "DISPATCH_OUTPUT_MAX_CHARS", { enumerable: true, get: function () { return dispatch_callback_prompt_1.DISPATCH_OUTPUT_MAX_CHARS; } });
Object.defineProperty(exports, "buildDispatchVariables", { enumerable: true, get: function () { return dispatch_callback_prompt_1.buildDispatchVariables; } });
Object.defineProperty(exports, "renderCallbackPrompt", { enumerable: true, get: function () { return dispatch_callback_prompt_1.renderCallbackPrompt; } });
Object.defineProperty(exports, "truncateDispatchOutput", { enumerable: true, get: function () { return dispatch_callback_prompt_1.truncateDispatchOutput; } });
var dispatch_callback_service_1 = require("./dispatch-callback-service");
Object.defineProperty(exports, "initDispatchCallbacks", { enumerable: true, get: function () { return dispatch_callback_service_1.initDispatchCallbacks; } });
Object.defineProperty(exports, "getDispatchCallbackRegistry", { enumerable: true, get: function () { return dispatch_callback_service_1.getDispatchCallbackRegistry; } });
Object.defineProperty(exports, "disposeDispatchCallbacks", { enumerable: true, get: function () { return dispatch_callback_service_1.disposeDispatchCallbacks; } });
