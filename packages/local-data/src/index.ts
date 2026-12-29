// `@openagt/local-data`: OpenAgent's data, always kept as files on this computer. Whose data it is (a
// scope) is said by whoever asks, and `dataScopeAt` finds it from a folder.
export { PERSON, COMPUTER, SESSIONS, projectScope, scopeKey, changesOf, isStorePath, checkPath, isUnder, type DataProject, type Scope, type Changes, type ScopeFiles, type Update, type Store } from './store.js'
export { localStore } from './local-store.js'
export { dataDir, openData, removeData, writeData, type DataDeps, type DataReader, type DataWrite } from './scope-data.js'
export { nodeDataFiles, writeFileWhole, type DataFiles } from './files.js'
export { foldersOf, personalFolder, type Folders } from './folders.js'
export { dataScopeAt } from './data-scope.js'
export { sessionsHome, sessionsHomeOf } from './sessions-home.js'
