"use strict";
/**
 * Shared types for the debug/support package.
 *
 * These cross the IPC boundary (renderer -> preload -> main), so they live here
 * rather than being redeclared per process. `DebugPackageOptions` used to be
 * copy-pasted into three files and drifted the moment a field was added.
 *
 * Privacy: nothing in here carries document content, prompts, task text, or
 * filesystem paths. Auto Run's live state is counters and flags only.
 */
Object.defineProperty(exports, "__esModule", { value: true });
