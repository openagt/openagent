import { basename } from 'node:path'
import { metaOf, type AgentMeta } from '../store/index.js'
import { contextHost } from '../dashboard-rpc/context.js'
import { somethingChanged } from './kept-reads.js'

/**
 * Who is told at once when this computer's runs of a project change: a page that lists them
 * (`/_rpc/changes`). Nothing tells OpenAgent when a run changes: a run's process writes it as it
 * goes. So while someone listens, this computer's host is asked for the project's runs every
 * second, and they are compared by what a list shows of a run; at once when a run was just
 * started here ({@link RunsWatch.poke}). Nobody listening, nothing is read.
 */

/** Where a project's runs are read, by its folder. */
export interface RunsWatchSource {
  runs(cwd: string): Promise<readonly AgentMeta[]>
}

/** How often the runs are read while someone listens. */
const LOOK_EVERY_MS = 1_000
/**
 * How long a project is still read after its last listener left: a page that reloads listens again
 * at once, and finds what was last read of it.
 */
const LINGER_MS = 30_000

/** How far the context a run's conversation fills moves before a page is told: its first reading, then each step of this many tokens. */
const CONTEXT_STEP = 5_000

/**
 * What a list shows of a run, as one string to compare: what it is, how it stands, its name or its
 * wait for one, when it was last prompted, and how full its context is, by steps (the Context card's reading, which its agent
 * updates after each model call). A run's card is written at every step it takes, with a later time
 * and a higher cost, and none of that is a change a person waits on.
 */
function shownOf(run: AgentMeta): string {
  const context = run.contextTokens !== undefined ? Math.floor(run.contextTokens / CONTEXT_STEP) : undefined
  return JSON.stringify([run.id, run.status, run.title, run.naming, run.branch, run.pr?.number, run.promptedAt, run.endedAt, context])
}

/** One project's watch, while someone listens. */
interface Watched {
  listeners: Set<() => void>
  /** Until when it is read with nobody listening. */
  lingers: number
  /** What a list showed of the runs at the last look; none before the first. */
  shown?: string
  timer?: ReturnType<typeof setTimeout>
  looking: boolean
}

export class RunsWatch {
  private readonly watched = new Map<string, Watched>()

  constructor(
    private readonly source: RunsWatchSource,
    private readonly now: () => number = Date.now,
    private readonly everyMs = LOOK_EVERY_MS,
  ) {}

  /** Tell `changed` each time the project's runs here change, until the answer is called. */
  follow(cwd: string, changed: () => void): () => void {
    let watched = this.watched.get(cwd)
    if (!watched) {
      this.watched.set(cwd, (watched = { listeners: new Set(), lingers: 0, looking: false }))
      this.lookIn(watched, cwd, 0)
    }
    // Its own entry, so one listener given twice is told twice and stopped once each.
    const listener = (): void => changed()
    const held = watched
    held.listeners.add(listener)
    return () => {
      held.listeners.delete(listener)
      if (held.listeners.size === 0) held.lingers = this.now() + LINGER_MS
    }
  }

  /** A run of the project was just started here: its runs are read again now. */
  poke(cwd: string): void {
    const watched = this.watched.get(cwd)
    if (watched && !watched.looking) this.lookIn(watched, cwd, 0)
  }

  private lookIn(watched: Watched, cwd: string, ms: number): void {
    clearTimeout(watched.timer)
    watched.timer = setTimeout(() => void this.look(cwd, watched), ms)
    watched.timer.unref?.()
  }

  private async look(cwd: string, watched: Watched): Promise<void> {
    if (watched.listeners.size === 0 && this.now() >= watched.lingers) {
      this.watched.delete(cwd)
      return
    }
    watched.looking = true
    try {
      const runs = await this.source.runs(cwd).catch(() => undefined)
      if (runs === undefined) return
      const shown = runs.map(shownOf).join('\n')
      const before = watched.shown
      watched.shown = shown
      if (before === undefined || before === shown) return
      // What a page reads on it is answered as the runs stand now: a run that ended naming its pull request waits on the person at once (kept-reads.ts).
      somethingChanged()
      for (const listener of [...watched.listeners]) listener()
    } finally {
      watched.looking = false
      this.lookIn(watched, cwd, this.everyMs)
    }
  }
}

/** This computer's own runs, watched for whoever listens: its host is asked of the folder's runs (a project's, or the sessions home's). */
export const ownRunsWatch = new RunsWatch({
  runs: async cwd => {
    const host = contextHost()
    return (await host.list({ id: basename(cwd), name: basename(cwd), dir: cwd })).map(run => metaOf(run, host.id))
  },
})
