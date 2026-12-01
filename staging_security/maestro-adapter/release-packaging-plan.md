# Phase 2B Release Packaging & Anchor Integration Plan

This plan covers extending Maestro 1.0.4 custom packaging, verification, and rollback scripts so external `resources/` assets outside `app.asar` are tracked, atomically deployed, verified, and cleanly rolled back alongside `app.asar` and `solidworks-mcp/`.

---

## 1. External Assets Outside `app.asar`

Currently `release/Install-MaestroCustom.ps1`, `release/Verify-MaestroCustom.ps1`, `release/Rollback-MaestroCustom.ps1`, and `scripts/generate_release_manifest.js` track and deploy `app.asar` and `resources/solidworks-mcp/`. They do **not** yet manage the external core assets in `C:\Program Files\Maestro 1.0.4\resources\`:

| External Path (relative to `resources/`) | Owner / Purpose | Change Scope |
|---|---|---|
| `prompts/core/_file-access-rules.md` | Shared include injected into prompts | Incrementally fused with original placeholders (`{{AGENT_PATH}}`, `{{AUTORUN_FOLDER}}`, `{{WORKTREE_BASE_PATH}}`), Schema A Option A boundaries, hard redlines, soft-protected confirmation, Recycle Bin rules |
| `prompts/core/maestro-system-prompt.md` | Maestro system prompt | Incrementally fused with original 229-line prompt + `{{REF:...}}` / `{{INCLUDE:...}}` + Schema A & Codex auto-review pipeline summary |
| `prompts/core/group-chat-participant-request.md` | Group-chat participant/moderator preamble | Incrementally fused with original placeholders + `allowModeratorDirectEdits` room-level governance rules |
| `permission-relay-bridge.js` | External MCP permission relay helper | **No modification needed** — verified read-only (`C:\Program Files\Maestro 1.0.4\resources\permission-relay-bridge.js`) only forwards `toolName`/`input` and `{ behavior, message }`; enrichment runs inside main-process `security-relay-bridge.js` |
| `maestro-cli.js` | External CLI entrypoint | Update and package when compiled CLI agent definitions/prompts-dir helpers are synced with Schema A boundary policy |

---

## 2. Script Extension Specification

### 2.1 `scripts/generate_release_manifest.js`
1. Stage updated external assets into `release/resources/prompts/core/` (and any modified root `release/resources/*.js`).
2. Enumerate external resource files recursively under `release/resources/` (excluding temporary backup/cache files) and compute SHA-256 + byte size per relative path.
3. Add an `externalResources` array alongside the existing `app.asar` and `solidworksMcp` entries inside `release-manifest.json`.
4. Assert at build time that every modified core prompt file matches its `prompts-draft/` source and contains no unresolved template errors.

### 2.2 `release/Install-MaestroCustom.ps1`
1. **Atomic Pre-Flight Staging & Single Backup**:
   - Before replacing any file in `<InstallDir>\resources\`, create a matching timestamped/clean backup copy (for example under `<InstallDir>\resources\.maestro-custom-backup\`) for every file listed in `externalResources`, preserving relative paths (never overwriting an original backup if re-installing an updated custom build; keep pristine `.orig` snapshot once).
2. **Controlled Deployment**:
   - Copy updated `prompts/core/*.md` and any updated external `.js` files atomically (`.tmp` write -> move/replace) using Administrator privileges alongside `app.asar` and `resources\solidworks-mcp\`.
3. **Post-Install Trigger**:
   - Invoke `Verify-MaestroCustom.ps1` automatically (and fail loudly with rollback guidance on mismatch).

### 2.3 `release/Verify-MaestroCustom.ps1`
1. Existing checks (`app.asar` hash + `verify_release_asar.js` unpacked file assertions + `solidworks-mcp/`).
2. **New External Resource Hash Verification**:
   - Iterate every entry in `release-manifest.json`'s `externalResources`, compute `Get-FileHash -Algorithm SHA256` on `<InstallDir>\resources\<relPath>`, and require exact hash + byte-length equality.
3. **New Security Runtime Sanity Check**:
   - Verify expected Phase 2 modules (`policy/`, `guardian/`, `maestro-adapter/`) exist inside unpacked `app.asar` check list and external `prompts/core/_file-access-rules.md` contains the expected `Schema A` / `Option A` boundary markers.

### 2.4 `release/Rollback-MaestroCustom.ps1`
1. Restore `app.asar.bak` -> `app.asar` and `solidworks-mcp.bak` -> `solidworks-mcp` as before.
2. **New External Resource Restore**:
   - Walk every file backed up in `<InstallDir>\resources\.maestro-custom-backup\` (preserving original `prompts/core/*.md` and `*.js` outside `app.asar`) and restore them to `<InstallDir>\resources\<relPath>`.
   - Verify SHA-256 matches the recorded pre-patch backup manifest before declaring rollback complete.

---

## 3. Verified Phase 2B Integration Anchors (`work/`)

| File | Verified Anchor / Symbol | Phase 2B Integration Strategy |
|---|---|---|
| `work/dist/main/ipc/bootstrap/index.js` | `setupIpcHandlers(deps)` (`L33-419`; live IPC registrar vs dead `handlers/index.js` `registerAllHandlers`) | Register `createSecurityIpcHandlers` and initialize `createFsGuard` / `securityRelayBridge` inside `setupIpcHandlers` (keep `handlers/index.js` aligned cleanly). |
| `work/dist/main/ipc/handlers/filesystem.js` | `registerFilesystemHandlers`, `fs:delete`, `fs:deleteMany`, `fs:directorySize` (`depth >= 10` at L587), `fs:compressFolder` (L847), `fs:copyPath` (L742), `fs:fetchImageAsBase64` (L928, `isPrivateHostname` L138) | Wrap `ipcMain` via `createFsGuard(...).wrapIpcMain(electron_1.ipcMain)` before/around registration; enforce `evaluateFileOperation`, Recycle Bin (`shell.trashItem`), `depth >= 20`, `1 GiB / 50,000` files zip limit, `net-egress-guard` SSRF checks. |
| `work/dist/main/utils/file-tree-walk.js` | `walkLocalFileTree` | Delegate to / wrap with `walkGuardedFileTree` (`realpath` cycle detection + hard-redline directory pruning). |
| `work/dist/shared/syncPath.js` | `isValidSyncPath`, `isInsideInstallDir` | Pipe through `validateSyncPathGuarded` (`realpath` + OS/Maestro/credential redline checks prior to writable probe). |
| `work/dist/main/permission-relay/integration.js` | `setOnRequest`, `process:permission-request`, `permission:respond` | Route through Module B `reviewGateway.evaluate(...)`; forward additive metadata (`agentId`, `agentName`, `tier`, `risk`, `zone`, `decisionSource`, `guardianReason`, `canonicalDigest`, `summary`, `paths`) to renderer. |
| `work/dist/main/preload.js` | `settings:get/set`, `shell:trashItem` (L14013), `groupChat:create` (L47654), `process:onPermissionRequest` (L76793), `fs:deleteMany` (L170975), `fs:compressFolder` (L171406) | Add clean additive preload namespace (e.g. `window.maestro.security`) for boundary settings, rules ledger, audit log pagination/clear, Guardian test/config, and Windows Sandbox readiness. |
| `work/dist/renderer/assets/index-Bvvul4zH.js` | `p7` (`@2716239`), `s7` (`@2712459`), `nN` (`@1102183`), SolidWorks mount (`initSolidWorksSetup()`) | Call `initSecurityReviewUi()` alongside `initSolidWorksSetup()`; wire enhanced `p7` fallback/renderer delegate and `attachGroupChatModeratorToggle` inside `nN`. |
| `work/dist/renderer/assets/SettingsModal-CC6gkmfW.js` | Tab array **`jl`** (`@372021`), button component **`Ml`**, active tab state `[L,R]` inside **`Fl`** (`export{Fl as SettingsModal}`), switch tail `,L===\`about\`&&(0,Z.jsx)(rl,{theme:r})` | Add `{id:\`security\`,label:\`安全边界与自动审查\`,icon:ft}` to `jl` and mount `,L===\`security\`&&(0,Z.jsx)(\`div\`,{"data-setting-id":\`security-review-settings\`,ref:attachSecuritySettingsPanel})` inside `Fl`. |
| `work/dist/renderer/assets/sessionStore-BOfv1dld.js` | `fileExplorerMaxDepth` (`@56085`), `Yo` themes (`@93810`), `yc`/`bc`/`xc` (`@149780`) | Sync with extended settings store & default permission posture; `security-review-ui.mjs` stays theme-synced via `:root` CSS variables and `MutationObserver`. |
| `work/dist/renderer/assets/useModalLayer-MYwpmS_x.js` | `x.PERMISSION_PROMPT` (`1008`), `x.SETTINGS` (`450`), `window.__maestroLayerStack` (line 9) | Register Security modals using `window.__maestroLayerStack.registerLayer(...)` cleanly with `maestro:layer-stack-ready`. |
