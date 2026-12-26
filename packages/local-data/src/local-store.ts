import { filesIn, listIn, readIn, watchIn, writeIn } from './files.js'
import { foldersOf, lockFile, scopeFolder, type Folders } from './folders.js'
import { withLockFile } from './lock-file.js'
import { dataDir } from './scope-data.js'
import { changesOf, type Store } from './store.js'

/**
 * The store on this computer: every scope's files, in its folder. A save takes its scope's lock
 * file first, so a save made from the files as they are (a setting set beside the others) is made
 * from what the save before it wrote, in this process or another one. With no folders given, its
 * folders are the environment's at each call, as every other reader of the personal folder finds it.
 */
export function localStore(opts: { folders?: Folders } = {}): Store {
  const folders = (): Folders => opts.folders ?? foldersOf()
  return {
    read: async (scope, path) => readIn(await dataDir(scope, opts), path),
    list: async (scope, dir) => listIn(await dataDir(scope, opts), dir),
    save: async (scope, changes) => {
      // Before its lock is taken: finding a project's folder may take it too (`adopt.ts`).
      const folder = await dataDir(scope, opts)
      await withLockFile(lockFile(scope, folders()), {}, async () => {
        await writeIn(folder, await changesOf(changes, filesIn(folder)))
      })
    },
    watch: (scope, path, onChange) => {
      let stop: (() => void) | undefined
      let stopped = false
      void dataDir(scope, opts)
        .catch(() => scopeFolder(scope, folders()))
        .then(folder => {
          if (!stopped) stop = watchIn(folder, path, onChange)
        })
      return () => {
        stopped = true
        stop?.()
      }
    },
  }
}
