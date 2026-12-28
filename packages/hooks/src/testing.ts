// `@openagt/hooks/testing`: fakes of the hooks, so a module is tested alone: a store kept in
// memory, a run's context for a step, the app a module's life is told, and the host a server part's
// function is handed.
import { changesOf, checkPath, isUnder, scopeKey, type Scope, type Store } from '@openagt/local-data'
import type { AppContext } from './app.js'
import { createHooks, type PackageHooks } from './loader.js'
import type { RpcComputerHost, RpcHost } from './rpc.js'
import type { RunContext, RunSummary } from './run.js'
import { settingsIn, type Settings } from './settings.js'

/** A store kept in memory. */
export interface MemoryStore extends Store {
  /** The files a scope holds, by path. */
  files(scope: Scope): Record<string, string>
  /** Every save, in order: its scope, the paths it changed. */
  readonly saves: readonly { scope: Scope; paths: string[] }[]
}

/** Settings kept in a memory store: for a function's host, or any test that reads and saves a setting. */
export function memorySettings(): Settings {
  return settingsIn(memoryStore())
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

/** A run as a list has it, for a test: one that ended well, but for what `given` says of it. */
export function runSummary(given: Partial<RunSummary> = {}): RunSummary {
  return { id: 'run-1', status: 'done', startedAt: '2026-01-01T00:00:00.000Z', prompt: '', ...given }
}

/** A run's context for a step's tests: what is not given is empty, and the settings are kept in memory. */
export function fakeRun(given: Partial<RunContext> = {}): RunContext {
  return {
    id: 'run-1',
    prompt: '',
    options: {},
    context: [],
    env: {},
    facts: {},
    signal: new AbortController().signal,
    settings: memorySettings(),
    ...given,
  }
}

/** What a package calls its plugins through, for a test: `gives` is what the one module there gives packages, such as accounts at a git host (`fakeHooks<GitBranchesPlugin>({ 'git-branches': { accounts } })`). */
export function fakeHooks<Gives = unknown>(gives?: NoInfer<Gives>): PackageHooks {
  return createHooks([{ module: { name: 'test', hooks: {}, ...gives } }], { store: memoryStore() })
}

/**
 * The host a function of a module of the computer's is handed, for its server tests: settings in
 * memory, no project registered, no module that gives anything (no account at a git host), and a list of
 * projects whose changes nobody is told of and that refuses no removal, unless `given` says otherwise.
 */
export function computerRpcHost(given: Partial<RpcComputerHost> = {}): RpcComputerHost {
  return {
    settings: memorySettings(),
    projects: async () => [],
    hooks: fakeHooks(),
    lifecycle: { added: async () => {}, refusal: async () => undefined, removed: async () => ({ removed: [], kept: [], failed: [] }) },
    ...given,
  }
}

/**
 * The app a module's life is told (`app.lifecycle`), for its tests: no project, settings in
 * memory, never aborted, and the rest as {@link computerRpcHost}'s, with no run,
 * unless `given` says otherwise.
 */
export function fakeApp(given: Partial<AppContext> = {}): AppContext {
  const { settings, hooks, lifecycle } = computerRpcHost()
  return { projects: async () => [], settings, signal: new AbortController().signal, hooks, lifecycle, runs: async () => [], ...given }
}

/**
 * The host a function of a project's module is handed, for the module's server tests: the project
 * `project` at `/work/project`, settings in memory, and no run, question or account known,
 * every line said and every landing written down refused, and what a press did noted nowhere,
 * unless `given` says how it answers.
 */
export function rpcHost(given: Partial<RpcHost> = {}): RpcHost {
  return {
    ...computerRpcHost(),
    projects: async () => [{ id: 'project', name: 'project', dir: '/work/project' }],
    root: '/work/project',
    project: async () => ({ id: 'project', name: 'project', dir: '/work/project' }),
    runs: async () => [],
    questions: async () => [],
    say: async () => {
      throw new Error('no run of this test takes a line')
    },
    record: async () => {
      throw new Error('no run of this test keeps a record')
    },
    note: async () => {},
    pullRequestsRead: () => {},
    ...given,
  }
}
