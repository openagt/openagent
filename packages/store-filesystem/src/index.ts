// `@openagt/store-filesystem`: the store on this computer, the end of the store's chain. Its
// module is `./module`; beside it, the files OpenAgent writes outside the store's chain: where the
// person's own folder is, a project's data in it, and a module's command's reads and writes of
// that data.
export { nodeDataFiles, writeFileWhole, type DataFiles } from './files.js'
export { foldersOf, personalFolder, type Folders } from './folders.js'
export {
  SESSIONS_DIR,
  openProjectReader,
  projectDataDir,
  removeProjectData,
  withProjectData,
  type DataWrite,
  type ProjectDataDeps,
  type ProjectReader,
} from './project-data.js'
export { commandReader, commandWrite } from './command-data.js'
