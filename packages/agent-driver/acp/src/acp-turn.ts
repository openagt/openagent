import { existsSync, readFileSync } from 'node:fs'
import { callArgument, cutOutput, imageFile, imageMediaType, oneLine, type AccountReading, type AgentCliParser, type BackgroundTask, type CliIo, type DriverEvent, type DriverTurn, type DriverUsage, type FileChange, type SeenImage, type SteeredMessage } from '@openagt/agent-driver'
import type { AcpAgent, AcpCall, ChildUpdate } from './acp-agent.js'
import { lineChanges } from './line-changes.js'
import { object, RpcClient, text, type Incoming, type Json, type RpcError } from './rpc.js'

// One turn of an agent that speaks ACP (the Agent Client Protocol, JSON-RPC over stdio), talked to
// and read: the requests that open the conversation and send the prompt, and what the agent sends
// back, turned into the driver's events and the turn they add up to. The process it runs in, and
// which conversation a turn continues, are the session's (`acp.ts`).

/** The one turn an {@link AcpTurnParser} asks for. */
export interface AcpTurnRequest {
  text: string
  /** The images the prompt goes with, by their names in this computer's image store. */
  images?: readonly string[]
  cwd: string
  /** The framing, given to a fresh conversation before its first prompt. */
  framing?: string
  /** The model and the effort, by the values the agent's own options take. */
  model?: string
  effort?: string
  /** The conversation to continue; without it, a fresh one starts. */
  resumeId?: string
  /** It only answers in words: a tool it asks for is refused, and its conversation is deleted once it answered. */
  noTools?: boolean
}

/** How long the parser waits on work left in the background; shorter in tests. */
export interface BackgroundWaits {
  /** The most the agent may stay idle on it: as long as the other drivers let their agents. */
  waitMs?: number
  /** How often a command's process is looked at. */
  lookMs?: number
}

export const BACKGROUND_WAIT_MS = 30 * 60_000
const LOOK_MS = 500

/**
 * How recently work must have ended, as a turn ends, for its result to be unread still: the agent
 * reads what came while it worked, but for what came as it was finishing.
 */
const JUST_ENDED_MS = 1_000

/** What the agent answers {@link BACKGROUND_OVER} with when it has nothing to add: said to nobody, and its message before stays its answer. */
const ANSWERED = '[answered]'

/**
 * What the agent is sent once work it left in the background is over. The agent wakes on that
 * work's result by itself, in a turn no message of the protocol says the end of: this prompt joins
 * that turn, and its answer is the end. The agent may have answered already as it reads this.
 */
export const BACKGROUND_OVER = `Work you left in the background has ended, and its result is in this conversation. Go on with it. If you have answered on it already and have nothing more to do, reply with ${ANSWERED} alone.`

/** ACP's error for a request the agent needs a login for. */
const AUTH_REQUIRED = -32000
const NOT_ANSWERED: RpcError = { code: -32601, message: 'agent-driver answers no such request' }

/** A message or a thought being written: its pieces come one by one, and nothing says the last. */
interface Writing {
  kind: 'text' | 'thought'
  id: string | undefined
  text: string
}

/** A tool call under way, and where it stands in the chat. */
interface OpenCall extends AcpCall {
  /** Its `action` was said. */
  said?: true
  /** The subagent it started is known. */
  startedChild?: true
}

/** One of the sessions of a turn: the agent's own, or a subagent's. */
interface Thread {
  writing?: Writing
  readonly calls: Map<string, OpenCall>
}

/** A subagent: its own session, and its row in the chat as last said. */
interface Child extends Thread {
  row?: Extract<DriverEvent, { type: 'subagent' }>
}

/** Work the agent's turn may end before. */
interface Work {
  task: BackgroundTask
  /** Watched for its end; none for a subagent, whose end is said. */
  pid?: number
}

/** How a select option of the session is found: by what ACP says it is for, as its id is the agent's own. */
const MODEL = 'model'
const EFFORT = 'thought_level'

/** One option of a session, such as its model: what it is now, and what it can be. */
export function sessionOption(result: Json, category: string): { id: string; value: string | undefined; choices: { value: string; name: string }[] } | undefined {
  const options = Array.isArray(result['configOptions']) ? result['configOptions'].map(object) : []
  const option = options.find(one => one['category'] === category)
  const id = text(option?.['id'])
  if (option === undefined || id === undefined) return undefined
  const given = (Array.isArray(option['options']) ? option['options'].map(object) : []).flatMap(one => (Array.isArray(one['options']) ? one['options'].map(object) : [one]))
  const choices = given.flatMap(one => {
    const value = text(one['value'])
    return value !== undefined ? [{ value, name: text(one['name']) ?? value }] : []
  })
  return { id, value: text(option['currentValue']), choices }
}

/** One option of a session, as {@link sessionOption} reads it. */
type SessionOption = NonNullable<ReturnType<typeof sessionOption>>

/** Whether the agent can delete a conversation, by its answer to `initialize`. */
export const deletesSessions = (able: Json): boolean => object(object(able['agentCapabilities'])['sessionCapabilities'])['delete'] !== undefined

/**
 * The model a fresh conversation runs on where none is picked: the agent's own, but for one that may
 * learn from what is sent to it ({@link AcpAgent.mayTrain}), in whose place the first that does not is
 * taken, of the same provider where it has one. Only such models there, it stays the agent's own.
 */
export function startingModel(agent: Pick<AcpAgent, 'mayTrain'>, { value, choices }: Pick<SessionOption, 'value' | 'choices'>): string | undefined {
  if (value === undefined || !agent.mayTrain?.(value)) return value
  const others = choices.map(choice => choice.value).filter(other => !agent.mayTrain!(other))
  const provider = value.slice(0, value.indexOf('/') + 1)
  return others.find(other => other.startsWith(provider)) ?? others[0] ?? value
}

export const modelOption = (result: Json) => sessionOption(result, MODEL)
export const effortOption = (result: Json) => sessionOption(result, EFFORT)

/** The choice of an effort option that leaves the effort to the model: no level of its own. */
export const DEFAULT_EFFORT = 'default'

/** Why the agent refused, in words a person acts on. */
export function refusal(agent: Pick<AcpAgent, 'label' | 'signIn'>, { code, message }: RpcError): string {
  return code === AUTH_REQUIRED ? `${agent.label} has no login for this model: ${agent.signIn}` : message
}

/** What opens every connection: who this client is, and what it takes of the agent. It reads and writes no file and runs no command for it: the agent does, itself. */
export function initializeParams(agent: AcpAgent): Json {
  return { protocolVersion: 1, clientInfo: { name: 'agent-driver', version: '1' }, clientCapabilities: agent.clientMeta !== undefined ? { _meta: agent.clientMeta } : {} }
}

/** A prompt as ACP takes it: the framing first, marked as the agent's alone to read, then the words and the images. An image no longer kept here is said in words, so the message still goes. */
export function promptBlocks(words: string, images: readonly string[] = [], framing?: string): Json[] {
  const pictures = images.map((name): Json => {
    const path = imageFile(name)
    return existsSync(path) ? { type: 'image', mimeType: imageMediaType(name), data: readFileSync(path).toString('base64') } : { type: 'text', text: '(An image sent with this message is no longer on this computer.)' }
  })
  return [
    ...(framing !== undefined ? [{ type: 'text', text: framing, annotations: { audience: ['assistant'] } }] : []),
    ...(words !== '' || pictures.length === 0 ? [{ type: 'text', text: words }] : []),
    ...pictures,
  ]
}

/** Whether a process of this computer still runs. One of another user's does, though it takes no signal. */
function runs(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Talks to an ACP agent for one turn, and reads what it sends back:
 * ```
 * → initialize                     ← what the agent can do
 * → session/new | session/resume   ← the session's id, and its options: the model, the effort
 * → session/set_config_option      ← the options as they are then (only for one picked)
 * → session/prompt                 ← session/update, many: pieces of messages, tool calls, usage
 *                                  ← the answer to session/prompt: the turn is over
 * ```
 * Closing stdin ends the agent, so it is closed only once the turn is over, or a request refused; for a
 * turn with no tools, once its conversation is deleted (`session/delete`).
 *
 * The turn may end while work goes on in the background, a subagent or a command. The agent wakes
 * by itself on its result, which {@link BACKGROUND_OVER} joins; the session goes on until nothing
 * it left runs any more.
 */
export class AcpTurnParser implements AgentCliParser {
  private io: CliIo | undefined
  private readonly rpc: RpcClient
  private sessionId: string | undefined
  /** The agent takes a message while it works (`_session/steering`, which ACP is to have). */
  private steers = false
  /** The agent can delete a conversation. */
  private deletes = false
  private readonly own: Thread = { calls: new Map() }
  private readonly children = new Map<string, Child>()
  private answer = ''
  private usage: DriverUsage | undefined
  private failed: string | undefined
  /** Its account's usage limit is what stopped it. */
  private limit: Pick<AccountReading, 'resetsAt'> | undefined
  /** The model it runs on. */
  private model: string | undefined
  private ended = false
  private stopping = false
  private interrupted = false
  /** The prompt was answered and work goes on in the background. */
  private idle = false
  private saidWaits: string | undefined
  private readonly work = new Map<string, Work>()
  private workEndedAt = -Infinity
  private waitTimer: ReturnType<typeof setTimeout> | undefined
  private lookTimer: ReturnType<typeof setInterval> | undefined
  /** Events no line of the agent's made, said with its next line. */
  private unsaid: DriverEvent[] = []
  private readonly waitMs: number
  private readonly lookMs: number

  constructor(
    private readonly agent: AcpAgent,
    private readonly turn: AcpTurnRequest,
    waits: BackgroundWaits = {},
  ) {
    this.waitMs = waits.waitMs ?? BACKGROUND_WAIT_MS
    this.lookMs = waits.lookMs ?? LOOK_MS
    this.rpc = new RpcClient(line => this.io?.write(line))
  }

  /** The conversation it continues. */
  get resumeId(): string | undefined {
    return this.turn.resumeId
  }

  converse(io: CliIo): void {
    this.io = io
    this.request('initialize', initializeParams(this.agent), able => {
      this.steers = object(object(able['_meta'])['steering'])['supported'] === true
      this.deletes = deletesSessions(able)
      const where = { cwd: this.turn.cwd, mcpServers: [] }
      const { resumeId } = this.turn
      if (resumeId !== undefined) this.request('session/resume', { sessionId: resumeId, ...where }, result => this.onSession(resumeId, result))
      else this.request('session/new', where, result => this.onSession(text(result['sessionId']), result))
      return []
    })
  }

  push(line: string): DriverEvent[] {
    const before = this.unsaid
    this.unsaid = []
    const events = this.rpc.read(line, message => this.onIncoming(message))
    const after = this.unsaid
    this.unsaid = []
    return [...before, ...events, ...after]
  }

  /** Hand the agent a message while it works, to be read at its next step; idle on its background work, it is a prompt, which wakes it. */
  steer(message: SteeredMessage): boolean {
    if (this.ended || this.stopping || this.sessionId === undefined) return false
    const { words, images, ...said } = message
    const steered: DriverEvent = { type: 'steered', ...said, ...(images !== undefined && images.length > 0 ? { images } : {}) }
    const prompt = promptBlocks(words, images)
    if (this.idle) {
      this.unsaid.push(steered)
      this.join(prompt)
      return true
    }
    if (!this.steers) return false
    // Not taken (its turn ended meanwhile), it waits for the turn's end with the rest.
    this.rpc.request('_session/steering', { sessionId: this.sessionId, prompt }, result => (result['outcome'] === 'injected' ? [steered] : []), () => [])
    return true
  }

  stop(): boolean {
    if (this.ended || this.sessionId === undefined) return false
    this.stopping = true
    if (this.idle) {
      this.interrupted = true
      this.end()
      return true
    }
    this.rpc.notify('session/cancel', { sessionId: this.sessionId })
    return true
  }

  over(): void {
    this.unwatch()
  }

  /** What the agent and its subagents run now and have not finished: each command as it was written, and each subagent by its name. */
  running(): string[] {
    const commands = [this.own, ...this.children.values()].flatMap(({ calls }) => [...calls.values()]).flatMap(call => (call.said && text(call.input['command']) !== undefined ? [call.input['command'] as string] : []))
    return [...commands, ...[...this.work.values()].map(({ task }) => task.command ?? (task.description !== undefined ? `the sub agent ${task.description}` : 'a sub agent'))]
  }

  failure(): string | undefined {
    if (this.failed !== undefined) return this.failed
    return this.ended ? undefined : ''
  }

  result(): DriverTurn {
    return {
      text: this.answer,
      ...(this.sessionId !== undefined ? { agentProviderSessionId: this.sessionId } : {}),
      ...(this.usage ? { usage: this.usage } : {}),
      ...(this.interrupted ? { stopped: true as const } : {}),
    }
  }

  /** What the turn said of the account it ran on. */
  accountReading(): AccountReading {
    return {
      limited: this.limit !== undefined,
      ...this.limit,
      ...(this.model !== undefined ? { model: this.model } : {}),
      ...(this.sessionId !== undefined ? { agentProviderSessionId: this.sessionId } : {}),
    }
  }

  private onSession(sessionId: string | undefined, result: Json): DriverEvent[] {
    if (sessionId === undefined) return this.fail(`${this.agent.label} opened no conversation`)
    this.sessionId = sessionId
    // Announced at once: a turn that is stopped or fails must not take the id, which a later resume needs, with it.
    return [{ type: 'agent-provider-session', agentProviderSessionId: sessionId }, ...this.pickModel(sessionId, result)]
  }

  /** The model picked, then the effort: the levels are the model's own. */
  private pickModel(sessionId: string, options: Json): DriverEvent[] {
    const offered = modelOption(options)
    // A conversation gone on with stays on the model it is on.
    const model = this.turn.model ?? (this.turn.resumeId === undefined && offered !== undefined ? startingModel(this.agent, offered) : undefined)
    return this.pick(sessionId, options, modelOption, model, onModel =>
      this.pick(sessionId, onModel, effortOption, this.turn.effort, onEffort => {
        this.prompt(promptBlocks(this.turn.text, this.turn.images, this.turn.framing))
        const model = modelOption(onEffort)?.value
        const effort = effortOption(onEffort)?.value
        this.model = model
        return model === undefined ? [] : [{ type: 'model', model, ...(effort !== undefined && effort !== DEFAULT_EFFORT ? { effort } : {}) }]
      }),
    )
  }

  /** Set an option to `wanted` and go on with the options as they are then; at once when it is so already, or the session has no such option. */
  private pick(sessionId: string, options: Json, optionOf: typeof modelOption, wanted: string | undefined, then: (options: Json) => DriverEvent[]): DriverEvent[] {
    const option = optionOf(options)
    if (option === undefined || wanted === undefined || option.value === wanted) return then(options)
    this.request('session/set_config_option', { sessionId, configId: option.id, value: wanted }, then)
    return []
  }

  private prompt(prompt: Json[]): void {
    this.request('session/prompt', { sessionId: this.sessionId!, prompt }, result => this.onPrompted(result))
  }

  /** The prompt was answered: its turn is over, and so is the session's, but for work in the background. */
  private onPrompted(result: Json): DriverEvent[] {
    const events = this.written(this.own)
    this.addUsage(object(result['usage']))
    const reason = result['stopReason']
    if (this.stopping) {
      this.interrupted = true
      return [...events, ...this.end()]
    }
    if (reason === 'cancelled') return [...events, ...this.fail(`${this.agent.label}'s turn was cancelled`)]
    if (reason === 'refusal') return [...events, ...this.fail('The model refused to answer')]
    if (reason === 'max_tokens') events.push({ type: 'notice', message: 'The model reached the longest answer it can write, so this one may be cut short.' })
    if (this.work.size === 0 && Date.now() - this.workEndedAt > JUST_ENDED_MS) return [...events, ...this.end()]
    this.idle = true
    if (this.work.size === 0) {
      this.join()
      return events
    }
    this.waitTimer = setTimeout(() => this.end(), this.waitMs)
    return [...events, { type: 'background', tasks: this.tasks() }]
  }

  /** The idle agent goes on: with `prompt`, or on what its work in the background gave. */
  private join(prompt: Json[] = promptBlocks(BACKGROUND_OVER)): void {
    this.idle = false
    // What ended before the agent is asked to go on is read in that turn.
    this.workEndedAt = -Infinity
    clearTimeout(this.waitTimer)
    this.unsaid.push({ type: 'background', tasks: [] })
    this.prompt(prompt)
  }

  private tasks(): BackgroundTask[] {
    return [...this.work.values()].map(({ task }) => task)
  }

  private began(id: string, work: { description?: string; command?: string; pid?: number }): void {
    if (this.work.has(id)) return
    const { pid, ...said } = work
    this.work.set(id, { task: { id, ...said, since: new Date().toISOString() }, ...(pid !== undefined ? { pid } : {}) })
    if (pid !== undefined) this.lookTimer ??= setInterval(() => this.look(), this.lookMs)
  }

  private workOver(id: string): void {
    if (!this.work.delete(id)) return
    this.workEndedAt = Date.now()
    if (this.idle) this.join()
  }

  /** Look at the commands left running: nothing says one is over but its process. */
  private look(): void {
    for (const [id, { pid }] of this.work) if (pid !== undefined && !runs(pid)) this.workOver(id)
    if ([...this.work.values()].some(({ pid }) => pid !== undefined)) return
    clearInterval(this.lookTimer)
    this.lookTimer = undefined
  }

  private onIncoming({ method, params, reply }: Incoming): DriverEvent[] {
    if (reply !== undefined) {
      if (method === 'session/request_permission') reply({ result: { outcome: this.turn.noTools ? refused(params) : allowed(params) } })
      else reply({ error: NOT_ANSWERED })
      return []
    }
    if (method === 'session/update') return params['sessionId'] === this.sessionId ? this.onUpdate(object(params['update'])) : []
    const child = this.agent.childUpdate?.(method, params)
    return child !== undefined ? this.onChild(child) : []
  }

  private onUpdate(update: Json): DriverEvent[] {
    if (update['sessionUpdate'] === 'usage_update') return this.onContext(update)
    const waits = this.agent.waits?.(update)
    if (waits !== undefined) {
      // Said once: the agent says it again with each time it tries.
      const again = this.saidWaits === waits
      this.saidWaits = waits
      return again ? [] : [{ type: 'notice', message: waits }]
    }
    const events = this.onThread(this.own, update)
    // Awake on something nobody told of: joined, so its end is known.
    if (this.idle && events.length > 0) this.join()
    return events
  }

  /** A subagent's row, said again when it changed, or a step of its own, said as its. */
  private onChild({ id, name, said }: ChildUpdate): DriverEvent[] {
    let child = this.children.get(id)
    if (child === undefined) this.children.set(id, (child = { calls: new Map() }))
    if ('update' in said) return this.onThread(child, said.update, id)
    const events = this.written(child, id)
    const row = { ...(child.row ?? this.childRow(id, name)), status: said.status }
    if (row.status !== child.row?.status) events.push(row)
    child.row = row
    if (said.status === 'working') this.began(id, row.name !== undefined ? { description: row.name } : {})
    else this.workOver(id)
    return events
  }

  /** The row of a subagent first heard of, with what the call that started it says: the call of its name that started none yet, else the first that did not. */
  private childRow(id: string, title: string | undefined): NonNullable<Child['row']> {
    const free = [this.own, ...this.children.values()].flatMap(({ calls }) => [...calls.values()]).flatMap(call => {
      const starts = call.startedChild ? undefined : this.agent.startsChild?.(call)
      return starts !== undefined ? [{ call, starts }] : []
    })
    const by = free.find(({ starts }) => starts.name === title) ?? free[0]
    if (by !== undefined) by.call.startedChild = true
    const { name = title, prompt, ...facts } = by?.starts ?? {}
    return { type: 'subagent', id, status: 'working', ...(by !== undefined ? { call: by.call.id } : {}), ...(name !== undefined ? { name: oneLine(name) } : {}), ...facts, ...(prompt !== undefined ? { prompt: cutOutput(prompt) } : {}) }
  }

  /** What one of the turn's sessions says: the agent's, or the subagent's of `subagent`. */
  private onThread(thread: Thread, update: Json, subagent?: string): DriverEvent[] {
    switch (update['sessionUpdate']) {
      case 'agent_message_chunk':
        return this.onPiece(thread, 'text', update, subagent)
      case 'agent_thought_chunk':
        return this.onPiece(thread, 'thought', update, subagent)
      case 'tool_call':
      case 'tool_call_update':
        return [...this.written(thread, subagent), ...this.onCall(thread, update, subagent)]
      default:
        return []
    }
  }

  private onPiece(thread: Thread, kind: Writing['kind'], update: Json, subagent: string | undefined): DriverEvent[] {
    const piece = text(object(update['content'])['text'])
    if (piece === undefined) return []
    const id = text(update['messageId'])
    const events: DriverEvent[] = []
    if (thread.writing?.kind !== kind || thread.writing.id !== id) {
      events.push(...this.written(thread, subagent))
      thread.writing = { kind, id, text: '' }
      if (kind === 'thought' && subagent === undefined) events.push({ type: 'thinking' })
    }
    thread.writing.text += piece
    if (subagent === undefined && !ANSWERED.startsWith(thread.writing.text.trim())) events.push({ type: 'partial', text: thread.writing.text, ...(kind === 'thought' ? { thought: true as const } : {}) })
    return events
  }

  /** What was being written is whole: nothing says so but what comes after it. */
  private written(thread: Thread, subagent?: string): DriverEvent[] {
    const { writing } = thread
    delete thread.writing
    const whole = writing?.text.trim()
    if (writing === undefined || whole === undefined || whole === '' || whole === ANSWERED) return []
    if (writing.kind === 'text' && subagent === undefined) this.answer = whole
    return [{ type: writing.kind, text: whole, ...(subagent !== undefined ? { subagent } : {}) }]
  }

  private onCall(thread: Thread, update: Json, subagent: string | undefined): DriverEvent[] {
    const id = text(update['toolCallId'])
    if (id === undefined) return []
    const known = thread.calls.get(id)
    const title = text(update['title']) ?? known?.title
    const paths = Array.isArray(update['locations']) ? update['locations'].flatMap(one => text(object(one)['path']) ?? []) : (known?.paths ?? [])
    const call: OpenCall = {
      ...known,
      id,
      name: text(update['name']) ?? known?.name ?? text(update['kind']) ?? 'tool',
      ...(title !== undefined ? { title } : {}),
      input: update['rawInput'] !== undefined ? object(update['rawInput']) : (known?.input ?? {}),
      output: update['rawOutput'] !== undefined ? object(update['rawOutput']) : (known?.output ?? {}),
      paths,
    }
    thread.calls.set(id, call)
    const status = update['status']
    const done = status === 'completed' || status === 'failed'
    // A call is said once its input is whole, which the agent says by running it.
    if (status !== 'in_progress' && !done) return []
    const by = subagent !== undefined ? { subagent } : {}
    const events: DriverEvent[] = []
    if (!call.said) {
      call.said = true
      const summary = this.agent.summary?.(call)
      events.push({ type: 'action', label: call.name, ...callArgument(this.argumentOf(call)), ...(summary !== undefined ? { summary: oneLine(summary) } : {}), id, ...by })
    }
    if (!done) return events
    thread.calls.delete(id)
    const left = status === 'completed' ? this.agent.leftRunning?.(call) : undefined
    if (left !== undefined) this.began(left.id, { ...(left.pid !== undefined ? { pid: left.pid } : {}), ...(left.command !== undefined ? { command: left.command } : {}) })
    return [...events, ...this.gaveBack(call, status === 'failed', update['content'], by)]
  }

  private argumentOf(call: AcpCall): string | undefined {
    const said = this.agent.argument?.(call)
    if (said !== undefined) return said
    if (call.paths.length > 0) return call.paths.join(', ')
    return call.title !== call.name ? call.title : undefined
  }

  /** What a call that is over gave: what it printed, the files it changed, the images it showed the agent. */
  private gaveBack(call: AcpCall, refused: boolean, content: unknown, by: { subagent?: string }): DriverEvent[] {
    const printed: string[] = []
    const changed: FileChange[] = []
    const seen: SeenImage[] = []
    for (const part of Array.isArray(content) ? content.map(object) : []) {
      if (part['type'] === 'diff') {
        const path = text(part['path'])
        const [before, after] = [part['oldText'], part['newText']]
        if (path !== undefined && typeof after === 'string') changed.push({ path, ...lineChanges(typeof before === 'string' ? before : '', after), ...(typeof before !== 'string' ? { created: true as const } : {}) })
        continue
      }
      const block = object(part['content'])
      const data = text(block['data'])
      const mediaType = text(block['mimeType'])
      if (block['type'] === 'image' && data !== undefined && mediaType !== undefined) seen.push({ mediaType, data })
      else if (typeof block['text'] === 'string') printed.push(block['text'])
    }
    const exitCode = this.agent.exitCode?.(call)
    const failed = refused || (exitCode !== undefined && exitCode !== 0)
    // Of an edit that went through, its files say all.
    const said = changed.length > 0 && !failed ? '' : cutOutput(printed.join('\n'))
    if (said === '' && !failed && changed.length === 0 && seen.length === 0) return []
    return [{ type: 'output', id: call.id, text: said, ...(failed ? { failed: true as const } : {}), ...(exitCode !== undefined ? { exitCode } : {}), ...(changed.length > 0 ? { changed } : {}), ...(seen.length > 0 ? { seen } : {}), ...by }]
  }

  /** How full the conversation is, and what it cost so far. A cost of nothing is a model with no price (a plan's, a free one), which is not said as free. */
  private onContext(update: Json): DriverEvent[] {
    const { used, size } = update
    const cost = object(update['cost'])
    const usd = cost['currency'] === 'USD' && typeof cost['amount'] === 'number' && cost['amount'] > 0 ? cost['amount'] : undefined
    this.usage = {
      ...(this.usage ?? NO_USAGE),
      ...(typeof used === 'number' ? { contextTokens: used } : {}),
      ...(typeof size === 'number' ? { contextWindow: size } : {}),
      ...(usd !== undefined ? { costUsd: usd, costSoFar: true as const } : {}),
    }
    return typeof used === 'number' ? [{ type: 'context', tokens: used }] : []
  }

  /** The tokens of one prompt, beside those of the prompts of this turn before it. ACP counts the thinking apart from what was written: both are output. */
  private addUsage(said: Json): void {
    if (Object.keys(said).length === 0) return
    const count = (key: string): number => (typeof said[key] === 'number' ? said[key] : 0)
    const was = this.usage ?? NO_USAGE
    this.usage = {
      ...was,
      inputTokens: was.inputTokens + count('inputTokens'),
      outputTokens: was.outputTokens + count('outputTokens') + count('thoughtTokens'),
      cacheReadTokens: was.cacheReadTokens + count('cachedReadTokens'),
      cacheCreationTokens: was.cacheCreationTokens + count('cachedWriteTokens'),
    }
  }

  private request(method: string, params: Json, answered: (result: Json) => DriverEvent[]): void {
    this.rpc.request(method, params, answered, error => {
      this.limit ??= this.agent.limit?.(error)
      return [...this.written(this.own), ...this.fail(refusal(this.agent, error))]
    })
  }

  private fail(reason: string): DriverEvent[] {
    this.failed ??= reason
    return this.end()
  }

  /** The turn is over: stdin closes, and with it the agent. */
  private end(): DriverEvent[] {
    if (this.ended) return []
    this.ended = true
    this.idle = false
    this.unwatch()
    const close = (): DriverEvent[] => (this.io?.end(), [])
    if (!this.turn.noTools || !this.deletes || this.sessionId === undefined) return close()
    this.rpc.request('session/delete', { sessionId: this.sessionId }, close, close)
    return []
  }

  private unwatch(): void {
    clearTimeout(this.waitTimer)
    clearInterval(this.lookTimer)
  }
}

const NO_USAGE: DriverUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }

/**
 * The answer to an agent that asks whether it may: yes, this once, as nobody watches the turn to
 * answer. Never for always, which the agent would keep for the person's own sessions.
 */
const allowed = (params: Json): Json => answered(params, ['allow_once', 'allow_always'])

/** The answer to an agent that is to use no tool: no, this once. */
const refused = (params: Json): Json => answered(params, ['reject_once'])

/** The answer to a permission asked for: the first of `kinds` it offers. */
function answered(params: Json, kinds: readonly string[]): Json {
  const options = Array.isArray(params['options']) ? params['options'].map(object) : []
  const optionId = text(kinds.map(kind => options.find(one => one['kind'] === kind)).find(Boolean)?.['optionId'])
  return optionId !== undefined ? { outcome: 'selected', optionId } : { outcome: 'cancelled' }
}
