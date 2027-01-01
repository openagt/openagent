import type { SessionMeta, SessionMetaStatus } from '../rows/row.js'
import type { ProjectRef } from '@openagt/plugins'

// The "New activity" feed (#627): the cross-project stream of session lifecycle transitions that
// do NOT need the human — an agent started, an agent finished. A page reads it with
// `readActivity` (`@openagt/sessions/parts`): the notifications-browser plugin's opt-in kind, the counterpart to what
// waits on the person. Same shape and same "only genuinely new" diff as ui's `waiting.ts`, so the plugin
// folds it into a baseline on first look and then notifies once per transition — you hear an
// agent kick off and an agent land, nothing when the page opens.

/** How many recent agents per project to consider. Bounds the finished-set — older agents rolled off
 * long ago and were already baselined, so they never fire. A running agent is always newest (live
 * meta is prepended), so it is always in range. */
const RECENT_SESSIONS = 20

/**
 * One agent lifecycle event worth a passing mention. Two kinds: an agent `started` (entered
 * `running`) or `finished` (reached a terminal status). The card is not shown for these — they
 * only drive notifications — so the fields are just what a notification line needs.
 */
export interface Activity {
  projectId: string
  projectName: string
  /** The agent this is about. */
  sessionId: string
  /** `started` = the agent entered `running`; `finished` = it reached a terminal status. */
  kind: 'started' | 'finished'
  /** What the agent is building (its `intent`), for the notification body; may be absent. */
  title?: string
  /** The finished agent's terminal status (`finished` only), so a stop reads differently from a done. */
  status?: SessionMetaStatus
  /** When the agent last changed, ISO, for ordering and the baseline diff. */
  updatedAt?: string
}

/** What started or ended lately, newest first, and the projects that were read whole. */
export interface ActivityRead {
  items: Activity[]
  whole: string[]
}

/** Injectable seam so {@link buildActivity} is unit-testable off disk. */
export interface ActivityDeps {
  /** A project's sessions, live prepended to the archived history, newest-first. */
  readSessions: (project: ProjectRef) => Promise<SessionMeta[]>
}

/** Map one agent to its current activity item: `started` while running, or paused while OpenAgent restarts, else `finished`. */
function activityFor(project: ProjectRef, session: SessionMeta): Activity {
  const kind = session.status === 'running' || session.status === 'paused' ? 'started' : 'finished'
  return {
    projectId: project.id,
    projectName: project.name,
    sessionId: session.id,
    kind,
    ...(session.intent ? { title: session.intent } : {}),
    ...(kind === 'finished' ? { status: session.status } : {}),
    ...(session.updatedAt ? { updatedAt: session.updatedAt } : {}),
  }
}

/**
 * Build the cross-project activity feed: for each registered project's most recent agents, one
 * item per agent reflecting where it is now (`started` while it runs, `finished` once it lands),
 * newest first. Forgiving — a project whose agents cannot be read simply contributes nothing, and
 * comes back named as one that was *not* read whole (#1623), since "nothing happened there" and
 * "I could not look" are the same empty list to everyone but the notification watcher.
 *
 * The `started` and `finished` items for one agent are told apart by their kind, so a session that is
 * still going notifies once (started) and again when it lands (finished). An agent that
 * both starts and finishes between two polls is only ever seen terminal, so it notifies once
 * (finished) — one quick agent, one line.
 */
export async function buildActivity(
  projects: ProjectRef[],
  deps: ActivityDeps,
): Promise<ActivityRead> {
  const readSessions = deps.readSessions
  const items: Activity[] = []
  const whole: string[] = []
  for (const project of projects) {
    const read = await readSessions(project).catch(() => undefined)
    if (!read) continue
    whole.push(project.id)
    for (const session of read.slice(0, RECENT_SESSIONS)) items.push(activityFor(project, session))
  }
  items.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  return { items, whole }
}
