import { runnerMark, listSessions, type RecordDeps, type SessionCard } from '@openagt/sessions'
import { isTime } from './names.js'
import { automationOfPrompt, type Schedule } from './schedule.js'

/**
 * The sessions an automation has, read off the session records in the project's data, so
 * every process counts the same ones against an automation's cap and pace. A
 * record names only what its session was asked; which automation of the schedule that is, is decided
 * here when the records are counted: the automation the prompt names, else the prompt's first
 * word without its slash. A session a person started from a dashboard counts like a scheduled one.
 * Only runs `agent-runner` started, which carry its mark, are counted.
 *
 * A session an automation resumed counts for that automation too, from its resume on: its record keeps who resumed it
 * and when, and the automation counts the resume as its start.
 */

/**
 * The automation a session counts for, as the computer `host` counts; `undefined` for a session
 * `agent-runner` did not start, and for one whose prompt names no automation. A session of an automation
 * kept on a computer counts on that computer alone: another person may keep one of the same name,
 * and theirs is another automation.
 */
export function automationOfSession(card: SessionCard, schedule: Schedule, host: string): string | undefined {
  const mark = runnerMark(card)
  if (!mark || card.intent === undefined) return undefined
  const automation = automationOfPrompt(card.intent, schedule)
  if (automation === undefined) return undefined
  const own = schedule.automations.some(c => c.name === automation && c.text !== undefined)
  return own && mark.host !== host ? undefined : automation
}

/** The automation that last resumed a session, and when, as the computer `host` counts: only its own sessions are resumed here. */
function resumedBy(card: SessionCard, host: string): { by: string; at: string } | undefined {
  const mark = runnerMark(card)
  return mark?.host === host && mark.resumed !== undefined && isTime(mark.resumed.at) ? mark.resumed : undefined
}

/** When a session started for an automation, as `host` counts: its own start for the automation it was started for, its last resume for the automation that resumed it; nothing for any other automation. */
function startFor(card: SessionCard, automation: string, schedule: Schedule, host: string): string | undefined {
  const resumed = resumedBy(card, host)
  if (resumed?.by === automation) return resumed.at
  return automationOfSession(card, schedule, host) === automation && isTime(card.startedAt) ? card.startedAt : undefined
}

/**
 * When one automation last started, whatever became of the session; nothing when it never did. A
 * scheduled session's start is when its automation was asked about, before its check ran: the tick gives
 * the session that moment as its start. A record whose start is not a time is not counted.
 */
export async function lastStart(repo: string, automation: string, schedule: Schedule, host: string, deps: RecordDeps = {}): Promise<string | undefined> {
  const cards = await listSessions(repo, {}, deps)
  let latest: string | undefined
  for (const card of cards) {
    const at = startFor(card, automation, schedule, host)
    if (at !== undefined && (latest === undefined || at > latest)) latest = at
  }
  return latest
}

/** An automation's last session, as a dashboard lists it: which session, when it started, and whether it failed. */
export interface LastSession {
  id: string
  /** When the session started, ISO. */
  at: string
  /** Whether the session ended `failed`. */
  failed?: true
  /** Whether the session is still going: its record says `running`. */
  running?: true
}

/**
 * Each automation's last session: the latest session it has, by its start, whatever became of it. It says
 * `failed` only when that session ended `failed`: one still going, ended well, stopped by a person or
 * waiting for an answer does not, so a later session takes a failure's place. One still going says
 * `running`. Counted like the starts.
 */
export async function lastSessions(repo: string, schedule: Schedule, host: string, deps: RecordDeps = {}): Promise<Record<string, LastSession>> {
  const latest = new Map<string, LastSession>()
  for (const card of await listSessions(repo, {}, deps)) {
    for (const automation of new Set([automationOfSession(card, schedule, host), resumedBy(card, host)?.by])) {
      const at = automation === undefined ? undefined : startFor(card, automation, schedule, host)
      if (automation === undefined || at === undefined) continue
      const known = latest.get(automation)
      if (!known || at > known.at) latest.set(automation, { id: card.id, at, ...(card.status === 'failed' ? { failed: true as const } : {}), ...(card.status === 'running' ? { running: true as const } : {}) })
    }
  }
  return Object.fromEntries(latest)
}

/** The sessions of one automation still in flight: one paused while OpenAgent restarts too, which goes on once it is back (#2452). */
export async function inFlight(repo: string, automation: string, schedule: Schedule, host: string, deps: RecordDeps = {}): Promise<SessionCard[]> {
  const cards = await listSessions(repo, {}, deps)
  return cards.filter(card => (card.status === 'running' || card.status === 'paused') && (automationOfSession(card, schedule, host) === automation || resumedBy(card, host)?.by === automation))
}
