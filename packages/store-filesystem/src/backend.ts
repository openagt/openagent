import { withLockFile } from '@openagt/git-branches'
import { changesOf, StoreOrder, type Scope, type Store, type StoreBackend } from '@openagt/hooks'
import { adoptLocalData } from './adopt.js'
import { filesIn, listIn, readIn, watchIn, writeIn } from './files.js'
import { foldersOf, lockFile, scopeFolder, type Folders } from './folders.js'

/**
 * The end of the store's chain: every scope's files, in its folder on this computer. A save takes
 * its scope's lock file first, so a save made from the files as they are (a setting set beside the
 * others) is made from what the save before it wrote, in this process or another one.
 */
function filesystemStore(folders: () => Folders): Store {
  // A project's folder, once what it kept before it had a remote is in it (`adopt.ts`).
  const folderOf = async (scope: Scope): Promise<string> => {
    if (scope.kind === 'project') await adoptLocalData(scope.project, folders())
    return scopeFolder(scope, folders())
  }
  return {
    read: async (scope, path) => readIn(await folderOf(scope), path),
    list: async (scope, dir) => listIn(await folderOf(scope), dir),
    save: async (scope, changes) => {
      // Before its lock is taken: adopting takes it too.
      const folder = await folderOf(scope)
      await withLockFile(lockFile(scope, folders()), {}, async () => {
        await writeIn(folder, await changesOf(changes, filesIn(folder)))
      })
    },
    watch: (scope, path, onChange) => {
      let stop: (() => void) | undefined
      let stopped = false
      void folderOf(scope)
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

/**
 * The filesystem store as a link of the chain, the last one: it passes nothing on. With no folders
 * given, its folders are the environment's at each call, as every other reader of the personal
 * folder finds it.
 */
export function filesystemBackend(opts: { folders?: Folders } = {}): StoreBackend {
  return {
    order: StoreOrder.FILESYSTEM,
    wrap: () => filesystemStore(() => opts.folders ?? foldersOf()),
  }
}
