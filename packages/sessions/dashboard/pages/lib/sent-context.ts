import type { SessionEvent } from '../../../src/log/session-event.js'
import type { LogWindow } from '../../../src/log/log-window.js'
import { splitParts, type DriverEvent, type GivenItem, type ToldPart } from '@openagt/agent-driver/browser'
import { isPrompt } from '../../../src/browser.js'
import { isOpenAgentsPrompt } from './row-words.js'
import { fromScheduler } from './who-acted.js'

// What the agent was given with a message, as the line under the message says it ("Sent prompt", "Context changed"):
// all its context with the first message of the conversation, and with a later one only what is new.

/** What an agent's program said it loaded for its conversation. */
export type LoadedEvent = Extract<DriverEvent, { type: 'loaded' }>

/** What came, what is not as it was, and what went, each by its name; a thing that went is as it was. */
export interface Changed {
  added: GivenItem[]
  changed: GivenItem[]
  gone: GivenItem[]
}

/** How what an agent loaded differs from what it had the turn before. */
export interface ContextChange {
  /** The groups of what it was given in which something did, each by its label. */
  given: ({ label: string } & Changed)[]
  /** OpenAgent's words in its system prompt, when they changed: as they are now, empty when they went. */
  system?: string
}

/** The context a message's turn ran with. */
export interface MessageContext {
  /** The message is a conversation's first: the session's, or the one its agent started afresh with once it had lost that. */
  first: boolean
  /** All the agent loaded, with the first message of a conversation, or on the turn it first said so. */
  loaded?: LoadedEvent
  /** What changed since the turn before, when something did. */
  change?: ContextChange
}

/** What the agent was sent with a message. */
export interface SentPrompt extends Omit<MessageContext, 'first'> {
  /**
   * The message's text, as the agent was sent it, where the chat has more to say than its bubble does: with the first
   * message's whole context, and for the scheduler's message. An answer's sentence says no more than the box of its
   * question does (#2912).
   */
  words?: string
  /** What was put after the message's text, each part by who put it there. */
  injected: ToldPart[]
}

/**
 * The context of each prompt's turn. A prompt OpenAgent wrote itself (it restarted, a usage limit ended the turn) has no
 * row in the chat: what its agent loaded counts for the message whose work it goes on with. A turn that names another
 * conversation than the one before started afresh: what the agent has is all new to it, though the log says it again
 * only when it changed. `before`: the log the events are the end of, when they are not all of it.
 */
export function messageContexts(events: readonly SessionEvent[], before?: Pick<LogWindow, 'from' | 'earlier'>): ReadonlyMap<SessionEvent, MessageContext> {
  const contexts = new Map<SessionEvent, MessageContext>()
  const loadedIn = (e: SessionEvent): LoadedEvent | undefined => (e.kind === 'driver' && e.event.type === 'loaded' ? e.event : undefined)
  // What the agent had as the turn before ended, and what it last said it has.
  let had = before?.earlier.map(loadedIn).filter(loaded => loaded !== undefined).at(-1)
  let has = had
  let conversation = before?.earlier.flatMap(e => (e.kind === 'agent-provider-session' ? [e.agentProviderSessionId] : [])).at(-1)
  let prompt: SessionEvent | undefined
  /** The turn's own prompt is the message `prompt`, not one OpenAgent went on with after it. */
  let itsTurn = false
  let first = (before?.from ?? 0) === 0
  for (const e of events) {
    if (isPrompt(e)) itsTurn = !isOpenAgentsPrompt(e.event.prompt)
    if (isPrompt(e) && itsTurn) {
      prompt = e
      had = has
      contexts.set(e, { first })
      first = false
      continue
    }
    if (e.kind === 'agent-provider-session') {
      if (e.agentProviderSessionId !== conversation && prompt !== undefined && itsTurn) {
        had = undefined
        contexts.set(prompt, { first: true, ...(has !== undefined ? { loaded: has } : {}) })
      }
      conversation = e.agentProviderSessionId
      continue
    }
    const loaded = loadedIn(e)
    if (loaded === undefined) continue
    has = loaded
    if (prompt === undefined) continue
    const { first: isFirst } = contexts.get(prompt)!
    const change = had && contextChange(had, loaded)
    contexts.set(prompt, { first: isFirst, ...(had === undefined ? { loaded } : change ? { change } : {}) })
  }
  return contexts
}

/** What the chat opens of what the agent was sent with a message, as its event says, with the `context` of its turn; none for an event that is no message. */
export function sentPrompt(e: SessionEvent, context: MessageContext | undefined): SentPrompt | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered')) return undefined
  const event = e.event
  const text = event.type === 'start' ? event.prompt : event.text
  const { first, ...given }: MessageContext = context ?? { first: false }
  const injected = [...(event.attached !== undefined ? splitParts(event.attached, event.attachedParts) : []), ...(event.added !== undefined ? [{ text: event.added }] : [])]
  return { ...(fromScheduler(e) || given.loaded !== undefined || (first && injected.length > 0) ? { words: text } : {}), injected, ...given }
}

/**
 * How `now` differs from `was`; nothing when it does not. A text only one of them has (a file's, a server's
 * instructions, a skill's description) is one that was not read yet, and no change. Nor is what is under a thing (its
 * `items`: a skill's `SKILL.md`), or a text only named (`kept`): the agent has it only once it uses the thing.
 */
function contextChange(was: LoadedEvent, now: LoadedEvent): ContextChange | undefined {
  const labels = new Set([...now.given, ...was.given].map(group => group.label))
  const itemsOf = (loaded: LoadedEvent, label: string): readonly GivenItem[] => loaded.given.find(group => group.label === label)?.items ?? []
  const given = [...labels].map(label => ({ label, ...changed(itemsOf(was, label), itemsOf(now, label)) })).filter(({ added, changed, gone }) => added.length + changed.length + gone.length > 0)
  const system = (was.system ?? '') !== (now.system ?? '') ? (now.system ?? '') : undefined
  return given.length > 0 || system !== undefined ? { given, ...(system !== undefined ? { system } : {}) } : undefined
}

const sameItem = (a: GivenItem, b: GivenItem): boolean => a.note === b.note && (a.text === undefined || b.text === undefined || a.text === b.text)

function changed(was: readonly GivenItem[], now: readonly GivenItem[]): Changed {
  const before = new Map(was.map(item => [item.name, item]))
  const names = new Set(now.map(item => item.name))
  return {
    added: now.filter(item => !before.has(item.name)),
    changed: now.filter(item => before.has(item.name) && !sameItem(before.get(item.name)!, item)),
    gone: was.filter(item => !names.has(item.name)),
  }
}
