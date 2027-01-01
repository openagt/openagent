import { metaOf, type SessionMeta } from '../rows/row.js'
import { sessionsOf } from '../engine/sessions-of.js'
import type { ProjectRef } from '@openagt/plugins'
import type { AppContext, AppWatch } from '@openagt/ui/plugin'
import { NO_PROJECT } from './module-sessions.js'

/**
 * The pages are told at once when this computer's sessions change (`ui.watching`). Nothing tells
 * OpenAgent when one does: a session's process writes it as it goes. So while a page is open, the
 * sessions of each project, and the ones with no project, are read every second and compared by what
 * a list shows of them; at once after a call that may have started one there. No page open, nothing is read.
 */

/** How often the sessions are read while a page is open. */
const LOOK_EVERY_MS = 1_000
/** How often the projects are listed again meanwhile: a project added since is watched too. */
const PROJECTS_EVERY_MS = 30_000
/**
 * How long the sessions are still read after the last page closed: a page that reloads is back at
 * once, and finds what was last read of them.
 */
const LINGER_MS = 30_000

/** How far the context a session's conversation fills moves before a page is told: its first reading, then each step of this many tokens. */
const CONTEXT_STEP = 5_000

/**
 * What a list shows of a session, as one string to compare: what it is, how it stands, its name or its
 * wait for one, when it was last prompted, and how full its context is, by steps (the Context card's reading, which its agent
 * updates after each model call). A session's card is written at every step it takes, with a later time
 * and a higher cost, and none of that is a change a person waits on.
 */
function shownOf(session: SessionMeta): string {
  const context = session.contextTokens !== undefined ? Math.floor(session.contextTokens / CONTEXT_STEP) : undefined
  return JSON.stringify([session.id, session.status, session.title, session.naming, session.branch, session.pr?.number, session.promptedAt, session.endedAt, context])
}

/** One project's sessions, or the ones with no project, while they are watched. */
interface Watched {
  project: ProjectRef | undefined
  /** What a list showed of them at the last look; none before the first. */
  shown?: string
  timer?: ReturnType<typeof setTimeout>
  looking: boolean
}

/** The app as the watch works with it. */
type WatchedApp = Pick<AppContext, 'plugins' | 'projects' | 'changed'>

/** How often the watch does each thing; for tests. */
export interface WatchPace {
  lookEveryMs?: number
  projectsEveryMs?: number
  lingerMs?: number
}

export class SessionsWatch {
  /** What is watched, by project id ({@link NO_PROJECT} for the sessions with none). */
  private readonly watched = new Map<string, Watched>()
  /** How many ask for it now. */
  private asked = 0
  private listing: ReturnType<typeof setInterval> | undefined
  private lingering: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly pace: WatchPace = {}) {}

  /** Watch the sessions, telling `app` of each change, until the answer is stopped. */
  watching(app: WatchedApp): AppWatch {
    this.asked++
    clearTimeout(this.lingering)
    if (!this.listing) {
      this.listing = setInterval(() => void this.follow(app), this.pace.projectsEveryMs ?? PROJECTS_EVERY_MS)
      this.listing.unref()
      void this.follow(app)
    }
    let stopped = false
    return {
      look: projectId => {
        const one = this.watched.get(projectId)
        if (one && !one.looking) this.lookIn(app, projectId, one, 0)
      },
      stop: () => {
        if (stopped) return
        stopped = true
        if (--this.asked > 0) return
        this.lingering = setTimeout(() => this.end(), this.pace.lingerMs ?? LINGER_MS)
        this.lingering.unref()
      },
    }
  }

  /** Watch nothing more, at once. */
  end(): void {
    clearTimeout(this.lingering)
    clearInterval(this.listing)
    this.listing = undefined
    for (const { timer } of this.watched.values()) clearTimeout(timer)
    this.watched.clear()
  }

  /** Watch every project on the list, and none that left it. */
  private async follow(app: WatchedApp): Promise<void> {
    const projects = await app.projects().catch(() => undefined)
    if (projects === undefined || !this.listing) return
    const listed = new Map<string, ProjectRef | undefined>([...projects.map(project => [project.id, project] as const), [NO_PROJECT, undefined]])
    for (const [id, one] of this.watched) {
      if (listed.has(id) && listed.get(id)?.dir === one.project?.dir) continue
      clearTimeout(one.timer)
      this.watched.delete(id)
    }
    for (const [id, project] of listed) {
      if (this.watched.has(id)) continue
      const one: Watched = { project, looking: false }
      this.watched.set(id, one)
      this.lookIn(app, id, one, 0)
    }
  }

  private lookIn(app: WatchedApp, id: string, one: Watched, ms: number): void {
    clearTimeout(one.timer)
    one.timer = setTimeout(() => void this.look(app, id, one), ms)
    one.timer.unref()
  }

  private async look(app: WatchedApp, id: string, one: Watched): Promise<void> {
    one.looking = true
    const sessions = await sessionsOf(app.plugins).list(one.project).catch(() => undefined)
    one.looking = false
    if (this.watched.get(id) !== one) return
    this.lookIn(app, id, one, this.pace.lookEveryMs ?? LOOK_EVERY_MS)
    if (sessions === undefined) return
    const shown = sessions.map(metaOf).map(shownOf).join('\n')
    const before = one.shown
    one.shown = shown
    if (before !== undefined && before !== shown) app.changed({ kind: 'sessions', projectId: id })
  }
}
