"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateDefaultFolderName = generateDefaultFolderName;
/**
 * Default Auto Run folder name for an imported marketplace playbook.
 *
 * Shared by the Playbook Exchange modal and `maestro-cli marketplace import`,
 * so a CLI import lands in the same folder the modal would have proposed.
 */
function generateDefaultFolderName(title) {
    return title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}
