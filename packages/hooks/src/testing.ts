// `@openagt/hooks/testing`: fakes of the hooks, so a module is tested alone: a store kept in
// memory, a host whose runs a test drives, a run's context for a step, the app a module's life is
// told, and the host a server part's function is handed.
import { StoreOrder } from './order.js'
import type { InboxLine } from './agent.js'
import { byField, type By } from './by.js'
import type { GitAccounts } from './account.js'
import type { AppContext } from './app.js'
import type { RpcComputerHost, RpcHost } from './rpc.js'
import type { RunFeedEvent } from './run-event.js'
import type { RunAct, RunContext, RunFound, RunHost, RunInput, RunRef, RunRequest, RunStatus, RunSummary } from './run.js'
import { settingsIn, type Settings } from './settings.js'
import { chainStore, changesOf, checkPath, isUnder, scopeKey, type Scope, type Store, type StoreBackend } from './store.js'

/** A store kept in memory: the end of the chain, as the filesystem store is. */
export interface MemoryStore extends StoreBackend {
  /** The files a scope holds, by path. */
  files(scope: Scope): Record<string, string>
  /** Every save, in order: its scope, the paths it changed. */
  readonly saves: readonly { scope: Scope; paths: string[] }[]
}

/** Settings kept in a memory store: for a function's host, or any test that reads and saves a setting. */
export function memorySettings(): Settings {
  return settingsIn(chainStore([memoryStore()]))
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
  // One save at a time, as a backend that locks its scope makes them: an update reads what the
  // save before it wrote.
  let saving: Promise<unknown> = Promise.resolve()
  const store: Store = {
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
  }
  return {
    order: StoreOrder.FILESYSTEM,
    wrap: () => store,
    files: scope => Object.fromEntries(filesOf(scope)),
    saves,
  }
}

/** A host whose runs live in memory: a test emits their events and ends them. */
export interface FakeHost extends RunHost {
  /** Every start asked, in order. */
  readonly requests: readonly RunRequest[]
  readonly resumed: readonly { id: string; input: RunInput }[]
  /** The lines said to a working run, in order. */
  readonly steered: readonly { id: string; line: InboxLine }[]
  readonly stopped: readonly { id: string; force: boolean; by?: By }[]
  /** What was done to a run from outside its agent, as its log would keep it ({@link RunHost.note}). */
  readonly noted: readonly { id: string; act: RunAct }[]
  events(run: RunRef, signal: AbortSignal): AsyncIterable<RunFeedEvent>
  /** A run's next event: its streams get it. */
  emit(id: string, event: RunFeedEvent): void
  /** A run ends: its streams end after the events they have not read yet. */
  end(id: string, status: Exclude<RunStatus, 'working'>): void
  /** Where a run's work is, as `find` answers it from then on: a run the host started is found with nothing known of its work until then. */
  place(id: string, found: RunFound): void
}

export function fakeHost(opts: { id?: string; label?: string } = {}): FakeHost {
  const runs = new Map<string, { summary: RunSummary; events: RunFeedEvent[]; waiting: Set<() => void> }>()
  const requests: RunRequest[] = []
  const resumed: { id: string; input: RunInput }[] = []
  const steered: { id: string; line: InboxLine }[] = []
  const stopped: { id: string; force: boolean; by?: By }[] = []
  const noted: { id: string; act: RunAct }[] = []
  const places = new Map<string, RunFound>()
  let next = 1
  const runOf = (id: string) => {
    const run = runs.get(id)
    if (!run) throw new Error(`No run ${id} here`)
    return run
  }
  const wake = (run: { waiting: Set<() => void> }): void => {
    for (const resolve of [...run.waiting]) resolve()
    run.waiting.clear()
  }
  const end = (id: string, status: Exclude<RunStatus, 'working'>): void => {
    const run = runOf(id)
    run.summary = { ...run.summary, status, endedAt: new Date().toISOString() }
    wake(run)
  }
  const resume = async ({ id }: RunRef, input: RunInput): Promise<void> => {
    const run = runOf(id)
    resumed.push({ id, input })
    const { endedAt: _, ...rest } = run.summary
    run.summary = { ...rest, status: 'working' }
  }
  return {
    id: opts.id ?? 'fake',
    label: opts.label ?? 'A fake host',
    requests,
    resumed,
    steered,
    stopped,
    noted,
    async start(request) {
      requests.push(request)
      const id = `run-${next++}`
      const summary: RunSummary = { id, host: opts.id ?? 'fake', status: 'working', startedAt: new Date().toISOString(), prompt: request.prompt, ...(request.project !== undefined ? { project: request.project.id } : {}) }
      runs.set(id, { summary, events: [], waiting: new Set() })
      return { id }
    },
    resume,
    async steer(run, line) {
      if (runOf(run.id).summary.status === 'working') steered.push({ id: run.id, line })
      else if (line.kind === 'message') await resume(run, { text: line.text, ...byField(line.by) })
      else if (line.kind === 'answer') await resume(run, { answer: line.answer, ...byField(line.by) })
    },
    async stop({ id }, stopOpts) {
      stopped.push({ id, force: stopOpts?.force ?? false, ...byField(stopOpts?.by) })
      end(id, 'stopped')
    },
    async note({ id }, act) {
      noted.push({ id, act })
    },
    async list(project, wanted = {}) {
      return [...runs.values()]
        .reverse()
        .map(run => run.summary)
        .filter(summary => summary.project === project?.id && (!wanted.ids || wanted.ids.includes(summary.id)) && (wanted.since === undefined || summary.startedAt >= wanted.since))
    },
    async find({ id }) {
      return places.get(id) ?? (runs.has(id) ? { changedNothing: false } : undefined)
    },
    async *events({ id }, signal) {
      const run = runOf(id)
      let read = 0
      for (;;) {
        while (read < run.events.length) yield run.events[read++]!
        if (run.summary.status !== 'working' || signal.aborted) return
        await new Promise<void>(resolve => {
          run.waiting.add(resolve)
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
    },
    emit(id, event) {
      const run = runOf(id)
      run.events.push(event)
      wake(run)
    },
    end,
    place(id, found) {
      places.set(id, found)
    },
  }
}

/** A run's context for a step's tests: what is not given is empty, and the store is kept in memory. */
export function fakeRun(given: Partial<Omit<RunContext, 'store' | 'settings'>> & { store?: Store } = {}): RunContext {
  const store = given.store ?? chainStore([memoryStore()])
  return {
    id: 'run-1',
    prompt: '',
    options: {},
    context: [],
    linked: [],
    skills: [],
    env: {},
    facts: {},
    signal: new AbortController().signal,
    ...given,
    store,
    settings: settingsIn(store),
  }
}

/** OpenAgent's accounts for a test: none at any host. */
const NO_ACCOUNTS: GitAccounts = {
  hosts: async () => [],
  mergeCommit: async () => ({ pending: false }),
  runAs: async () => undefined,
  people: async () => [],
  push: async () => undefined,
}

/**
 * The host a function of a module of the computer's is handed, for its server tests: settings in
 * memory, no project registered, no account at any git host nor for any remote, and a list of
 * projects whose changes nobody is told of and that refuses no removal, unless `given` says otherwise.
 */
export function computerRpcHost(given: Partial<RpcComputerHost> = {}): RpcComputerHost {
  return {
    settings: memorySettings(),
    projects: async () => [],
    accounts: NO_ACCOUNTS,
    gitAccess: async () => undefined,
    lifecycle: { added: async () => {}, refusal: async () => undefined, removed: async () => ({ removed: [], kept: [], failed: [] }) },
    ...given,
  }
}

/**
 * The app a module's life is told (`app.lifecycle`), for its tests: no project, a store and settings
 * in memory, never aborted, and the rest as {@link computerRpcHost}'s, with no skill given and no
 * run, unless `given` says otherwise.
 */
export function fakeApp(given: Partial<AppContext> = {}): AppContext {
  const store = given.store ?? chainStore([memoryStore()])
  const { gitAccess, lifecycle } = computerRpcHost()
  return { projects: async () => [], store, settings: settingsIn(store), signal: new AbortController().signal, gitAccess, lifecycle, skills: async () => [], runs: async () => [], ...given }
}

/**
 * The host a function of a project's module is handed, for the module's server tests: the project
 * `project` at `/work/project`, settings in memory, and no run, merge, question or account known,
 * every line said and every landing written down refused, and what a press did noted nowhere,
 * unless `given` says how it answers.
 */
export function rpcHost(given: Partial<RpcHost> = {}): RpcHost {
  return {
    ...computerRpcHost(),
    projects: async () => [{ id: 'project', name: 'project', dir: '/work/project' }],
    root: '/work/project',
    project: async () => ({ id: 'project', name: 'project', dir: '/work/project' }),
    run: async () => undefined,
    mergeCommit: async () => ({ pending: false }),
    questions: async () => [],
    say: async () => {
      throw new Error('no run of this test takes a line')
    },
    record: async () => {
      throw new Error('no run of this test keeps a record')
    },
    note: async () => {},
    pullRequestsRead: () => {},
    modulesOn: async () => [],
    ...given,
  }
}
