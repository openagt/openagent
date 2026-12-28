import { appendFile, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { byField, byOf, contextPickOf, continuationPrompt, joinParts } from '@openagt/hooks'
import { promptSent } from './session-support.js'
import { isAgentImage } from './images.js'
import { isFileName } from './files.js'
import type { SteeredMessage } from './cli-session.js'
import type { ContextPick, DriverPromptOptions, DriverSession, DriverTurn, InboxLine, PromptLine, Question } from '@openagt/hooks'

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
  if (v['by'] !== undefined && byOf(v['by']) === undefined) return false
  if (v['kind'] === 'message') return typeof v['text'] === 'string' && (v['text'].trim() !== '' || goesWithSome(v)) && (v['publish'] === undefined || typeof v['publish'] === 'string') && (v['id'] === undefined || typeof v['id'] === 'string') && (v['images'] === undefined || (Array.isArray(v['images']) && v['images'].every(isAgentImage))) && (v['files'] === undefined || (Array.isArray(v['files']) && v['files'].every(isFileName))) && (v['options'] === undefined || (typeof v['options'] === 'object' && v['options'] !== null && !Array.isArray(v['options'])))
  if (v['kind'] === 'answer') return typeof v['question'] === 'string' && typeof v['answer'] === 'string'
  if (v['kind'] === 'cancel') return typeof v['id'] === 'string'
  if (v['kind'] === 'stop-task') return typeof v['task'] === 'string' && v['task'] !== ''
  return v['kind'] === 'now' && (v['id'] === undefined || typeof v['id'] === 'string')
}

/** Whether a message goes with an image or a file: one that does needs no words. */
function goesWithSome({ images, files }: Record<string, unknown>): boolean {
  return [images, files].some(names => Array.isArray(names) && names.length > 0)
}

/**
 * The prompts lines make once no turn runs: messages and answers, in order, less every message a
 * later line took back. Taking back, hurrying and stopping a task act on a turn that runs; with none, they are done.
 */
export function promptLines(lines: readonly InboxLine[]): PromptLine[] {
  const cancelled = new Set(lines.flatMap(line => (line.kind === 'cancel' ? [line.id] : [])))
  return lines.filter((line): line is PromptLine => line.kind === 'answer' || (line.kind === 'message' && (line.id === undefined || !cancelled.has(line.id))))
}

/**
 * What a message the person sent while a turn runs is sent as: their words and what the caller says
 * it goes with ({@link DriverPromptOptions.onInboxLine}), as the same message sent after the turn
 * would be; and the caller's parts of it apart, for the `steered` event to name.
 */
export async function steeredMessage(line: Extract<InboxLine, { kind: 'message' }>, sent: DriverPromptOptions): Promise<Pick<SteeredMessage, 'words' | 'attached' | 'attachedParts' | 'added'>> {
  const { attached: _attached, images: _images, files: _files, by: _by, ...rest } = sent
  const further: DriverPromptOptions = sent.onInboxLine ? await sent.onInboxLine(line, rest) : rest
  return { words: promptSent(line.text, { ...further, ...attachmentsOf(line) }), ...joinParts(further.attached), ...(further.added !== undefined ? { added: further.added } : {}) }
}

/** The images and the files an inbox line goes with, as a prompt's options name them: none for a line without. */
export function attachmentsOf(line: PromptLine): Pick<DriverPromptOptions, 'images' | 'files'> {
  return line.kind === 'message' ? attachments(line) : {}
}

/** Of what something goes with, the images and the files it names, each only when there is one: what a prompt's options, a line or a record carries. */
export function attachments(of: { images?: string[] | undefined; files?: string[] | undefined }): Pick<DriverPromptOptions, 'images' | 'files'> {
  return { ...(of.images !== undefined && of.images.length > 0 ? { images: of.images } : {}), ...(of.files !== undefined && of.files.length > 0 ? { files: of.files } : {}) }
}

/** The prompt one inbox line becomes. */
export function promptOf(line: PromptLine): string {
  return line.kind === 'message' ? line.text : continuationPrompt(line.question, line.answer)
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
  emit: (event: { type: 'question'; question: Question }) => void,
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
  // What was handed over with the prompt went with it alone: a line from the inbox carries none of it, but its own images, files and who sent it.
  const { attached: _attached, images: _images, files: _files, by: _by, ...rest } = opts
  let further: DriverPromptOptions = rest
  for (;;) {
    const [line, ...after] = promptLines(waiting)
    if (line === undefined) return last
    // The caller says what the line changes, for it and the lines after it, and what it hands over with this one line alone.
    const { attached, ...carried } = opts.onInboxLine ? await opts.onInboxLine(line, further) : further
    further = carried
    // Taken back while the caller read it: it goes no further.
    waiting = [...after, ...(await takeInbox(opts.inbox))]
    if (line.kind === 'message' && line.id !== undefined && waiting.some(other => other.kind === 'cancel' && other.id === line.id)) continue
    // Sent as one prompt alone: what comes meanwhile waits behind what waits already, and goes after it, in order.
    const { held, ...sent } = await session.prompt(promptOf(line), { ...further, ...(attached !== undefined ? { attached } : {}), resume: true, drain: false, ...attachmentsOf(line), ...byField(line.by) })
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

/**
 * The Context a message gives the session from it on (the session box's Context): how much
 * conversation it holds before its agent compacts it; none for a message that names none.
 */
export function givenContext(line: PromptLine): ContextPick | undefined {
  return line.kind === 'message' ? contextPickOf(line.options?.['agent-driver']?.context) : undefined
}

/** The model and the effort a session goes on with: each absent for its coding agent's own default. */
export interface AgentPick {
  model?: string
  effort?: string
}

/**
 * The model and the effort a message gives the session from it on (the session box's Model and
 * Effort): what its options name of them, none for a message that names neither. A model named
 * without an effort runs at its own default level; an effort named alone goes with the model in force.
 */
export function givenAgent(line: PromptLine): AgentPick | undefined {
  if (line.kind !== 'message') return undefined
  const slice = line.options?.['agent-driver']
  const model = named(slice?.model, MODEL_ID)
  const effort = named(slice?.effort, EFFORT)
  if (model === undefined && effort === undefined) return undefined
  return { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}

/**
 * The account a message moves the session to (the session box's Account), by its name on the
 * coding agent's list: none for a message that names none. The name only picks among the accounts
 * the session may use (`AccountRotation`): it goes on no command line.
 */
export function givenAccount(line: PromptLine): string | undefined {
  if (line.kind !== 'message') return undefined
  const account = line.options?.['agent-driver']?.account
  return typeof account === 'string' && account.trim() !== '' && account.length <= 200 ? account.trim() : undefined
}

/**
 * A model's id as the coding agents name them (`opus`, `claude-opus-5-5[1m]`, `gpt-6-sol`): what a
 * message names that is no such id is no pick. Whoever can write to a session's inbox can name one,
 * and it goes on the agent's command line.
 */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,99}$/

/** An effort's name, as the coding agents name them (`high`, `xhigh`, `extra-high`). */
const EFFORT = /^[a-z][a-z-]{0,29}$/

/** A word that names something of the shape `shape`. */
function named(value: unknown, shape: RegExp): string | undefined {
  return typeof value === 'string' && shape.test(value.trim()) ? value.trim() : undefined
}

/** What a session goes on with once it takes a pick: the model picked at the pick's effort, or the model in force at the effort picked. */
export function pickedFrom(inForce: AgentPick, pick: AgentPick): AgentPick {
  const model = pick.model ?? inForce.model
  return { ...(model !== undefined ? { model } : {}), ...(pick.effort !== undefined ? { effort: pick.effort } : {}) }
}
