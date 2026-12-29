// `@openagt/plugins`: what a module is, and the loader that says which modules are on. A module's Node part
// default-exports `defineModule({ name })` from its package's `./module` entry; a distribution lists
// the modules, and `loadHandedDown` loads them, with the modules they depend on. A package that calls what the modules give it says what
// that may be in its own `./plugin` entry (#3194): `@openagt/ui/plugin`, `@openagt/sessions/plugin`. The places
// of the dashboard a module's UI part fills are the dashboard's (`@openagt/ui/module`).
// Its server part's functions, which the UI part calls, are `@openagt/ui/rpc`. Beside the modules: the settings each
// package defines (`defineSetting`), and the project a module is handed (`ProjectRef`).
export { OPENAGENT_DIR, type ProjectRef } from './project-ref.js'
export { SETTING_SCOPES, SETTINGS_FILE, defineSetting, settingsIn, settingsAs, enabledSetting, ownEnabledSetting, type Setting, type SettingScope, type Settings } from './settings.js'
export { MODULE_NAME, defineModule, isComputers, type PluginInfo, type ModuleDefinition } from './module.js'
export { createPlugins, loadHandedDown, distributionItems, DISTRIBUTION_ENV, type DistributionEntry, type DistributionPackage, type DistributionItem, type RunItem, type PluginError, type PluginsOptions, type RunPlugins, type LoadOptions, type Plugins, type PackagePlugins } from './loader.js'
