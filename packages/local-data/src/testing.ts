// `@openagt/local-data/testing`: a store kept in memory, so what keeps its data in one is tested without a file.
import { changesOf, checkPath, isUnder, scopeKey, type Scope, type Store } from './store.js'

/** A store kept in memory. */
export interface MemoryStore extends Store {
  /** The files a scope holds, by path. */
  files(scope: Scope): Record<string, string>
  /** Every save, in order: its scope, the paths it changed. */
  readonly saves: readonly { scope: Scope; paths: string[] }[]
}

export function memoryStore(): MemoryStore {
  const data = new Map<string, Map<string, string>>()
  const watchers = new Set<{ key: string; path: string; onChange: (path: string) => void }>()
  const saves: { scope: Scope; paths: string[] }[] = []
  const filesOf = (scope: Scope): Map<string, string> => {
    const key = scopeKey(scope)
    let files = data.get(key)
    if (!files) {
      files = new Map()
      data.set(key, files)
    }
    return files
  }
  const changed = (scope: Scope, path: string): void => {
    const key = scopeKey(scope)
    for (const watcher of [...watchers]) if (watcher.key === key && isUnder(path, watcher.path)) watcher.onChange(path)
  }
  const read = async (scope: Scope, path: string): Promise<string | undefined> => filesOf(scope).get(checkPath(path))
  const list = async (scope: Scope, dir: string): Promise<string[]> => {
    checkPath(dir, { dir: true })
    return [...filesOf(scope).keys()].filter(path => path !== dir && isUnder(path, dir)).sort()
  }
  // One save at a time, as the store on this computer, which locks the scope, makes them: an update reads what the
  // save before it wrote.
  let saving: Promise<unknown> = Promise.resolve()
  return {
    read,
    list,
    save(scope, update) {
      const save = async (): Promise<void> => {
        const changes = await changesOf(update, { read: path => read(scope, path), list: dir => list(scope, dir) })
        const files = filesOf(scope)
        for (const [path, text] of Object.entries(changes)) {
          if (text === null) files.delete(path)
          else files.set(path, text)
        }
        const paths = Object.keys(changes)
        saves.push({ scope, paths })
        for (const path of paths) changed(scope, path)
      }
      const done = saving.then(save, save)
      saving = done.catch(() => undefined)
      return done
    },
    watch(scope, path, onChange) {
      const watcher = { key: scopeKey(scope), path: checkPath(path, { dir: true }), onChange }
      watchers.add(watcher)
      return () => {
        watchers.delete(watcher)
      }
    },
    files: scope => Object.fromEntries(filesOf(scope)),
    saves,
  }
}
