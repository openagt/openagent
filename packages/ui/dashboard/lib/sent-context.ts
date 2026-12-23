import { splitParts, type DriverEvent, type RunEvent, type ToldPart } from '@openagt/hooks'
import { isPrompt, type LogWindow } from '../../src/client.js'
import { isOpenAgentsPrompt } from './row-words.js'
import { fromScheduler } from './who-acted.js'

// What the agent was given with a message, as the line under the message says it ("Sent prompt", "Context changed"):
// all its context with the first message of the conversation, and with a later one only what is new.

/** What an agent's program said it loaded for its conversation. */
export type LoadedEvent = Extract<DriverEvent, { type: 'loaded' }>

/** What came, what is not as it was, and what went, each by its name; a thing that went is as it was. */
export interface Changed<Thing> {
  added: Thing[]
  changed: Thing[]
  gone: Thing[]
}

/** How what an agent loaded differs from what it had the turn before. */
export interface ContextChange {
  files: Changed<LoadedEvent['files'][number]>
  servers: Changed<LoadedEvent['servers'][number]>
  skills: Changed<LoadedEvent['skills'][number]>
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
export function messageContexts(events: readonly RunEvent[], before?: Pick<LogWindow, 'from' | 'earlier'>): ReadonlyMap<RunEvent, MessageContext> {
  const contexts = new Map<RunEvent, MessageContext>()
  const loadedIn = (e: RunEvent): LoadedEvent | undefined => (e.kind === 'driver' && e.event.type === 'loaded' ? e.event : undefined)
  // What the agent had as the turn before ended, and what it last said it has.
  let had = before?.earlier.map(loadedIn).filter(loaded => loaded !== undefined).at(-1)
  let has = had
  let conversation = before?.earlier.flatMap(e => (e.kind === 'session-update' ? [e.sessionId] : [])).at(-1)
  let prompt: RunEvent | undefined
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
    if (e.kind === 'session-update') {
      if (e.sessionId !== conversation && prompt !== undefined && itsTurn) {
        had = undefined
        contexts.set(prompt, { first: true, ...(has !== undefined ? { loaded: has } : {}) })
      }
      conversation = e.sessionId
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
export function sentPrompt(e: RunEvent, context: MessageContext | undefined): SentPrompt | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered')) return undefined
  const event = e.event
  const text = event.type === 'start' ? event.prompt : event.text
  const { first, ...given }: MessageContext = context ?? { first: false }
  const injected = [...(event.attached !== undefined ? splitParts(event.attached, event.attachedParts) : []), ...(event.added !== undefined ? [{ text: event.added }] : [])]
  return { ...(fromScheduler(e) || given.loaded !== undefined || (first && injected.length > 0) ? { words: text } : {}), injected, ...given }
}

/**
 * How `now` differs from `was`; nothing when it does not. A text only one of them has (a file's, a server's
 * instructions, a skill's description) is one that was not read yet, and no change. Nor is a `SKILL.md` that says something
 * else (a skill's `file`): the agent has it only once it uses the skill.
 */
function contextChange(was: LoadedEvent, now: LoadedEvent): ContextChange | undefined {
  const files = changed(was.files, now.files, file => file.path, (a, b) => a.only?.join('\n') === b.only?.join('\n') && sameText(a.text, b.text))
  const servers = changed(was.servers, now.servers, server => server.name, (a, b) => a.without === b.without && sameText(a.instructions, b.instructions))
  const skills = changed(was.skills, now.skills, skill => skill.name, (a, b) => sameText(a.description, b.description))
  const system = (was.system ?? '') !== (now.system ?? '') ? (now.system ?? '') : undefined
  const any = system !== undefined || [files, servers, skills].some(({ added, changed, gone }) => added.length + changed.length + gone.length > 0)
  return any ? { files, servers, skills, ...(system !== undefined ? { system } : {}) } : undefined
}

const sameText = (a: string | undefined, b: string | undefined): boolean => a === undefined || b === undefined || a === b

function changed<Thing>(was: readonly Thing[], now: readonly Thing[], nameOf: (thing: Thing) => string, same: (a: Thing, b: Thing) => boolean): Changed<Thing> {
  const before = new Map(was.map(thing => [nameOf(thing), thing]))
  const names = new Set(now.map(nameOf))
  return {
    added: now.filter(thing => !before.has(nameOf(thing))),
    changed: now.filter(thing => before.has(nameOf(thing)) && !same(before.get(nameOf(thing))!, thing)),
    gone: was.filter(thing => !names.has(nameOf(thing))),
  }
}
