import { appendFile, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { continuationPrompt } from '@openagt/hooks'
import { promptSent } from './session-support.js'
import { isImageName } from './images.js'
import type { DriverPromptOptions, DriverSession, DriverTurn, InboxLine, PromptLine, Question } from '@openagt/hooks'

type Message = Extract<InboxLine, { kind: 'message' }>

/**
 * The inbox: what reaches a running agent from outside, a file at a path the caller gives, one
 * JSON line per message or answer. Whoever shows the agent (a dashboard) appends lines. While a
 * turn runs, the driver reads them as they come (`cli-session.ts`) and hands each message to
 * the agent at once, which reads it between two of its steps, as Claude Code's own chat does; a
 * message sent for later, or one the agent could not take, waits for the turn's end. When a turn
 * ends, the driver sends what waits as the next prompts of the same session, in order, until the
 * file is empty. Then the prompt returns and the run ends: no process waits for a line that may
 * never come. A line written later is for a new run that resumes the session by its id.
 *
 * Taking the lines is rename-then-read: the file is moved aside in one step, so a line appended
 * meanwhile lands in a fresh file for the next take and none is lost or read twice.
 */


/** Append one line to an inbox, creating the file and its directory as needed. */
export async function appendInbox(path: string, line: InboxLine): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await appendFile(path, JSON.stringify(line) + '\n')
}

/** Take every line waiting in the inbox, in order, leaving the inbox empty; none when there is no inbox. */
export async function takeInbox(path: string): Promise<InboxLine[]> {
  const taking = `${path}.taking-${process.pid}-${Date.now()}`
  try {
    await rename(path, taking)
  } catch {
    return []
  }
  const raw = await readFile(taking, 'utf8').catch(() => '')
  await rm(taking, { force: true }).catch(() => {})
  const lines: InboxLine[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const parsed = JSON.parse(line) as InboxLine
      if (isInboxLine(parsed)) lines.push(parsed)
    } catch {
      // A torn line is skipped: a bad write must never end a run.
    }
  }
  return lines
}

function isInboxLine(value: unknown): value is InboxLine {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (v['kind'] === 'message') return typeof v['text'] === 'string' && v['text'].trim().length > 0 && (v['publish'] === undefined || typeof v['publish'] === 'string') && (v['id'] === undefined || typeof v['id'] === 'string') && (v['group'] === undefined || typeof v['group'] === 'string') && (v['parts'] === undefined || (Array.isArray(v['parts']) && v['parts'].every(isPart))) && (v['note'] === undefined || typeof v['note'] === 'string') && (v['images'] === undefined || (Array.isArray(v['images']) && v['images'].every(isImageName))) && (v['options'] === undefined || (typeof v['options'] === 'object' && v['options'] !== null && !Array.isArray(v['options'])))
  if (v['kind'] === 'answer') return typeof v['question'] === 'string' && typeof v['answer'] === 'string'
  if (v['kind'] === 'cancel') return typeof v['id'] === 'string'
  if (v['kind'] === 'stop-task') return typeof v['task'] === 'string' && v['task'] !== ''
  if (v['kind'] === 'drop') return typeof v['group'] === 'string' && Array.isArray(v['parts']) && v['parts'].every(key => typeof key === 'string')
  return v['kind'] === 'now' && (v['id'] === undefined || typeof v['id'] === 'string')
}

function isPart(value: unknown): boolean {
  const part = value as Record<string, unknown> | null
  return typeof part === 'object' && part !== null && typeof part['key'] === 'string' && typeof part['text'] === 'string'
}

/** A message said from its parts: each, then its note, after an empty line. */
function saidFromParts(message: Message & { parts: Message['parts'] & {} }): Message {
  return { ...message, text: [...message.parts.map(part => part.text), ...(message.note !== undefined ? [message.note] : [])].join('\n\n') }
}

/**
 * The message of a group still queued, `into`, with the next of its group, `line`, joined: the parts
 * it lacks taken in and its text said again from them; with no parts, the other's text after its own.
 */
export function joinQueued(into: Message, line: Message): Message {
  if (into.parts === undefined || line.parts === undefined) return { ...into, text: `${into.text}\n\n${line.text}` }
  const had = new Set(into.parts.map(part => part.key))
  return saidFromParts({ ...into, parts: [...into.parts, ...line.parts.filter(part => !had.has(part.key))] })
}

/** The message less its parts of `keys`, said again from the rest; none when no part is left. A message of no parts is kept whole. */
export function dropParts(message: Message, keys: readonly string[]): Message | undefined {
  if (message.parts === undefined) return message
  const parts = message.parts.filter(part => !keys.includes(part.key))
  if (parts.length === 0) return undefined
  return parts.length === message.parts.length ? message : saidFromParts({ ...message, parts })
}

/**
 * The prompts lines make once no turn runs: messages and answers, in order, less every message a
 * later line took back. Taking back, hurrying and stopping a task act on a turn that runs; with none, they are done.
 * Messages for later of one group are one, where the first of them is, as a turn's inbox reader keeps them; a `drop`
 * takes parts out of the one before it, and one left with none goes.
 */
export function promptLines(lines: readonly InboxLine[]): PromptLine[] {
  const cancelled = new Set(lines.flatMap(line => (line.kind === 'cancel' ? [line.id] : [])))
  let prompts: PromptLine[] = []
  for (const line of lines) {
    if (line.kind === 'drop') {
      prompts = prompts.flatMap(one => (one.kind === 'message' && one.group === line.group ? [dropParts(one, line.parts)].filter(kept => kept !== undefined) : [one]))
      continue
    }
    if (line.kind !== 'answer' && (line.kind !== 'message' || (line.id !== undefined && cancelled.has(line.id)))) continue
    const joins = line.kind === 'message' && line.later && line.group !== undefined ? prompts.findIndex(one => one.kind === 'message' && one.later && one.group === line.group) : -1
    const into = prompts[joins]
    if (line.kind === 'message' && into?.kind === 'message') prompts[joins] = joinQueued(into, line)
    else prompts.push(line)
  }
  return prompts
}

/**
 * What a message the person sent while a turn runs is sent as: their words and the sentence after
 * them the caller says it goes with ({@link DriverPromptOptions.onInboxLine}), as the same message
 * sent after the turn would be.
 */
export async function steeredWords(line: Extract<InboxLine, { kind: 'message' }>, sent: DriverPromptOptions): Promise<string> {
  const { attached: _attached, images: _images, ...rest } = sent
  const further = sent.onInboxLine ? await sent.onInboxLine(line, rest) : rest
  return promptSent(line.text, further)
}

/** The images an inbox line goes with, as a prompt's options name them: none for a line without. */
export function imagesOf(line: PromptLine): Pick<DriverPromptOptions, 'images'> {
  return line.kind === 'message' && line.images !== undefined && line.images.length > 0 ? { images: line.images } : {}
}

/** The prompt one inbox line becomes. */
export function promptOf(line: PromptLine): string {
  return line.kind === 'message' ? line.text : continuationPrompt(line.question, line.answer)
}

/**
 * A queued message of parts as it goes now: less the parts `partsGone` says no longer go, said again
 * in the log (`queued`); none, and said taken back (`unqueued`), when no part is left. A check that
 * fails keeps them all. Any other line goes as it is.
 */
export async function stillGoing<Line extends PromptLine>(line: Line, partsGone: DriverPromptOptions['partsGone'], emit: (event: { type: 'queued'; id: string; text: string } | { type: 'unqueued'; id: string }) => void): Promise<Line | undefined> {
  if (line.kind !== 'message' || line.parts === undefined || partsGone === undefined) return line
  const kept = dropParts(line, await partsGone(line).catch(() => []))
  if (kept === undefined) {
    if (line.id !== undefined) emit({ type: 'unqueued', id: line.id })
    return undefined
  }
  if (kept !== line && line.id !== undefined) emit({ type: 'queued', id: line.id, text: kept.text })
  return kept as Line
}

/**
 * The end of a turn, for every driver: the question the turn ended on, asked with the agent's own
 * tool or written in its message as the caller reads one (`questionIn`), is reported as an event,
 * and the inbox, when the prompt names one, is drained into further turns of the same session.
 * Resolves with the last turn.
 */
export async function finishTurn(
  session: DriverSession,
  turn: DriverTurn,
  opts: DriverPromptOptions,
  emit: (event: { type: 'question'; question: Question } | { type: 'queued'; id: string; text: string } | { type: 'unqueued'; id: string }) => void,
): Promise<DriverTurn> {
  const question = turn.question ?? opts.questionIn?.(turn.text)
  if (question) emit({ type: 'question', question })
  // A turn stopped on purpose goes no further: what reached it meanwhile is the person's to send again.
  if (!opts.inbox || turn.stopped || opts.drain === false) return turn
  // What waits, taken again before each prompt: a message taken back while the one before it ran is not sent.
  let waiting: InboxLine[] = [...(turn.held ?? []), ...(await takeInbox(opts.inbox))]
  // A message queued for later answers no question: while only those wait, they are put back for the run's process,
  // which keeps them for after the answer.
  if (question && promptLines(waiting).every(line => line.kind === 'message' && line.later)) {
    for (const line of waiting) await appendInbox(opts.inbox, line)
    const { held: _held, ...asked } = turn
    return asked
  }
  let last = turn
  // What was handed over with the prompt went with it alone: a line from the inbox carries none of it, but its own images.
  const { attached: _attached, images: _images, ...rest } = opts
  let further: DriverPromptOptions = rest
  for (;;) {
    const [next, ...after] = promptLines(waiting)
    if (next === undefined) return last
    // A queued message of parts goes with those that still go, asked just before: one with none left is not sent.
    const line = await stillGoing(next, opts.partsGone, emit)
    if (line === undefined) {
      waiting = [...after, ...(await takeInbox(opts.inbox))]
      continue
    }
    // The caller says what the line changes, for it and the lines after it, and what it hands over with this one line alone.
    const { attached, ...carried } = opts.onInboxLine ? await opts.onInboxLine(line, further) : further
    further = carried
    // Taken back while the caller read it: it goes no further.
    waiting = [...after, ...(await takeInbox(opts.inbox))]
    if (line.kind === 'message' && line.id !== undefined && waiting.some(other => other.kind === 'cancel' && other.id === line.id)) continue
    // Sent as one prompt alone: what comes meanwhile waits behind what waits already, and goes after it, in order.
    const { held, ...sent } = await session.prompt(promptOf(line), { ...further, ...(attached !== undefined ? { attached } : {}), resume: true, drain: false, ...imagesOf(line) })
    last = sent
    if (last.stopped) return last
    waiting = [...waiting, ...(held ?? []), ...(await takeInbox(opts.inbox))]
  }
}

/**
 * The repos a message gives the session, by their folders: the ones its options name (the session
 * box's Repos), which the run copies into the session's folder; the ones it has already add nothing.
 */
export function givenRepos(line: PromptLine): string[] {
  if (line.kind !== 'message') return []
  const repos = line.options?.['git-branches']?.repos
  return Array.isArray(repos) ? repos.flatMap(repo => (typeof repo?.from === 'string' && repo.from.trim() !== '' ? [repo.from] : [])) : []
}
