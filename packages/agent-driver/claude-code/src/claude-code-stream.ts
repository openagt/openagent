import { randomUUID } from 'node:crypto'
import { type CliIo, type Loaded, type LoadedServer, type SteeredMessage, toolQuestions, cutOutput, callArgument, lineCount, patchSize, oneLine, type AccountReading, type BackgroundTask, type Question, type DriverEvent, type FileChange, type DriverRateLimit, type DriverRateWindow, type DriverTurn, type DriverUsage, type SeenImage } from '@openagt/agent-driver'
import { userContent } from './claude-code-content.js'

// What Claude Code says on its `stream-json` output, read: one JSON object per line, turned into the
// driver's events and the turn they add up to. The process it comes from, and what is written to
// its stdin, are the session's (`claude-code.ts`).

/** The input keys, in order, whose value says what a tool call did; the first one present is the call's detail. */
const DETAIL_KEYS = ['skill', 'command', 'file_path', 'notebook_path', 'path', 'url', 'pattern', 'query', 'to', 'reason', 'description', 'prompt']

/**
 * The tools Claude Code starts an in-process subagent with. `Agent` is its name today; `Task` is
 * the same tool in versions before it was renamed. Both are accepted — one string compare, and an
 * older CLI shows its subagents rather than nothing.
 */
const AGENT_TOOLS = new Set(['Agent', 'Task'])

/**
 * The subagent one `Agent` call starts, off the call's own input: `description` is the name Claude
 * gave the task, `subagent_type` the kind of agent, `prompt` what it was told to do, and `model`
 * only when the call overrode the parent's — absent means the parent's model, which the CLI does
 * not repeat here, so we leave it out rather than guess.
 */
function claudeSubagent(id: string, input: unknown, status: 'working' | 'ended' | 'failed'): Extract<DriverEvent, { type: 'subagent' }> {
  const fields = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
  const said = (key: string): string | undefined => {
    const value = fields[key]
    return typeof value === 'string' && value.trim() !== '' ? value : undefined
  }
  const name = said('description')
  const role = said('subagent_type')
  const model = said('model')
  const prompt = said('prompt')
  return {
    type: 'subagent',
    id,
    status,
    ...(name !== undefined ? { name: oneLine(name) } : {}),
    ...(role !== undefined ? { role: oneLine(role) } : {}),
    ...(model !== undefined ? { model: oneLine(model) } : {}),
    ...(prompt !== undefined ? { prompt: cutOutput(prompt) } : {}),
  }
}

/**
 * What an edit or a write did to its file, off the CLI's own account of the call: a file it made
 * holds its content's lines, all added; a file it changed holds a patch, whose `+` and `-` lines
 * are counted. Any other call's account names no file this way, and says nothing.
 */
function fileChange(result: unknown): FileChange | undefined {
  if (typeof result !== 'object' || result === null) return undefined
  const account = result as Record<string, unknown>
  const path = account['filePath']
  if (typeof path !== 'string') return undefined
  if (account['type'] === 'create') return { path, added: typeof account['content'] === 'string' ? lineCount(account['content']) : 0, removed: 0, created: true }
  const patch = account['structuredPatch']
  if (!Array.isArray(patch)) return undefined
  const lines = patch.flatMap(hunk => (typeof hunk === 'object' && hunk !== null && Array.isArray((hunk as Record<string, unknown>)['lines']) ? ((hunk as Record<string, unknown>)['lines'] as unknown[]) : []))
  return { path, ...patchSize(lines.filter((line): line is string => typeof line === 'string')) }
}

/** The one argument that says what a tool call did, as it was given. */
function toolArgument(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined
  const fields = input as Record<string, unknown>
  const key = DETAIL_KEYS.find(k => typeof fields[k] === 'string' && (fields[k] as string).trim() !== '')
  return key === undefined ? undefined : (fields[key] as string)
}

/**
 * The few words Claude gives a call to say what it does ("List project files"), its `description`,
 * when the call's detail is something else (a command): a call whose detail is that description
 * (a subagent's) has nothing more to say.
 */
function callSummary(input: unknown): { summary?: string } {
  if (typeof input !== 'object' || input === null) return {}
  const summary = (input as Record<string, unknown>)['description']
  if (typeof summary !== 'string' || summary.trim() === '' || toolArgument(input) === summary) return {}
  return { summary: summary.replace(/\s+/g, ' ').trim() }
}

/**
 * What a call was given, as its step says it. What the agent watches with Monitor is said by its own
 * words for it, which the tool asks it for; the shell loop it watches by is what the step opens.
 */
function callGiven(tool: string, input: Record<string, unknown>): { detail?: string; whole?: string; summary?: string } {
  const [command, words] = [input['command'], input['description']]
  if (tool === 'Monitor' && typeof words === 'string' && words.trim() !== '') return { detail: oneLine(words), ...(typeof command === 'string' ? { whole: cutOutput(command) } : {}) }
  return { ...callArgument(toolArgument(input)), ...callSummary(input) }
}

/** The try again of one request to Claude's API that the chat says: the first two come within two seconds, and most often do. */
const RETRIES_SAID_AT = 3

/** Why nothing comes for a while: Claude's API refuses the agent's request (it is overloaded), and Claude Code asks it again by itself, each time after a longer wait. */
function retriesNotice(retry: Record<string, unknown>): string {
  const status = typeof retry['error_status'] === 'number' ? ` ${retry['error_status']}` : ''
  const why = typeof retry['error'] === 'string' && retry['error'] !== 'unknown' ? ` (${retry['error'].replace(/_/g, ' ')})` : ''
  const most = typeof retry['max_retries'] === 'number' ? `, up to ${retry['max_retries']} times` : ''
  return `${status !== '' ? `Claude's API answered${status}${why}` : `Claude's API gave no answer${why}`}. Claude Code is retrying${most}.`
}

/**
 * A message one of the person's own hooks (`UserPromptSubmit`) stopped: Claude never reads it, and the turn ends at
 * once, a success with nothing said. Why, in the hook's words; none for any other line of the CLI's own.
 */
function droppedNotice(line: Record<string, unknown>): string | undefined {
  const outcome = line['prompt_submit_outcome']
  if (typeof outcome !== 'object' || outcome === null || (outcome as Record<string, unknown>)['kind'] !== 'blocked_by_hook') return undefined
  const reason = (outcome as Record<string, unknown>)['reason']
  return `A hook in your Claude Code settings blocked this message, so Claude did not read it${typeof reason === 'string' && reason.trim() !== '' ? `: ${oneLine(reason)}` : ''}`
}

/** The ids of the requests for what the CLI loaded, and for its MCP servers. */
const LOADED_REQUEST = 'loaded'
const SERVERS_REQUEST = 'servers'

/** The instruction files Claude Code reads only once the agent opens a file they apply to: a subfolder's, and the rules for some paths. */
export const CLAUDE_LATER_FILES = ['**/CLAUDE.md', '**/CLAUDE.local.md', '**/.claude/rules/**/*.md']

/** What the CLI answered it loaded: its `memoryFiles` by path, and the skills it lists to the agent, a built-in one with no path. Undefined for a refusal. */
function loadedIn(said: unknown): Omit<Loaded, 'servers'> | undefined {
  if (typeof said !== 'object' || said === null) return undefined
  const { memoryFiles, skills } = said as { memoryFiles?: unknown; skills?: { skillFrontmatter?: unknown } | null }
  const listed = skills?.skillFrontmatter
  return {
    files: (Array.isArray(memoryFiles) ? memoryFiles : []).flatMap(file => (typeof file?.path === 'string' ? [file.path] : [])),
    skills: (Array.isArray(listed) ? listed : []).flatMap(skill => (typeof skill?.name === 'string' ? [{ name: skill.name, ...(typeof skill.path === 'string' ? { path: skill.path } : {}) }] : [])),
  }
}

/** The MCP servers the CLI answered it has, the ones switched off left out; none for a refusal. */
function serversIn(said: unknown): LoadedServer[] {
  const { mcpServers } = (said ?? {}) as { mcpServers?: unknown }
  return (Array.isArray(mcpServers) ? mcpServers : []).flatMap(({ name, status }) =>
    typeof name !== 'string' || status === 'disabled' ? [] : [{ name, ...(status === 'needs-auth' ? { without: 'login' as const } : status === 'failed' ? { without: 'connection' as const } : {}) }],
  )
}

/** The report in what an `Agent` call that ran in the foreground gave back: the CLI frames it and indents every line. */
function handBack(result: string): string | undefined {
  const report = /^\[Subagent hand-back\][^\n]*The report follows:\n([\s\S]*?)(?:\nagentId: |$)/.exec(result)?.[1]
  return report?.replace(/^ {2}/gm, '')
}

/**
 * The subagent a stream line is from, by its `Agent` call's id: the CLI writes it on every line a
 * subagent's own conversation makes (`parent_tool_use_id`), and nothing on the agent's own.
 */
function withinSubagent(obj: Record<string, unknown>): string | undefined {
  const parent = obj['parent_tool_use_id']
  return typeof parent === 'string' && parent !== '' ? parent : undefined
}

/**
 * What a tool gave back, from a `tool_result` block: its `content` is the text itself, or a list
 * of blocks whose text ones hold it (an image block holds none).
 */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content.replace(/^<tool_use_error>([\s\S]*)<\/tool_use_error>$/, '$1')
  if (!Array.isArray(content)) return ''
  return content
    .map(part => (typeof part === 'object' && part !== null && (part as Record<string, unknown>)['type'] === 'text' ? (part as Record<string, unknown>)['text'] : undefined))
    .filter(text => typeof text === 'string')
    .join('\n')
}

/** The images a `tool_result` block gave back to the agent (an image file it read, a screenshot a tool took): each one's kind and bytes. */
function resultImages(content: unknown): SeenImage[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((part): SeenImage[] => {
    if (typeof part !== 'object' || part === null || (part as Record<string, unknown>)['type'] !== 'image') return []
    const source = (part as Record<string, unknown>)['source']
    if (typeof source !== 'object' || source === null) return []
    const { type, media_type: mediaType, data } = source as Record<string, unknown>
    return type === 'base64' && typeof mediaType === 'string' && typeof data === 'string' ? [{ mediaType, data }] : []
  })
}

/**
 * How long the agent may stay idle on work it runs in the background before that work is stopped
 * and its turn ended on the answer it gave. Claude Code says a result each time the agent goes idle
 * on such work, and wakes it when the work ends; work that never ends (a server it started) would
 * keep the turn going for ever. Long enough for a full test run the agent waits on, which can take
 * twenty minutes here.
 */
export const BACKGROUND_WAIT_MS = 30 * 60_000

/**
 * How long an agent idle on work in the background is given to wake once the person's ■ stopped the
 * last of it. Claude Code (2.1.332) wakes the agent when a task ends by itself, never when one is
 * stopped: past this, nothing is left to wake it, and its turn is over.
 */
export const STOPPED_WAKE_MS = 5_000

/** What the person is told when the work in the background outlasted the wait ({@link BACKGROUND_WAIT_MS}). */
function backgroundStopped(tasks: readonly BackgroundTask[], ms: number): string {
  const named = tasks.map(task => `\`${task.command ?? task.description ?? task.id}\``)
  const minutes = Math.round(ms / 60_000)
  return `${named.join(', ')} still ran ${minutes} minute${minutes === 1 ? '' : 's'} after the agent's last message, so OpenAgent stopped it and ended the turn.`
}

/**
 * Incremental parser for Claude Code's `stream-json` output: newline-delimited
 * JSON, one object per line. We surface assistant text, thinking, tool calls and what each call
 * gave back as {@link DriverEvent}s and keep the final `result` line as the turn text.
 * Kept separate from the process plumbing so it is unit-testable in isolation.
 */
export class StreamJsonParser {
  private finalText = ''
  private assistantText = ''
  private agentProviderSessionId?: string
  private usage?: DriverUsage
  /** How full the conversation was at the last model call of this turn: that call's own `usage`. */
  private context?: number
  /** The model the CLI said it runs (its `init` line): the one whose window the turn's result says. */
  private model?: string
  /** The text or thinking block being written, as far as its pieces have got. */
  private partial = ''
  /** The agent said something since the last result. */
  private said = false
  /** Why the turn failed, in the words of its `result`: a hook of the person's may have printed something else on stderr. Read by `talking`. */
  private failed: string | undefined
  /** Whether the block being written is a thinking block. */
  private partialThought = false
  /** The subagents of this turn that have not ended yet, by their `Agent` call's id, as they were announced. */
  private readonly subagents = new Map<string, Extract<DriverEvent, { type: 'subagent' }>>()
  /** The subagents that ended, by the task each ran as: a message of the agent's makes one go on. */
  private readonly endedTasks = new Map<string, Extract<DriverEvent, { type: 'subagent' }>>()
  /**
   * The subagents the CLI runs in the background, by their call's id: the call answers at once that
   * the subagent began, and the CLI's `task_notification` says when it is over.
   */
  private readonly backgrounded = new Set<string>()
  /** The tokens each model call of the turn wrote, by its message's id. */
  private readonly callTokens = new Map<string, number>()
  /** The subagents whose own messages were seen: what they said is their report. */
  private readonly saidBy = new Set<string>()
  /** The agent's message is the CLI's own "You've hit your limit" (`error: "rate_limit"`): the account's limit stopped the turn. */
  private stoppedByLimit = false
  /** Claude Code refused the account itself (its plan ended, a payment is past due, its login ended), the agent's message said ({@link refusal}): what it said. */
  private refused: string | undefined
  /** A rate-limit line said `rejected`: a turn that failed after it failed on the account's limit. When it frees, where said. */
  private rejected: { resetsAt?: number } | undefined
  /** The account's windows as this turn's last rate-limit line said them. */
  private windows: DriverRateWindow[] | undefined
  /** The turn is over and answered: its `result` said so, or the turn was stopped on the agent's question. */
  answered = false
  /** The CLI's stdin, while the turn is talked to: where its permission requests are answered. */
  private io: CliIo | undefined
  /** What makes an event of what the CLI loaded, once it was asked ({@link askLoaded}). */
  private sayLoaded: ((loaded: Loaded, agentProviderSessionId: string | undefined) => DriverEvent) | undefined
  /** What the CLI answered it loaded, and its MCP servers. */
  private loaded: Omit<Loaded, 'servers'> | undefined
  private servers: LoadedServer[] = []
  /** Whether the CLI was asked for its MCP servers. */
  private askedServers = false
  /** The question the agent asked with AskUserQuestion, which the turn was stopped on. */
  private asked: Question | undefined
  /** The ids of the agent's AskUserQuestion calls: the question is the card, not a step. */
  private readonly askCalls = new Set<string>()
  /** The step the conversation's compaction is said by, while Claude Code compacts it. */
  private compacting: string | undefined
  /** The person asked for the turn to end ({@link stop}): an end that is not a success is that stop. */
  private stopping = false
  /** The turn's `result` said it succeeded. */
  private succeeded = false
  /** The messages handed over while the turn runs and not read yet, by the uuid each went with. */
  private readonly steering = new Map<string, Omit<SteeredMessage, 'words'>>()
  /** The tasks the agent waits on now, by their id: what Send now puts in the background. */
  private readonly foreground = new Set<string>()
  /** Send now came before any call the agent waits on: the next one goes in the background. */
  private hurrying = false
  /** The tasks the CLI runs in the background now, by their id, as its last `background_tasks_changed` said. */
  private readonly background = new Map<string, BackgroundTask>()
  /** The tasks the person's ■ stopped ({@link stopTask}). */
  private readonly stoppedTasks = new Set<string>()
  /** The shell command of each Bash call, by the call's id. */
  private readonly commands = new Map<string, string>()
  /** The Bash calls not answered yet, by their id: the commands running in the foreground. */
  private readonly unanswered = new Set<string>()
  /** The shell command each task runs, by the task's id: what it is when it goes in the background. */
  private readonly taskCommands = new Map<string, string>()
  /** The agent is idle, its turn waiting on work it runs in the background: nothing it is asked reaches it until that work ends. */
  private idle = false
  /** The result the agent said as it went idle succeeded: the turn's success, if its wait is ended for it. */
  private idleSucceeded = false
  /** Ends the agent's wait on its work in the background once it has lasted {@link backgroundWaitMs}. */
  private waitTimer: ReturnType<typeof setTimeout> | undefined
  /** Events to say with the next line read: what happened between two lines, on a timer. */
  private pending: DriverEvent[] = []

  constructor(
    private readonly backgroundWaitMs: number = BACKGROUND_WAIT_MS,
    private readonly stoppedWakeMs: number = STOPPED_WAKE_MS,
  ) {}

  /** Answer the CLI's requests on `io` from now on, and close it when the turn is over. */
  talk(io: CliIo): void {
    this.io = io
  }

  /**
   * Ask the CLI what it loaded for the conversation (its `/context`, summed up with no call to the model), which `say`
   * makes an event of. One too old to know the request refuses it, and nothing is said. Its MCP servers it is asked
   * for as the model begins to answer: it knows them all only about half a second in, once it fetched the account's.
   */
  askLoaded(say: (loaded: Loaded, agentProviderSessionId: string | undefined) => DriverEvent): void {
    this.sayLoaded = say
    this.control(LOADED_REQUEST, { subtype: 'get_context_usage', detail: 'summary' })
  }

  /** What the CLI loaded: said once its MCP servers are known, and as the turn ends, for what a server slow to connect had to tell the agent. */
  private saidLoaded(): DriverEvent[] {
    return this.sayLoaded && this.loaded ? [this.sayLoaded({ ...this.loaded, servers: this.servers }, this.agentProviderSessionId)] : []
  }

  /**
   * Hand the agent a message while its turn runs: Claude Code queues it and reads it at its next
   * step, then says so by repeating it (`--replay-user-messages`) under the uuid it was sent with.
   */
  steer(message: SteeredMessage): boolean {
    if (!this.io || this.answered || this.stopping) return false
    const uuid = randomUUID()
    const { words: _words, images, ...said } = message
    this.steering.set(uuid, { ...said, ...(images !== undefined && images.length > 0 ? { images } : {}) })
    this.io.write(JSON.stringify({ type: 'user', message: { role: 'user', content: userContent(message.words, message.images) }, parent_tool_use_id: null, uuid }))
    return true
  }

  /** Take back a message the agent has not read: Claude Code drops it from its queue. */
  withdraw(id: string): void {
    for (const [uuid, message] of this.steering) {
      if (message.id !== id) continue
      this.steering.delete(uuid)
      this.control(`withdraw-${uuid}`, { subtype: 'cancel_async_message', message_uuid: uuid })
    }
  }

  /**
   * Send now: what the agent waits on goes on in the background, as Ctrl+B does in Claude Code, so
   * its call answers at once and the agent reads the messages waiting. Asked before any call has
   * begun, the request would do nothing: the next call to begin goes in the background instead.
   */
  hurry(): void {
    if (this.steering.size === 0) return
    if (this.foreground.size > 0) this.control(`hurry-${randomUUID()}`, { subtype: 'background_tasks' })
    else this.hurrying = true
  }

  /**
   * The person's Stop: the turn ends where it is, and the work the agent runs in the background with
   * it. A turn going on is interrupted, as Esc does in Claude Code; an agent idle on its work in the
   * background has no turn going to interrupt, and would wake only once that work ended: its turn is
   * over at once. Stdin is closed once the turn is over, so the CLI exits.
   */
  stop(): boolean {
    if (!this.io || this.answered) return false
    this.stopping = true
    this.clearWait()
    this.stopBackground()
    if (!this.idle) {
      this.control(`stop-${randomUUID()}`, { subtype: 'interrupt' })
      return true
    }
    this.answered = true
    this.io.end()
    return true
  }

  /**
   * Claude Code makes a summary of the conversation, which takes it a while, and goes on with that
   * in its place: a step of the agent's, said as it begins (`status: "compacting"`), or once it is
   * done by a CLI that did not say it began (`compact_boundary`). One that failed says why.
   */
  private compaction(obj: Record<string, unknown>): DriverEvent[] {
    const began = this.compacting
    const id = typeof obj['uuid'] === 'string' ? obj['uuid'] : randomUUID()
    if (obj['subtype'] === 'compact_boundary') {
      this.compacting = undefined
      return began === undefined ? [{ type: 'action', label: 'Compact', id }] : []
    }
    if (obj['status'] === 'compacting' && began === undefined) {
      this.compacting = id
      return [{ type: 'action', label: 'Compact', id }]
    }
    if (began === undefined || typeof obj['compact_result'] !== 'string' || obj['compact_result'] === 'success') return []
    this.compacting = undefined
    return [{ type: 'output', id: began, text: typeof obj['compact_error'] === 'string' ? cutOutput(obj['compact_error']) : '', failed: true }]
  }

  /** Every task the CLI runs in the background is stopped, as its ■ stops one: what the person's Stop ends with the turn. */
  private stopBackground(): void {
    for (const task of this.background.keys()) {
      if (this.stoppedTasks.has(task)) continue
      this.stoppedTasks.add(task)
      this.control(`stop-task-${task}`, { subtype: 'stop_task', task_id: task })
    }
  }

  /**
   * The person's ■ on one task: a command in the background or a subagent, by its task id. The CLI
   * ends it (a subagent with the commands it started), says so in its \`task_notification\`, and the
   * agent goes on, woken by it when it was idle on that work.
   */
  stopTask(task: string): void {
    if (!this.io || this.answered) return
    this.stoppedTasks.add(task)
    this.control(`stop-task-${task}`, { subtype: 'stop_task', task_id: task })
  }

  private foregroundTask(subtype: unknown, task: string, obj: Record<string, unknown>): void {
    const patch = typeof obj['patch'] === 'object' && obj['patch'] !== null ? (obj['patch'] as Record<string, unknown>) : {}
    if (subtype === 'task_started' && obj['is_backgrounded'] !== true) {
      this.foreground.add(task)
      if (!this.hurrying || this.steering.size === 0) return
      this.hurrying = false
      this.control(`hurry-${randomUUID()}`, { subtype: 'background_tasks' })
    } else if (subtype === 'task_notification' || (subtype === 'task_updated' && (patch['is_backgrounded'] === true || patch['status'] !== undefined))) {
      this.foreground.delete(task)
    }
  }

  private control(id: string, request: Record<string, unknown>): void {
    this.io?.write(JSON.stringify({ type: 'control_request', request_id: id, request }))
  }

  /** The tasks in the background, as the CLI's list says them: one it names for the first time began now. Those gone from it. */
  private backgroundTasks(listed: unknown[]): BackgroundTask[] {
    const now = new Date().toISOString()
    const ids = new Set<string>()
    for (const item of listed) {
      if (typeof item !== 'object' || item === null) continue
      const task = item as Record<string, unknown>
      if (typeof task['task_id'] !== 'string') continue
      const id = task['task_id']
      ids.add(id)
      const known = this.background.get(id)
      const description = typeof task['description'] === 'string' && task['description'].trim() !== '' ? oneLine(task['description']) : undefined
      const command = this.taskCommands.get(id)
      this.background.set(id, { ...(known ?? { id, since: now }), ...(description !== undefined ? { description } : {}), ...(command !== undefined ? { command } : {}) })
    }
    const gone = [...this.background.values()].filter(task => !ids.has(task.id))
    for (const task of gone) this.background.delete(task.id)
    return gone
  }

  /**
   * The person's ■ stopped the last of what the agent idled on: the CLI wakes it for no stopped
   * task, so unless something else wakes it within {@link stoppedWakeMs}, its turn is over, as its
   * last answer said it, and stdin is closed so the CLI exits.
   */
  private stoppedAll(): void {
    this.clearWait()
    this.waitTimer = setTimeout(() => {
      this.waitTimer = undefined
      if (!this.idle || this.answered || this.stopping) return
      this.succeeded = this.idleSucceeded
      this.answered = this.succeeded
      this.io?.end()
    }, this.stoppedWakeMs)
  }

  /** The command a task runs, off the Bash call it came from: said on its row in the background, if it is there already. */
  private taskCommand(id: string, call: string): void {
    const command = this.commands.get(call)
    if (command === undefined) return
    this.taskCommands.set(id, command)
    const task = this.background.get(id)
    if (task !== undefined) this.background.set(id, { ...task, command })
  }

  /**
   * The agent is idle on its work in the background, and may stay so for {@link backgroundWaitMs}:
   * past it the work is stopped, stdin closed so the CLI exits once it is, and the turn is the
   * answer the agent gave as it went idle.
   */
  private waitOn(): void {
    this.clearWait()
    // A transcript read after the fact has no turn to end.
    if (!this.io) return
    this.waitTimer = setTimeout(() => {
      this.waitTimer = undefined
      if (!this.idle || this.answered || this.stopping) return
      const tasks = [...this.background.values()]
      // Settled before a word goes out: the CLI's lines about it may be read at once.
      this.succeeded = this.idleSucceeded
      this.answered = this.succeeded
      this.pending.push({ type: 'notice', message: backgroundStopped(tasks, this.backgroundWaitMs) })
      for (const task of tasks) this.control(`stop-${task.id}`, { subtype: 'stop_task', task_id: task.id })
      this.io?.end()
    }, this.backgroundWaitMs)
    // Not unref'd: it is what ends the turn, so it holds the process until then. The turn's end
    // lets go of it ({@link over}).
  }

  /** The turn is settled, however it ended: nothing is left to end it, and no timer holds the process. */
  over(): void {
    this.clearWait()
  }

  private clearWait(): void {
    if (this.waitTimer !== undefined) clearTimeout(this.waitTimer)
    this.waitTimer = undefined
  }

  /** What the turn said of the account it ran on, once it is over: `failed` when it failed. */
  accountReading(failed: boolean): AccountReading {
    return {
      limited: this.stoppedByLimit || (failed && this.rejected !== undefined),
      ...(this.refused !== undefined ? { refused: this.refused } : {}),
      ...(this.rejected?.resetsAt !== undefined ? { resetsAt: this.rejected.resetsAt } : {}),
      ...(this.windows ? { windows: this.windows } : {}),
      ...(this.agentProviderSessionId !== undefined ? { agentProviderSessionId: this.agentProviderSessionId } : {}),
    }
  }

  /** Feed one line; returns the events it produced (may be empty). */
  push(line: string): DriverEvent[] {
    const trimmed = line.trim()
    if (!trimmed) return []
    let obj: Record<string, unknown>
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      return [] // Non-JSON noise (banners etc.); ignore.
    }
    // `null` parses, so the catch above lets it through and every field read below throws — from
    // inside the handler of its output, where nothing catches it. Noise is noise whatever it parses to.
    if (typeof obj !== 'object' || obj === null) return []

    // Announced on the very first stream line, so it must not wait for `result`: a turn that is
    // stopped or dies mid-flight would take the id — the agent's `claude --resume` handle — with
    // it (#1322). Emitted only when it changes; every subsequent line repeats the same id.
    const announced: DriverEvent[] = this.pending
    this.pending = []
    if (typeof obj['session_id'] === 'string' && obj['session_id'] !== this.agentProviderSessionId) {
      this.agentProviderSessionId = obj['session_id']
      announced.push({ type: 'agent-provider-session', agentProviderSessionId: this.agentProviderSessionId })
    }
    const type = obj['type']
    // The agent writes or is written to: it is awake, and waits on nothing.
    // A subagent that writes wakes nothing: the agent waits on it, from now again.
    if ((type === 'assistant' || type === 'stream_event' || type === 'user') && this.idle) {
      if (withinSubagent(obj) === undefined) {
        this.idle = false
        this.clearWait()
        announced.push({ type: 'background', tasks: [] })
      } else if (this.background.size > 0) this.waitOn()
    }
    // The CLI's first line names the model it resolved the pick to (`claude-opus-5-5` for `opus`),
    // or the one it chose when none was picked: what the turn runs on, said before it runs.
    if (type === 'system' && obj['subtype'] === 'init' && typeof obj['model'] === 'string' && obj['model'] !== '') {
      this.model = obj['model']
      announced.push({ type: 'model', model: obj['model'] })
    }

    // A subagent's task, as the CLI reports it beside the subagent's own messages: one run in the
    // background is over when its task is, and its call's answer only said it began.
    // The calls the agent waits on, for Send now, by their task: one begins in the foreground, and
    // is over when its task is or when it goes on in the background.
    if (type === 'system' && (obj['subtype'] === 'status' || obj['subtype'] === 'compact_boundary')) return this.compaction(obj)
    if (type === 'system' && obj['subtype'] === 'api_retry') return obj['attempt'] === RETRIES_SAID_AT ? [{ type: 'notice', message: retriesNotice(obj) }] : []
    if (type === 'system' && obj['subtype'] === 'informational') {
      const message = droppedNotice(obj)
      if (message === undefined) return announced
      this.said = true
      return [...announced, { type: 'notice', message }]
    }
    if (type === 'system' && typeof obj['task_id'] === 'string') this.foregroundTask(obj['subtype'], obj['task_id'], obj)
    // The call a task runs, which may go in the background now or later (Send now).
    if (type === 'system' && obj['subtype'] === 'task_started' && typeof obj['task_id'] === 'string' && typeof obj['tool_use_id'] === 'string') {
      this.taskCommand(obj['task_id'], obj['tool_use_id'])
      // A subagent that ended goes on, on a message to it: its task is the same, under the message's call.
      const again = this.endedTasks.get(obj['task_id'])
      if (again !== undefined) {
        this.subagents.set(obj['tool_use_id'], again)
        announced.push(again)
      }
      // A subagent's task: what its row's ■ stops it by.
      announced.push(...this.subagentTask(obj['tool_use_id'], obj['task_id']))
    }
    if (type === 'system' && obj['subtype'] === 'task_started' && obj['is_backgrounded'] === true && typeof obj['tool_use_id'] === 'string') {
      this.backgrounded.add(obj['tool_use_id'])
      return announced
    }
    if (type === 'system' && obj['subtype'] === 'task_progress' && typeof obj['tool_use_id'] === 'string') {
      return [...announced, ...this.subagentUsage(obj['tool_use_id'], obj['usage'])]
    }
    if (type === 'system' && obj['subtype'] === 'task_notification' && typeof obj['tool_use_id'] === 'string') {
      const report = obj['handback_report']
      this.subagentUsage(obj['tool_use_id'], obj['usage'])
      const ended = obj['status'] === 'completed' ? 'ended' : obj['status'] === 'stopped' ? 'stopped' : 'failed'
      return [...announced, ...this.reported(obj['tool_use_id'], typeof report === 'object' && report !== null ? (report as Record<string, unknown>)['text'] : undefined), ...this.endSubagent(obj['tool_use_id'], ended)]
    }

    if (type === 'control_request') return [...announced, ...this.handleRequest(obj)]
    if (type === 'control_response') {
      const { request_id: id, response: said } = (obj['response'] ?? {}) as Record<string, unknown>
      if (id === LOADED_REQUEST) this.loaded = loadedIn(said)
      if (id !== SERVERS_REQUEST) return announced
      this.servers = serversIn(said)
      return [...announced, ...this.saidLoaded()]
    }
    if ((type === 'assistant' || type === 'stream_event') && this.sayLoaded && !this.askedServers) {
      this.askedServers = true
      this.control(SERVERS_REQUEST, { subtype: 'mcp_status' })
    }

    if (type === 'assistant' && obj['error'] === 'rate_limit') {
      this.stoppedByLimit = true
      this.rejected = { ...this.rejected, ...limitFrees(obj) }
    }
    if (type === 'assistant' && refusal(obj)) this.refused = resultText((obj['message'] as Record<string, unknown> | undefined)?.['content']).trim() || String(obj['error'])
    if (type === 'assistant') return [...announced, ...this.handleAssistant(obj)]
    // A user line the CLI repeats is one it read: a message handed over while the turn ran landed
    // here. The CLI repeats its own lines too (the prompt, a background task's note): not the person's.
    if (type === 'user' && obj['isReplay'] === true) {
      const uuid = obj['uuid']
      const landed = typeof uuid === 'string' ? this.steering.get(uuid) : undefined
      if (landed === undefined) return announced
      this.steering.delete(uuid as string)
      return [...announced, { type: 'steered', ...landed }]
    }
    if (type === 'user') return [...announced, ...this.handleResults(obj)]
    // A subagent's message being written is not the agent's: only its whole message is shown, as the subagent's.
    if (type === 'stream_event') return withinSubagent(obj) !== undefined ? announced : [...announced, ...this.handlePiece(obj['event'])]
    if (type === 'rate_limit_event') {
      const limit = parseRateLimit(obj)
      if (limit?.windows) this.windows = limit.windows
      if (limit?.status === 'rejected') this.rejected = { resetsAt: limit.resetsAt }
      return limit ? [...announced, { type: 'rate-limit', limit }] : announced
    }
    // The work the CLI runs in the background, as a level: every change says the whole set.
    if (type === 'system' && obj['subtype'] === 'background_tasks_changed' && Array.isArray(obj['tasks'])) {
      const gone = this.backgroundTasks(obj['tasks'])
      // What the person's ■ stopped is said where the agent's words are: it may never say so itself.
      const stopped = gone.filter(task => this.stoppedTasks.has(task.id))
      for (const task of stopped) announced.push({ type: 'notice', message: `Background task stopped · ${task.description ?? task.command ?? task.id}` })
      // Idle, the agent is woken by no task the person stopped: what it waits on is said as it goes.
      if (this.idle) {
        if (this.background.size === 0 && stopped.length > 0) this.stoppedAll()
        return [...announced, { type: 'background', tasks: [...this.background.values()] }]
      }
    }
    if (type === 'result') {
      // Resumed after a turn that left work in the background, the CLI first says what became of
      // that work and answers its note itself, with no model call, before it reads the prompt: that
      // result is not this turn's, which would end here, stdin closed, and take no Stop.
      if (obj['num_turns'] === 0 && originOf(obj) === 'task-notification') return announced
      announced.push(...this.saidLoaded())
      const result = obj['result']
      if (typeof result === 'string') this.finalText = result
      // A skill that runs in a subagent of its own, started by its command, says its answer here and nowhere else.
      if (typeof result === 'string' && result.trim() !== '' && !this.said && obj['is_error'] !== true) announced.push({ type: 'text', text: result })
      this.said = false
      this.failed = obj['is_error'] === true || String(obj['subtype'] ?? 'success') !== 'success' ? whyFailed(obj) : undefined
      const usage = parseUsage(obj)
      const window = contextWindowIn(obj, this.model)
      if (usage) this.usage = { ...usage, ...(this.context !== undefined ? { contextTokens: this.context } : {}), ...(window !== undefined ? { contextWindow: window } : {}) }
      // Stopped as it waited on its work in the background, the turn was over there: an agent the
      // CLI woke after does not undo the stop.
      if (this.stopping && this.answered) return announced
      // The agent waits on work it runs in the background: the CLI says a result each time the
      // agent is idle, and the work's end wakes it for another. The turn goes on, and a message
      // sent meanwhile still reaches it. Such a result is not the turn's success: a Stop while it
      // waits is a stop. The result of a turn the person stopped is its end: the work in the
      // background is stopped with it.
      if (this.background.size > 0 && this.asked === undefined && !this.stopping) {
        this.idle = true
        this.idleSucceeded = obj['subtype'] === 'success' && obj['is_error'] !== true
        this.waitOn()
        return [...announced, { type: 'background', tasks: [...this.background.values()] }]
      }
      this.clearWait()
      // Work the agent started in the background as the Stop came ends with the turn too.
      if (this.stopping) this.stopBackground()
      this.succeeded = obj['subtype'] === 'success' && obj['is_error'] !== true
      // The turn's last line: nothing more is coming to answer, so the CLI may exit.
      this.io?.end()
      this.answered = this.asked !== undefined || this.stopping || this.succeeded
      return announced // The `result` event is emitted by the runner after `close`.
    }
    return announced
  }

  /**
   * One piece of the message being written: a text or thinking block starts empty, and each piece
   * of it adds to the text so far. The CLI writes the summary of a thinking block in a few bursts as
   * the model thinks, the first long before the block is whole: said as they come, they let a page
   * say what the agent thinks while it thinks. Tool input comes in pieces too; it is said once whole.
   */
  private handlePiece(event: unknown): DriverEvent[] {
    if (typeof event !== 'object' || event === null) return []
    const e = event as Record<string, unknown>
    if (e['type'] === 'content_block_start') {
      this.partial = ''
      const block = e['content_block']
      this.partialThought = typeof block === 'object' && block !== null && (block as Record<string, unknown>)['type'] === 'thinking'
      return this.partialThought ? [{ type: 'thinking' }] : []
    }
    const delta = e['delta']
    if (e['type'] !== 'content_block_delta' || typeof delta !== 'object' || delta === null) return []
    const d = delta as Record<string, unknown>
    const piece = this.partialThought ? (d['type'] === 'thinking_delta' ? d['thinking'] : undefined) : d['type'] === 'text_delta' ? d['text'] : undefined
    if (typeof piece !== 'string' || piece === '') return []
    const before = this.partial.trim()
    this.partial += piece
    if (!this.partialThought) return [{ type: 'partial', text: this.partial }]
    const thought = this.partial.trim()
    return thought === before ? [] : [{ type: 'partial', text: thought, thought: true }]
  }

  private handleAssistant(obj: Record<string, unknown>): DriverEvent[] {
    const message = obj['message']
    if (typeof message !== 'object' || message === null) return []
    // A subagent's own message: its events are the subagent's, and nothing of it is the agent's —
    // not its text, which is no part of the agent's reply, nor its usage, which is the subagent's
    // conversation and not the agent's.
    const within = withinSubagent(obj)
    const tag = within !== undefined ? { subagent: within } : {}
    // Every assistant message carries the usage of the one model call that wrote it, so the last
    // of them says how full the conversation is now. The `result` line's usage is the turn's total
    // over every call it made, which is a different number and a much bigger one.
    const context = within === undefined ? contextOf((message as Record<string, unknown>)['usage']) : undefined
    const events: DriverEvent[] = within !== undefined ? this.subagentModel(within, (message as Record<string, unknown>)['model']) : []
    // Said as it changes, for the session's context to fill up while the turn goes on: a call's blocks each repeat its usage.
    if (context !== undefined && context !== this.context) events.push({ type: 'context', tokens: context })
    if (context !== undefined) this.context = context
    events.push(...this.turnTokens(message as Record<string, unknown>))
    const content = (message as Record<string, unknown>)['content']
    if (!Array.isArray(content)) return events
    for (const item of content) {
      if (typeof item !== 'object' || item === null) continue
      const block = item as Record<string, unknown>
      if (block['type'] === 'text' && typeof block['text'] === 'string') {
        if (within === undefined) {
          this.assistantText += block['text']
          this.said ||= block['text'].trim() !== ''
        } else this.saidBy.add(within)
        events.push({ type: 'text', text: block['text'], ...tag })
      } else if (block['type'] === 'tool_use' && block['name'] === ASK_TOOL && within === undefined) {
        if (typeof block['id'] === 'string') this.askCalls.add(block['id'])
      } else if (block['type'] === 'tool_use' && typeof block['name'] === 'string') {
        const input = typeof block['input'] === 'object' && block['input'] !== null ? (block['input'] as Record<string, unknown>) : {}
        if (block['name'] === 'Bash' && typeof block['id'] === 'string' && typeof input['command'] === 'string') {
          this.commands.set(block['id'], oneLine(input['command']))
          this.unanswered.add(block['id'])
        }
        events.push({ type: 'action', label: block['name'], ...callGiven(block['name'], input), ...(typeof block['id'] === 'string' ? { id: block['id'] } : {}), ...tag })
        // An `Agent` call is a subagent of its own: said beside its row, never instead of it. The
        // call's id is the subagent's, so its result ends the same row; a call without one cannot
        // be paired with its result and is left as the plain row it always was. One a subagent
        // started is said the same way, beside it.
        if (AGENT_TOOLS.has(block['name']) && typeof block['id'] === 'string') {
          const started = claudeSubagent(block['id'], block['input'], 'working')
          this.subagents.set(block['id'], started)
          events.push(started)
        }
      } else if (block['type'] === 'thinking' && typeof block['thinking'] === 'string' && block['thinking'].trim() !== '') {
        events.push({ type: 'thought', text: block['thinking'].trim(), ...tag })
      }
    }
    return events
  }

  /**
   * The model a subagent runs on, off its first message, when its call did not name one: the call
   * leaves the parent's model unsaid, and the subagent's own message says which model wrote it, so
   * the row is said again with it.
   */
  private subagentModel(id: string, model: unknown): DriverEvent[] {
    const subagent = this.subagents.get(id)
    if (subagent === undefined || subagent.model !== undefined || typeof model !== 'string' || model.trim() === '') return []
    const named = { ...subagent, model: oneLine(model) }
    this.subagents.set(id, named)
    return [named]
  }

  /** What a subagent handed back when it ended, as its own text, when it said nothing that is its text: a handback is no message of its. */
  private reported(id: string, text: unknown): DriverEvent[] {
    if (typeof text !== 'string' || text.trim() === '' || this.saidBy.has(id)) return []
    return [{ type: 'text', text: text.trim(), subagent: id }]
  }

  /**
   * How many tokens the turn's model calls have written, once more with this message: each call counted once, its
   * blocks come as lines of their own. What each call read is no part of it: every call reads the whole conversation
   * again, so a sum of those grew to millions in a turn whose context held 126k.
   */
  private turnTokens(message: Record<string, unknown>): DriverEvent[] {
    const usage = message['usage']
    const written = typeof usage === 'object' && usage !== null ? (usage as Record<string, unknown>)['output_tokens'] : undefined
    const tokens = typeof written === 'number' && Number.isFinite(written) && written > 0 ? written : undefined
    const id = message['id']
    if (tokens === undefined || typeof id !== 'string' || this.callTokens.get(id) === tokens) return []
    this.callTokens.set(id, tokens)
    return [{ type: 'tokens', tokens: [...this.callTokens.values()].reduce((all, one) => all + one, 0) }]
  }

  /** What a task's line says of how far its subagent got, on its row. */
  private subagentUsage(id: string, raw: unknown): DriverEvent[] {
    const subagent = this.subagents.get(id)
    if (subagent === undefined || typeof raw !== 'object' || raw === null) return []
    const usage = raw as Record<string, unknown>
    const named = {
      ...subagent,
      ...(typeof usage['total_tokens'] === 'number' ? { tokens: usage['total_tokens'] } : {}),
      ...(typeof usage['tool_uses'] === 'number' ? { toolUses: usage['tool_uses'] } : {}),
    }
    this.subagents.set(id, named)
    return [named]
  }

  /** The task the CLI runs a subagent as, said on its row again whole: what its ■ stops it by. */
  private subagentTask(id: string, task: string): DriverEvent[] {
    const subagent = this.subagents.get(id)
    if (subagent === undefined || subagent.task === task) return []
    const named = { ...subagent, task }
    this.subagents.set(id, named)
    return [named]
  }

  /** A subagent's row over, said again whole, so a reader replaces the row by its id without having to remember what the first one carried. */
  private endSubagent(id: string, status: 'ended' | 'failed' | 'stopped'): DriverEvent[] {
    const subagent = this.subagents.get(id)
    if (subagent === undefined) return []
    this.subagents.delete(id)
    this.backgrounded.delete(id)
    if (subagent.task !== undefined) this.endedTasks.set(subagent.task, subagent)
    return [{ ...subagent, status }]
  }

  /**
   * The CLI's own line after a tool call: a `user` message whose `tool_result` blocks each name
   * the call (`tool_use_id`) and hold what it gave back. A result with no text says nothing. The
   * line of an edit or a write also says, beside the message, what the call did to the file
   * (`tool_use_result`): that is the result's `changed`. The result of an `Agent` call also ends
   * its subagent's row, failed when the result is an error.
   */
  private handleResults(obj: Record<string, unknown>): DriverEvent[] {
    const message = obj['message']
    if (typeof message !== 'object' || message === null) return []
    const content = (message as Record<string, unknown>)['content']
    if (!Array.isArray(content)) return []
    const events: DriverEvent[] = []
    const within = withinSubagent(obj)
    // The line describes one call: with several results on it, there is no telling whose it is.
    const change = content.length === 1 ? fileChange(obj['tool_use_result']) : undefined
    for (const item of content) {
      if (typeof item !== 'object' || item === null) continue
      const block = item as Record<string, unknown>
      if (block['type'] !== 'tool_result' || typeof block['tool_use_id'] !== 'string') continue
      this.unanswered.delete(block['tool_use_id'])
      if (this.askCalls.has(block['tool_use_id'])) continue
      const text = cutOutput(resultText(block['content']))
      const failed = block['is_error'] === true
      const seen = resultImages(block['content'])
      if (text !== '' || failed || change || seen.length > 0) {
        events.push({ type: 'output', id: block['tool_use_id'], text, ...(failed ? { failed: true as const } : {}), ...(change && !failed ? { changed: [change] } : {}), ...(seen.length > 0 ? { seen } : {}), ...(within !== undefined ? { subagent: within } : {}) })
      }
      // A subagent's call: its row is over, unless the CLI runs it in the background, when the call
      // answers that it began and the row ends with its task. One that failed to begin is over.
      // A report in the call's answer, which may come after its task said it was over.
      events.push(...this.reported(block['tool_use_id'], handBack(resultText(block['content']))))
      if (!this.backgrounded.has(block['tool_use_id']) || failed) events.push(...this.endSubagent(block['tool_use_id'], failed ? 'failed' : 'ended'))
    }
    return events
  }

  /**
   * What the agent runs now and has not finished: each Bash command it waits on, then each task in
   * the background (a command, else what the CLI calls it), in the order they began.
   */
  running(): string[] {
    const waited = [...this.unanswered].map(call => this.commands.get(call)).filter(command => command !== undefined)
    const background = [...this.background.values()].map(task => task.command ?? task.description ?? task.id)
    return [...waited, ...background]
  }

  /** The final turn: the `result` text, falling back to accumulated assistant text. */
  result(): DriverTurn {
    const text = this.finalText || this.assistantText
    return {
      text,
      ...(this.agentProviderSessionId ? { agentProviderSessionId: this.agentProviderSessionId } : {}),
      ...(this.usage ? { usage: this.usage } : {}),
      ...(this.asked ? { question: this.asked } : {}),
      ...(this.stopping && !this.succeeded && this.asked === undefined ? { stopped: true as const } : {}),
    }
  }

  /**
   * What the CLI asks before a tool call runs (`can_use_tool`), answered on stdin. The agent's
   * question is shown to the person, who answers it in the chat, and the turn is stopped on it
   * as Esc stops Claude Code's: a denied question is asked once more in plain words, a stopped
   * one is not. A session in this mode has no other call to ask about; one that comes is refused,
   * as `claude -p` refuses what nobody can approve.
   */
  private handleRequest(obj: Record<string, unknown>): DriverEvent[] {
    const request = obj['request']
    const id = obj['request_id']
    if (typeof request !== 'object' || request === null || typeof id !== 'string') return []
    const asks = request as Record<string, unknown>
    // A request this version does not know is answered still, as failed: unanswered, the CLI would wait for it for ever.
    if (asks['subtype'] !== 'can_use_tool') {
      this.io?.write(JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: id, error: `OpenAgent does not answer ${String(asks['subtype'])} requests` } }))
      return []
    }
    const tool = typeof asks['tool_name'] === 'string' ? asks['tool_name'] : 'the tool'
    if (tool === ASK_TOOL) {
      if (this.asked !== undefined) return []
      const question = askedQuestion(asks['input'])
      if (question !== undefined) {
        this.asked = question
        this.io?.write(JSON.stringify({ type: 'control_request', request_id: `stop-${id}`, request: { subtype: 'interrupt' } }))
        return []
      }
      this.deny(id, 'This question could not be shown. Ask it in your reply instead.')
      return [{ type: 'notice', message: 'OpenAgent could not show a question Claude asked, so it told Claude to ask it in a message instead.' }]
    }
    this.deny(id, `${tool} needs a person's approval, and nobody here can give it.`)
    return []
  }

  private deny(id: string, message: string): void {
    this.io?.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response: { behavior: 'deny', message } } }))
  }
}

/**
 * How much the agent's model holds, as the CLI says it in a turn's result: `modelUsage`, by model,
 * each with its `contextWindow` (`1000000` for `claude-opus-5-5`). The agent's own model's, by the
 * id its `init` line named; with none named, the one model the turn ran. A subagent's model is
 * listed beside it, and is not the conversation's.
 */
export function contextWindowIn(result: Record<string, unknown>, model: string | undefined): number | undefined {
  const used = result['modelUsage']
  if (typeof used !== 'object' || used === null) return undefined
  const entries = Object.entries(used as Record<string, unknown>)
  const entry = model !== undefined ? entries.find(([id]) => id === model)?.[1] : entries.length === 1 ? entries[0]?.[1] : undefined
  const window = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>)['contextWindow'] : undefined
  return typeof window === 'number' && Number.isFinite(window) && window > 0 ? window : undefined
}

/** Why a turn failed, off its `result`: the errors it lists, the CLI's own diagnostics left out, else its text. */
function whyFailed(result: Record<string, unknown>): string | undefined {
  const listed = (Array.isArray(result['errors']) ? result['errors'] : []).filter(error => typeof error === 'string' && !error.startsWith('[ede_diagnostic]'))
  return listed.join('\n').trim() || (typeof result['result'] === 'string' && result['result'].trim()) || undefined
}

/** What a CLI line answers, as its `origin` says: `task-notification` for the note of a task in the background. */
function originOf(obj: Record<string, unknown>): unknown {
  const origin = obj['origin']
  return typeof origin === 'object' && origin !== null ? (origin as Record<string, unknown>)['kind'] : undefined
}

/** Claude Code's own tool for asking the person, given to an agent whose CLI is asked over stdin. */
const ASK_TOOL = 'AskUserQuestion'

/**
 * The questions an AskUserQuestion call asks, from its input: `{questions: [{question, header,
 * options: [{label, description}], multiSelect}]}`. The call may ask up to four at once: the first,
 * with the others as its `next`, which the card asks one after the other.
 */
export function askedQuestion(input: unknown): Question | undefined {
  const questions = typeof input === 'object' && input !== null ? (input as Record<string, unknown>)['questions'] : undefined
  return toolQuestions(questions)
}

/**
 * Pull the account's usage off a `rate_limit_event` line (#517):
 * `{status, resetsAt, rateLimitType}`. The agent emits one per turn, so this is
 * free telemetry — no extra call, no polling. Returns undefined when the payload
 * is missing the parts we'd gate on, so a malformed line stays silent rather
 * than reporting a bogus reset.
 */
function parseRateLimit(obj: Record<string, unknown>): DriverRateLimit | undefined {
  const raw = obj['rate_limit_info']
  if (typeof raw !== 'object' || raw === null) return undefined
  const info = raw as Record<string, unknown>
  const status = info['status']
  const window = info['rateLimitType']
  const resetsAt = info['resetsAt']
  if (typeof status !== 'string' || typeof window !== 'string') return undefined
  if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt)) return undefined
  // The agent reports epoch seconds; `resetsAt` is millis.
  const windows = rateWindows(info['unifiedWindows'])
  return { status, window, resetsAt: resetsAt * 1000, ...(windows.length > 0 ? { windows } : {}) }
}

/**
 * Whether the agent's message is Claude Code refusing the account itself, no limit, as real turns on
 * such accounts said it: its plan ended or a payment is past due ("Claude Code can't use your Claude
 * subscription…", the API's 403 `oauth_not_allowed_for_organization`, #3015), or its login reached
 * its time limit ("Failed to authenticate: this login reached its time limit…", #3179). Any other
 * failed sign-in may pass, so it is none. The kind, not the words, which Claude Code rewords.
 */
function refusal(obj: Record<string, unknown>): boolean {
  if (obj['error'] === 'oauth_org_not_allowed') return true
  return obj['error'] === 'authentication_failed' && (obj['api_error_params'] as Record<string, unknown> | undefined)?.['login_expired'] === true
}

/** When the limit an agent's "You've hit your limit" message is about frees, where the message's `api_error_params` say. */
function limitFrees(obj: Record<string, unknown>): { resetsAt?: number } {
  const params = obj['api_error_params']
  const info = typeof params === 'object' && params !== null ? (params as Record<string, unknown>)['rate_limit_info'] : undefined
  const resetsAt = typeof info === 'object' && info !== null ? (info as Record<string, unknown>)['resetsAt'] : undefined
  return typeof resetsAt === 'number' && Number.isFinite(resetsAt) ? { resetsAt: resetsAt * 1000 } : {}
}

/** The account's windows off a rate-limit line's `unifiedWindows`: `{five_hour: {utilization: 0.02, resetsAt}}`, the share 0-1. */
function rateWindows(raw: unknown): DriverRateWindow[] {
  if (typeof raw !== 'object' || raw === null) return []
  const windows: DriverRateWindow[] = []
  for (const [window, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue
    const { utilization, resetsAt } = value as Record<string, unknown>
    if (typeof utilization !== 'number' || !Number.isFinite(utilization) || typeof resetsAt !== 'number' || !Number.isFinite(resetsAt)) continue
    windows.push({ window, percentUsed: Math.round(utilization * 1000) / 10, resetsAt: resetsAt * 1000 })
  }
  return windows
}

/**
 * How full the conversation was at one model call: the whole prompt it was given (the cached part
 * included) and what it wrote back. `undefined` when the message carries no usage.
 */
export function contextOf(raw: unknown): number | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const usage = raw as Record<string, unknown>
  const num = (key: string): number => {
    const value = usage[key]
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  }
  const total = num('input_tokens') + num('cache_read_input_tokens') + num('cache_creation_input_tokens') + num('output_tokens')
  return total > 0 ? total : undefined
}

/**
 * Pull token + cost accounting off Claude Code's `result` line (#322):
 * `total_cost_usd` plus a `usage` object of token counts. Returns undefined when
 * the line carries neither, so a driver/agent that omits usage stays usage-free.
 */
function parseUsage(obj: Record<string, unknown>): DriverUsage | undefined {
  const cost = obj['total_cost_usd']
  const raw = obj['usage']
  const hasUsage = typeof raw === 'object' && raw !== null
  if (typeof cost !== 'number' && !hasUsage) return undefined
  const usage = (hasUsage ? raw : {}) as Record<string, unknown>
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  // Omit costUsd when there is no price, never 0: a spending limit reads 0 as "free"
  // and undefined as "unknown" (#540), and Codex reports tokens without a price.
  return {
    // Claude Code's `total_cost_usd` is its own session's, resumed or not: 15.67, then 32.47, then 50.22 for three turns of one.
    ...(typeof cost === 'number' && Number.isFinite(cost) ? { costUsd: cost, costSoFar: true as const } : {}),
    inputTokens: num(usage['input_tokens']),
    outputTokens: num(usage['output_tokens']),
    cacheReadTokens: num(usage['cache_read_input_tokens']),
    cacheCreationTokens: num(usage['cache_creation_input_tokens']),
  }
}
