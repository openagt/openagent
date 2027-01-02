import type { SessionEvent } from '../../../src/log/session-event.js'

// A session's subagents are the ones its agent provider started inside its session, with a tool of its
// own, known only from the session's log, by its `subagent` events. The chat's rows and the pane read them.

/**
 * A subagent the agent provider started inside its own session, with a tool of its own, folded out
 * of the session's events: one per `subagent` event id, as the newest of them says,
 * with how many calls it made and the last of them. It works in the session's own copy and has no
 * branch of its own.
 */
export interface CallSubagent {
  id: string
  /** The id of the call that started it, when it is not `id`. */
  call?: string
  /** How many tokens and tool calls it went through, as far as its agent provider says. */
  tokens?: number
  toolUses?: number
  /** `stopped`: its session's process ended while it worked, and it with it, or its ■ stopped it. */
  status: 'working' | 'ended' | 'failed' | 'stopped'
  /** What its ■ stops it by, once its agent provider named it; none where it cannot be stopped alone. */
  task?: string
  name?: string
  role?: string
  model?: string
  prompt?: string
  /** When its first event was written, and when the one that ended it was. */
  startedAt?: string
  endedAt?: string
  /** How many calls it made, and the tool of the last one, as its own events say. */
  calls: number
  tool?: string
}

/** An event of the agent's own doing: no subagent's, no count, no turn's end. */
export function isAgentsOwn(e: SessionEvent): boolean {
  if (e.kind !== 'driver') return false
  const event = e.event as { type: string; subagent?: string }
  return ['action', 'output', 'text', 'thought', 'thinking', 'partial'].includes(event.type) && event.subagent === undefined
}

/** The subagent of the agent provider's own whose step this is (a call, its answer, its words, a thought); none for any other event. */
function stepOfSubagent(e: SessionEvent): string | undefined {
  if (e.kind !== 'driver') return undefined
  const event = e.event
  return event.type === 'action' || event.type === 'output' || event.type === 'text' || event.type === 'thought' ? event.subagent : undefined
}

/**
 * The session's own subagents of its agent provider, in the order they were started. One still working
 * when the session's process ends (its `end`) ended with it: its agent provider tells of its end at its
 * call's answer and nowhere else, so without that a message that continues the session would make it
 * read as working again. A new prompt alone ends none: a subagent in the background goes on across them.
 */
export function callSubagents(events: readonly SessionEvent[]): CallSubagent[] {
  const byId = new Map<string, CallSubagent>()
  for (const e of events) {
    if (e.kind === 'end') {
      for (const [id, call] of byId) if (call.status === 'working') byId.set(id, { ...call, status: 'stopped', ...(e.at !== undefined ? { endedAt: e.at } : {}) })
    }
    if (e.kind !== 'driver') continue
    const event = e.event
    if (event.type === 'subagent') {
      const was = byId.get(event.id)
      const { type: _type, ...said } = event
      byId.set(event.id, {
        ...said,
        calls: was?.calls ?? 0,
        ...(was?.tool !== undefined ? { tool: was.tool } : {}),
        ...((was?.startedAt ?? e.at) !== undefined ? { startedAt: (was?.startedAt ?? e.at)! } : {}),
        ...(event.status !== 'working' && e.at !== undefined ? { endedAt: e.at } : {}),
      })
    } else if (event.type === 'action' && event.subagent !== undefined) {
      const subagent = byId.get(event.subagent)
      if (subagent) byId.set(event.subagent, { ...subagent, calls: subagent.calls + 1, tool: event.label })
    }
  }
  return [...byId.values()]
}

/**
 * The events the chat shows nothing for, because a subagent's row says them: each subagent's own
 * events, the call that started it and that call's answer (the `action` and `output` of the call
 * its event names), and what the subagent itself said and did, which is its transcript and no
 * step of the session's own.
 */
export function subagentEvents(events: readonly SessionEvent[]): Set<SessionEvent> {
  const calls = startingCalls(events)
  const hidden = new Set<SessionEvent>()
  for (const e of events) {
    if (e.kind !== 'driver') continue
    const event = e.event
    if (event.type === 'subagent' || stepOfSubagent(e) !== undefined) hidden.add(e)
    else if ((event.type === 'action' || event.type === 'output') && event.id !== undefined && calls.has(event.id)) hidden.add(e)
  }
  return hidden
}

/**
 * The calls that started the log's subagents (the agent's `action` of each): where a subagent's row
 * stands, they part the agent's steps before it from those after it.
 */
export function subagentStarts(events: readonly SessionEvent[]): Set<SessionEvent> {
  const calls = startingCalls(events)
  return new Set(events.filter(e => e.kind === 'driver' && e.event.type === 'action' && e.event.id !== undefined && calls.has(e.event.id)))
}

/** The ids of the calls that started the log's subagents: each one's `call`, else its own id. */
function startingCalls(events: readonly SessionEvent[]): Set<string> {
  return new Set(events.flatMap(e => (e.kind === 'driver' && e.event.type === 'subagent' ? [e.event.call ?? e.event.id] : [])))
}

/** What one subagent of the agent provider's own said and did: its transcript, as the session's events. */
export function subagentTranscript(events: readonly SessionEvent[], id: string): SessionEvent[] {
  return events.filter(e => stepOfSubagent(e) === id)
}

/** A subagent as its row shows it. The status is a session's word for it, so it reads as a session's does. */
export interface SubagentRow {
  /** Unique among the session's subagents. */
  key: string
  name: string
  model?: string
  status: string
  working: boolean
  startedAt: string
  endedAt?: string
  /** What it is on now and how many calls it made, while it works, when that is known. */
  tool?: string
  calls?: number
  /** How many tokens and tool calls it went through, as far as its agent provider says. */
  tokens?: number
  toolUses?: number
  prompt?: string
  call: CallSubagent
}

/** The parts of the pane's list, in their order: what failed, what works, what ended. */
export type ListPart = 'Failed' | 'Working' | 'Ended'

/** How many rows the pane's list holds before its ended ones fold into one line. */
export const FOLD_PAST = 8

/** Which rows stand in which part of the pane's list, by key, and whether its ended ones fold. */
export interface Arrangement {
  parts: { name: ListPart; keys: string[] }[]
  folds: boolean
}

/** The part of the pane's list each state stands in, a group's name and not the state's word: "Ended" holds done and stopped; any other state is at work. */
const PART_OF: Readonly<Partial<Record<string, ListPart>>> = { failed: 'Failed', done: 'Ended', stopped: 'Ended' }

/** Where a subagent's row stands. */
const partOf = (row: SubagentRow): ListPart => PART_OF[row.status] ?? 'Working'

const PARTS: readonly ListPart[] = ['Failed', 'Working', 'Ended']

/**
 * The pane's list of a session's subagents: each part that holds a row, in {@link PARTS}' order, its rows
 * in the order they started; past {@link FOLD_PAST} rows in all, the ended ones fold. A failed one
 * is never folded: its main agent goes on, but the person was not told.
 */
export function arrange(rows: readonly SubagentRow[]): Arrangement {
  const started = [...rows].sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0))
  const parts = PARTS.map(name => ({ name, keys: started.filter(row => partOf(row) === name).map(row => row.key) })).filter(part => part.keys.length > 0)
  return { parts, folds: rows.length > FOLD_PAST && parts.some(part => part.name === 'Ended') }
}

/**
 * A subagent of the agent provider's own as its row. One still working when the session is not is over
 * all the same — its process went with the session's — and reads as stopped.
 */
export function callRow(call: CallSubagent, sessionWorking: boolean, fallbackAt: string): SubagentRow {
  const working = call.status === 'working' && sessionWorking
  const status = call.status === 'failed' ? 'failed' : call.status === 'ended' ? 'done' : working ? 'running' : 'stopped'
  return {
    key: `call:${call.id}`,
    name: call.name ?? call.role ?? 'Subagent',
    ...(call.model !== undefined ? { model: call.model } : {}),
    status,
    working,
    startedAt: call.startedAt ?? fallbackAt,
    ...(call.endedAt !== undefined ? { endedAt: call.endedAt } : {}),
    ...(working && call.tool !== undefined ? { tool: call.tool } : {}),
    ...(working ? { calls: call.calls } : {}),
    ...(call.prompt !== undefined ? { prompt: call.prompt } : {}),
    ...(call.tokens !== undefined ? { tokens: call.tokens } : {}),
    ...(call.toolUses !== undefined ? { toolUses: call.toolUses } : {}),
    call,
  }
}

/** A session's subagents as their rows, in the order they were started. `working` is whether the session's own process works. */
export function subagentRows(events: readonly SessionEvent[], working: boolean): SubagentRow[] {
  const fallbackAt = events[0]?.at ?? new Date(0).toISOString()
  return callSubagents(events).map(call => callRow(call, working, fallbackAt))
}

/**
 * Where a log's subagents go, by index into it: the ones started with nothing between them are
 * one stretch, at the place of the first of it — before the first event written after it, or at
 * the log's end — so it reads as one line. One started after the agent said something is a stretch
 * of its own, after those words. `parts` says which events part what is before them from what is
 * after.
 */
export function subagentSteps(events: readonly SessionEvent[], rows: readonly SubagentRow[], parts: (e: SessionEvent) => boolean): Map<number, SubagentRow[]> {
  const stretchAt: number[] = []
  for (const e of events) stretchAt.push((stretchAt.at(-1) ?? 0) + (parts(e) ? 1 : 0))
  const place = (row: SubagentRow) => {
    const time = row.startedAt
    const when = Date.parse(time)
    const at = events.findIndex(e => e.at !== undefined && Date.parse(e.at) > when)
    const index = at === -1 ? events.length : at
    // The stretch it belongs to: the one the event before it is in.
    return { row, time, index, stretch: index > 0 ? stretchAt[index - 1]! : 0 }
  }
  const placed = rows
    .map(place)
    .sort((a, b) => a.index - b.index || (a.time < b.time ? -1 : 1))
  const steps = new Map<number, SubagentRow[]>()
  const firstOf = new Map<number, number>()
  for (const { row, index, stretch } of placed) {
    const at = firstOf.get(stretch) ?? index
    firstOf.set(stretch, at)
    steps.set(at, [...(steps.get(at) ?? []), row])
  }
  return steps
}

/** What a subagent of the agent provider's own sent when it ended: the last thing it said. */
export function subagentReport(events: readonly SessionEvent[], id: string): string | undefined {
  const said = subagentTranscript(events, id).flatMap(e => (e.kind === 'driver' && e.event.type === 'text' ? [e.event.text] : []))
  return said.at(-1)
}

/**
 * Whether the main agent is idle on its own subagents now: its live line shows no row while it
 * waits. The line under its prompt goes on counting the turn, which never ended.
 *
 * Our agent provider's turn stays open while its subagents work, the main agent blocked on its
 * subagent calls, so the wait is read off the events: it waits from a subagent's start, or from a
 * message it finished while one works. The last subagent's end ends the wait; with others still at
 * work, its next step of its own (a thought, a call that starts no subagent, words) does. A main
 * agent that goes on beside its subagents never waited.
 */
export function subagentWait(events: readonly SessionEvent[]): boolean {
  const open = new Set<string>()
  // The calls that started a subagent, and what they hand back, are known by their ids.
  const subagents = startingCalls(events)
  let waiting = false
  for (const e of events) {
    if (e.kind !== 'driver') continue
    const event = e.event as { type: string; id?: string; status?: string; subagent?: string }
    if (event.type === 'start') {
      open.clear()
      waiting = false
      continue
    }
    if (event.type === 'subagent' && event.id !== undefined) {
      if (event.status === 'working') {
        // A subagent just started; one already working only says how far it got.
        if (!open.has(event.id)) {
          open.add(event.id)
          waiting = true
        }
      } else {
        open.delete(event.id)
        // The last one's end ends the wait; with others still at work, its next step does.
        if (open.size === 0) waiting = false
      }
      continue
    }
    if (!isAgentsOwn(e)) continue
    // What starts a subagent, and what a subagent hands back, are no step of the main agent's own.
    if ((event.type === 'action' || event.type === 'output') && event.id !== undefined && subagents.has(event.id)) continue
    // Its message said and its subagents still at work: it waits on them.
    waiting = event.type === 'text' && open.size > 0
  }
  return waiting && open.size > 0
}
