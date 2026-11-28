"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.setActivePluginManager = setActivePluginManager;
exports.getActivePluginManager = getActivePluginManager;
exports.isPluginsFeatureEnabled = isPluginsFeatureEnabled;
let activePluginManager = null;
let pluginsEnabledCheck = null;
function setActivePluginManager(manager, isEnabled) {
    activePluginManager = manager;
    pluginsEnabledCheck = isEnabled ?? null;
}
function getActivePluginManager() {
    return activePluginManager;
}
function isPluginsFeatureEnabled() {
    return pluginsEnabledCheck ? pluginsEnabledCheck() : false;
}
