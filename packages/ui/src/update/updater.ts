import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { errorMessage } from '../error-message.js'
import { READY_MARK, short, type Newest, type UpdateChange, type UpdateFrom, type UpdateSource } from './source.js'

/**
 * The update of OpenAgent (#2452), from where it follows (`source.ts`): GitHub main, or the branch
 * its owner picked, for a git checkout; npm's releases for an install from npm. The newest is looked at and, when it is past
 * what runs, made ready in a folder of its own (built, or installed), never in the one the running
 * server serves from; then OpenAgent points at it, and starts again into it. One that fails changes
 * nothing: the server goes on as it was, and the failure is said with the end of its log.
 */

/** Where an update stands. */
export type UpdateStep =
  /** None looked at since this OpenAgent started. */
  | { step: 'idle' }
  /** Looking at the newest. */
  | { step: 'checking' }
  /** Making `to` ready (building the commit, installing the release), since `since` (ISO). */
  | { step: 'building'; to: string; since: string }
  /** Ready: OpenAgent stops its sessions where they can go on and starts again into `to`. */
  | { step: 'restarting'; to: string }
  /** Ready, and this OpenAgent cannot start itself again (no launcher started it): its next start runs `to`. */
  | { step: 'built'; to: string }
  /** What runs is the newest, as of `at`. */
  | { step: 'current'; at: string }
  /** `to` is out, `behind` updates past what runs, as of `at`: an update would make it ready; an automatic one leaves it when `diverged` (`Newest`). */
  | { step: 'available'; to: string; behind: number; at: string; diverged?: true }
  /** It failed at `at`, and nothing changed: why, and the end of the log, kept at `logFile`; `to`, the one that failed to get ready. */
  | { step: 'failed'; error: string; at: string; to?: string; log?: string; logFile?: string }

/** When OpenAgent next updates by itself, its owner's switch on (`auto-update.ts`). */
export interface NextUpdate {
  /** When it next looks for an update, and takes the one out (ISO); when it `waits`, when it takes it at the latest. */
  at: string
  /** An update is out and waits while a session works: it is taken as soon as none does. */
  waits?: true
}

/** OpenAgent's update as the page and the command read it: what it follows, what runs, and the update's step. */
export interface OpenAgentUpdate {
  from: UpdateFrom
  /** The branch of origin a checkout follows: `main`, unless its owner picked another. */
  branch?: string
  /** The commit that runs, or the version. */
  running: string
  /** The commit that runs by its place under main's newest, as a person names it (`main~3`); none for a release, or a commit with no such place. */
  name?: string
  state: UpdateStep
  /** The next automatic update, were the owner's switch on; none while nothing looks for one by itself. */
  next?: NextUpdate
}

/** The updates Settings lists: those coming in the update out (`coming`), else the last ones up to what runs; and where all of them are read. */
export interface UpdateList {
  /** What runs, said as an update is: its name, when it landed or was released, and its page (a commit's on GitHub, npm's releases), as far as they are known. */
  running: UpdateChange
  coming: boolean
  changes: UpdateChange[]
  all?: string
  /** Where the newest is read: main's commits on GitHub, or npm's releases. */
  newest?: string
}

export interface Updater {
  read(): Promise<OpenAgentUpdate>
  /**
   * Look at the newest without making it ready: resolves with `current` or `available`, or the
   * failure to look. An update under way, or one starting OpenAgent again, is not disturbed: its
   * step is the answer. One whose build failed, or that waits for a start, stays said while the
   * newest has not moved.
   */
  check(): Promise<UpdateStep>
  /**
   * Start an update, unless one is under way: resolves with its step once it settled. An automatic
   * one (`auto-update.ts`) does not try again the one that failed: it waits for the next. Nor does
   * it start again what would not run the update (`diverged`): it says the update is out.
   */
  update(how?: { auto?: boolean }): Promise<UpdateStep>
  /** The updates from `from` to `to`, newest first: none when either is unknown. */
  changes(from: string, to: string): Promise<UpdateChange[]>
  /** What Settings lists. */
  list(): Promise<UpdateList>
  /** A checkout follows `branch` of origin from now on, or main again: refused while an update is under way, for an install from npm, or for a branch origin lacks. */
  follow(branch: string): Promise<void>
  /** The next automatic update is `next` from now on, for `read` to say. */
  plan(next: NextUpdate): void
}

export interface UpdaterOptions {
  source: UpdateSource
  /** Ends this OpenAgent for its launcher to start it again; none when nothing would (`launcher.ts`). */
  restart?: () => void
  /** Where each step is said: the server's log. */
  log?: (line: string) => void
  now?: () => Date
}

/** The most updates one "What changed" lists. */
const CHANGES_MAX = 200

/** How many updates Settings lists. */
export const LIST_MAX = 5

/** How many lines of the log a failure shows. */
const LOG_LINES = 30

export function updater(opts: UpdaterOptions): Updater {
  const { source } = opts
  const log = opts.log ?? (() => {})
  const now = opts.now ?? (() => new Date())
  let state: UpdateStep = { step: 'idle' }
  let job: Promise<UpdateStep> | undefined
  /** The one whose build failed last. */
  let broken: string | undefined
  /** The next automatic update, as `auto-update.ts` plans it. */
  let planned: NextUpdate | undefined
  /** A look under way: an update waits for it, so two never race (on the same ref, for a checkout). */
  let looking: Promise<UpdateStep> | undefined

  /** The name of what runs, as of the state it was read in: only a look or a pick of a branch changes it, and each sets another state, while every open page asks for it. */
  let named: { as: UpdateStep; running: string; name: Promise<string | undefined> } | undefined
  const nameOf = (running: string): Promise<string | undefined> => {
    if (named?.as !== state || named.running !== running) named = { as: state, running, name: source.name?.(running).catch(() => undefined) ?? Promise.resolve(undefined) }
    return named.name
  }

  const set = (next: UpdateStep): UpdateStep => {
    state = next
    return next
  }

  const available = ({ to, behind, diverged }: Newest): UpdateStep => set({ step: 'available', to, behind, at: now().toISOString(), ...(diverged ? { diverged } : {}) })

  const look = async (): Promise<UpdateStep> => {
    try {
      const newest = await source.newest()
      const { to, behind } = newest
      // An update that started meanwhile, or one starting OpenAgent again, says more than this look.
      if (job || state.step === 'restarting') return state
      if (behind === 0) return set({ step: 'current', at: now().toISOString() })
      if ((state.step === 'failed' || state.step === 'built') && state.to === to) return state
      return available(newest)
    } catch (err) {
      if (job) return state
      return set({ step: 'failed', error: errorMessage(err), at: now().toISOString() })
    }
  }

  const run = async (auto: boolean): Promise<UpdateStep> => {
    const before = state
    set({ step: 'checking' })
    let logFile: string | undefined
    let to: string | undefined
    try {
      await looking
      const newest = await source.newest()
      to = newest.to
      if (newest.behind === 0) return set({ step: 'current', at: now().toISOString() })
      if (auto && to === broken) return set(before)
      if (auto && newest.diverged) return available(newest)
      const folder = await source.folder(to)
      if (!existsSync(join(folder, READY_MARK))) {
        set({ step: 'building', to, since: now().toISOString() })
        log(`[openagent] update: making ${short(to)} ready in ${folder}`)
        logFile = `${folder}.log`
        await source.prepare(to, folder, logFile).catch((err: unknown) => {
          broken = to
          throw err
        })
        await writeFile(join(folder, READY_MARK), `${new Date().toISOString()}\n`)
      }
      await source.pointAt(to)
      // The folders nothing runs any more go: the one that runs stays until the next update, for the sessions it started.
      await source.drop([to, await source.running()])
      if (!opts.restart) return set({ step: 'built', to })
      log(`[openagent] update: starting again into ${short(to)}`)
      set({ step: 'restarting', to })
      opts.restart()
      return state
    } catch (err) {
      const tail = logFile !== undefined ? await logTail(logFile) : undefined
      log(`[openagent] update failed: ${errorMessage(err)}`)
      return set({ step: 'failed', error: errorMessage(err), at: now().toISOString(), ...(to !== undefined ? { to } : {}), ...(tail ? { log: tail } : {}), ...(logFile !== undefined ? { logFile } : {}) })
    }
  }

  return {
    async read() {
      const branch = await source.branch?.()
      const running = await source.running()
      const name = await nameOf(running)
      return { from: source.from, ...(branch !== undefined ? { branch } : {}), running, ...(name !== undefined ? { name } : {}), state, ...(planned !== undefined ? { next: planned } : {}) }
    },
    check() {
      if (job || state.step === 'restarting') return Promise.resolve(state)
      looking ??= look().finally(() => {
        looking = undefined
      })
      return looking
    },
    changes: (from, to) => source.changes(from, to, CHANGES_MAX),
    async list() {
      const running = await source.running()
      const to = 'to' in state ? state.to : undefined
      const newest = await source.all().catch(() => undefined)
      const all = to !== undefined ? await source.all(running, to).catch(() => undefined) : newest
      const changes = to !== undefined ? await source.changes(running, to, LIST_MAX) : await source.recent(running, LIST_MAX)
      // What runs is the first of the last ones; with an update out, it is read on its own.
      const [said] = to !== undefined ? await source.recent(running, 1) : changes
      const page = await source.page(running).catch(() => undefined)
      return {
        running: { ...(said?.id === running ? said : { id: running }), ...(page !== undefined ? { url: page } : {}) },
        coming: to !== undefined,
        changes,
        ...(all !== undefined ? { all } : {}),
        ...(newest !== undefined ? { newest } : {}),
      }
    },
    update(how = {}) {
      job ??= run(how.auto === true).finally(() => {
        job = undefined
      })
      return job
    },
    async follow(branch) {
      if (!source.follow) throw new Error('An install from npm follows npm’s releases: it has no branch to pick.')
      if (job || state.step === 'restarting') throw new Error('An update is under way: pick the branch once it is done.')
      await source.follow(branch)
      // What was said of the branch followed before says nothing of this one.
      broken = undefined
      set({ step: 'idle' })
    },
    plan(next) {
      planned = next
    },
  }
}

/** The last lines of a log. */
async function logTail(file: string): Promise<string | undefined> {
  const text = await readFile(file, 'utf8').catch(() => '')
  const tail = text.trimEnd().split('\n').slice(-LOG_LINES).join('\n')
  return tail || undefined
}
