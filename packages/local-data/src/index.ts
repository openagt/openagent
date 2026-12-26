// `@openagt/local-data`: OpenAgent's data, always kept as files on this computer. It depends on no
// other package: whose data it is (a scope) is said by whoever asks, and `@openagt/hooks`'
// `dataScopeAt` finds it from a folder.
export { PERSON, COMPUTER, SESSIONS, projectScope, scopeKey, changesOf, isStorePath, checkPath, isUnder, type DataProject, type Scope, type Changes, type ScopeFiles, type Update, type Store } from './store.js'
export { localStore } from './local-store.js'
export { dataDir, openData, removeData, writeData, type DataDeps, type DataReader, type DataWrite } from './scope-data.js'
export { nodeDataFiles, writeFileWhole, type DataFiles } from './files.js'
export { foldersOf, personalFolder, type Folders } from './folders.js'
