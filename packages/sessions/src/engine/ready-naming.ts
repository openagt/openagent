import { readPersonal } from './config.js'
import { agentProvider } from '../agents.js'
import { driverFor } from './runner.js'
import { namesNoWork, startNaming, titleOf, titlePrompt, type NamingSession } from './title.js'
import type { Driver, ReadyPrompt } from '@openagt/agent-driver'
import type { PackagePlugins } from '@openagt/plugins'

// A session's name, ready the moment the session is started: what keeps a session's row from waiting
// seconds for it, as Claude Code on the web has its name in about a second and a half.
//
// The name is a small model's answer (`title.ts`), and most of the time a fresh naming session
// takes is the agent provider's own start-up, not the model: Claude Code reads its settings and its
// login for about a second before it asks anything, Codex starts its server and opens a
// conversation for two. Measured on the same prompt: two seconds fresh, one ready (Claude Code);
// four fresh, two with the conversation open (Codex). So a long-lived process that starts sessions —
// the dashboard's — starts a naming session when a Start is near (the launcher opened, or its
// agent changed: {@link ReadyNaming.prepare}), and takes it for the session the moment the session is started.
//
// One waits per setup a session would name with: the agent provider and the person's setup parts that
// are off on this computer. A project like most shares the one. A session started with none waiting (a
// schedule's) is named the way it always was, by a session started then.
//
// A naming session's process is ended once it answered, and one that waited a while for a Start
// that never came is ended too. Neither is replaced: the next is started when the next Start is
// near. A process kept waiting for whatever session came next was a `claude -p` the dashboard always
// had, started anew each time the one before was ended — for a person who started nothing more.
//
// The launcher checks its picks again right after its own Start (it clears them), which read as
// a Start near: a fresh session was started beside the session that had just been named, and waited
// its five minutes for nobody. A check in the moments after a Start in the same project starts
// none ({@link READY_NAMING_QUIET_MS}); and a Start that comes while its session is still being
// started takes that one, rather than starting a second and leaving the first to wait.

/** How long a naming session waits for its session before its process is ended: a person who opened the launcher starts within a few minutes. */
export const READY_NAMING_MAX_WAIT_MS = 5 * 60_000

/**
 * How long after a Start in a project a check there starts no naming session: it is the
 * launcher's own check after its Start, not a person about to start another. One who does is
 * named all the same, by a session started then, a second slower.
 */
export const READY_NAMING_QUIET_MS = 30_000

/** How often the waiting sessions are looked over: ended when old, or forgotten when their process ended. */
const LOOK_OVER_EVERY_MS = 60_000

/**
 * The most naming sessions kept waiting at once: a few projects with setups of their own, each a
 * process holding a couple of hundred megabytes. The one waiting longest goes first.
 */
export const READY_NAMING_MAX_WAITING = 3

/** How long a name may take before the session goes on with none from here. */
const NAMING_TIMEOUT_MS = 60_000

/** The driver a session started in a project would name with, and what tells its setup apart from another's. */
export interface NamingSetup {
  key: string
  driver: Driver
}

/** The setup a session on the agent provider `driver` of `plugins` in `repo` names with: the project's setup parts. */
export async function namingSetup(plugins: PackagePlugins, repo: string, driver: string): Promise<NamingSetup> {
  const personal = await readPersonal(repo, () => {})
  return { key: JSON.stringify([driver, personal]), driver: driverFor(await agentProvider(plugins, driver), undefined, personal) }
}

interface Waiting {
  ready: ReadyPrompt
  naming: NamingSession
  since: number
}

export interface ReadyNamingDeps {
  /** What a session on `driver` in `repo` names with: {@link namingSetup}. */
  setup: (repo: string, driver: string) => Promise<NamingSetup>
  now?: () => number
  maxWaitMs?: number
  maxWaiting?: number
  quietMs?: number
}

/** The naming sessions a long-lived process keeps waiting, one per setup ({@link namingSetup}). */
export class ReadyNaming {
  private readonly waiting = new Map<string, Waiting>()
  /** Sessions being started, by setup: one start per setup at a time. */
  private readonly starting = new Map<string, Promise<void>>()
  /** When a session was last started in each project: a check soon after starts no session ({@link READY_NAMING_QUIET_MS}). */
  private readonly startedAt = new Map<string, number>()
  private readonly timer: ReturnType<typeof setInterval>
  private closed = false

  constructor(private readonly deps: ReadyNamingDeps) {
    this.timer = setInterval(() => this.lookOver(), LOOK_OVER_EVERY_MS)
    this.timer.unref()
  }

  /** Whether a session started with `prompt` is named here: not one whose prompt says nothing of the work, which is named from its report. */
  names(prompt: string): boolean {
    return !this.closed && !namesNoWork(prompt)
  }

  /** Have a naming session waiting for sessions of `driver` in `repo`, unless one waits already. Never throws. */
  async prepare(repo: string, driver: string): Promise<void> {
    const started = this.startedAt.get(repo)
    if (started !== undefined && this.now() - started < (this.deps.quietMs ?? READY_NAMING_QUIET_MS)) return
    const setup = await this.setupOf(repo, driver)
    if (setup) await this.keep(setup)
  }

  /**
   * The name of a session of `driver` started in `repo` with `prompt`: asked of the session waiting for
   * it, or of one started now when none waits, its process ended once it answered.
   * `undefined` when this session is not named here (a bare command, named from its report), when its
   * agent has no small model to name with, or one for each model its sessions are on, or when no name
   * came: the session asks for its name itself then, where it can have one.
   * Never throws.
   */
  async name(repo: string, prompt: string, driver: string, signal?: AbortSignal): Promise<string | undefined> {
    if (!this.names(prompt)) return undefined
    this.startedAt.set(repo, this.now())
    const setup = await this.setupOf(repo, driver)
    if (!setup) return undefined
    // A session still being started for this setup is the one waiting for this session: taken once it is.
    await this.starting.get(setup.key)?.catch(() => {})
    const taken = this.take(setup.key) ?? (await this.start(setup))
    if (!taken) return undefined
    const stop = () => taken.ready.cancel()
    signal?.addEventListener('abort', stop)
    const timer = setTimeout(stop, NAMING_TIMEOUT_MS)
    try {
      return titleOf((await taken.ready.prompt(titlePrompt(prompt))).text, prompt)
    } catch {
      return undefined
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      // Not waited on: the name is what the caller waits for.
      void this.end(taken)
    }
  }

  /** End every waiting session; none is started after. */
  async close(): Promise<void> {
    this.closed = true
    clearInterval(this.timer)
    await Promise.allSettled([...this.starting.values()])
    const all = [...this.waiting.values()]
    this.waiting.clear()
    await Promise.all(all.map(one => this.end(one)))
  }

  private async setupOf(repo: string, driver: string): Promise<NamingSetup | undefined> {
    const setup = await this.deps.setup(repo, driver).catch(() => undefined)
    // One session waits for whichever session is started next, so it cannot be on a model that depends on that one's.
    return typeof setup?.driver.namingModel === 'function' ? undefined : setup
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /** Whether a waiting session may still be asked: its process still waits for words, and it has not waited too long. */
  private fresh(one: Waiting): boolean {
    return one.ready.waiting && this.now() - one.since < (this.deps.maxWaitMs ?? READY_NAMING_MAX_WAIT_MS)
  }

  /** The waiting session of a setup, removed from the list: only one that is {@link fresh}. */
  private take(key: string): Waiting | undefined {
    const one = this.waiting.get(key)
    if (!one) return undefined
    this.waiting.delete(key)
    if (this.fresh(one)) return one
    void this.end(one)
    return undefined
  }

  /** Start a session for a setup and keep it waiting, unless one waits or is being started. */
  private keep(setup: NamingSetup): Promise<void> {
    if (this.closed || this.waiting.has(setup.key)) return Promise.resolve()
    const already = this.starting.get(setup.key)
    if (already) return already
    const started = this.start(setup)
      .then(one => {
        if (!one) return
        if (this.closed || this.waiting.has(setup.key)) return void this.end(one)
        if (this.waiting.size >= (this.deps.maxWaiting ?? READY_NAMING_MAX_WAITING)) {
          const [oldest] = [...this.waiting].sort(([, a], [, b]) => a.since - b.since)
          if (oldest) {
            this.waiting.delete(oldest[0])
            void this.end(oldest[1])
          }
        }
        this.waiting.set(setup.key, one)
      })
      .finally(() => this.starting.delete(setup.key))
    this.starting.set(setup.key, started)
    return started
  }

  /** A naming session started now (`title.ts`), its process waiting for words; none where the driver cannot start one ready. */
  private async start(setup: NamingSetup): Promise<Waiting | undefined> {
    const naming = await startNaming(setup.driver).catch(() => undefined)
    if (!naming) return undefined
    const ready = naming.session.ready?.(naming.on)
    if (!ready) {
      await naming.close()
      return undefined
    }
    return { ready, naming, since: this.now() }
  }

  private async end(one: Waiting): Promise<void> {
    one.ready.cancel()
    await one.naming.close()
  }

  /** End each waiting session that is too old, or whose process ended on its own. */
  private lookOver(): void {
    for (const [key, one] of [...this.waiting]) {
      if (this.fresh(one)) continue
      this.waiting.delete(key)
      void this.end(one)
    }
  }
}
