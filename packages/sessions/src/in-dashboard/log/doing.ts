import type { SessionEvent } from '../../log/session-event.js'

/** How long a line saying what a session is doing may be. */
const DOING_MAX = 140

/**
 * What a working session is doing, as its row of a list of subagents says it: the last thing it did (a
 * tool it used, with what) or said, on one line; the last tool it used; and how many calls it made so far.
 */
export interface SessionDoing {
  doing?: string
  /**
   * The call it is at, when a call is the last thing it did, in the parts its line in the chat is
   * said from: the tool, what it was given, and the agent's own few words for it.
   */
  step?: { label: string; detail?: string; summary?: string }
  /** Its agent provider, by id: whose words for its calls say its step. */
  driver?: string
  tool?: string
  calls: number
}

/** What a session's events say it is doing; none when they say no step and no word. */
export function doingOf(events: readonly SessionEvent[]): SessionDoing | undefined {
  let doing: string | undefined
  let step: SessionDoing['step']
  let tool: string | undefined
  let calls = 0
  for (const event of events) {
    if (event.kind !== 'driver') continue
    const driven = event.event
    const text = driven.type === 'action' ? (driven.detail !== undefined ? `${driven.label} ${driven.detail}` : driven.label) : driven.type === 'text' ? driven.text : undefined
    if (driven.type === 'action') {
      calls++
      tool = driven.label
      step = { label: driven.label, ...(driven.detail !== undefined ? { detail: driven.detail } : {}), ...(driven.summary !== undefined ? { summary: driven.summary } : {}) }
    }
    const flat = text?.replace(/\s+/g, ' ').trim()
    if (flat) {
      doing = flat.length > DOING_MAX ? flat.slice(0, DOING_MAX - 1) + '…' : flat
      // Words said after the call: they are the last thing it did.
      if (driven.type === 'text') step = undefined
    }
  }
  if (doing === undefined && calls === 0) return undefined
  return { ...(doing !== undefined ? { doing } : {}), ...(step !== undefined ? { step } : {}), ...(tool !== undefined ? { tool } : {}), calls }
}
