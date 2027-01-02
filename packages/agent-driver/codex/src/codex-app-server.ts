import { codexWindows } from './codex-accounts.js'
import { existsSync } from 'node:fs'
import { type AgentCliParser, type CliIo, type Loaded, type LoadedServer, conversationLines, withInstructions, type SteeredMessage, toolQuestions, callArgument, cutOutput, hunkLines, lineCount, oneLine, imageFile, patchSize, type AccountReading, type BackgroundTask, type Question, type DriverEvent, type DriverRateWindow, type DriverTurn, type DriverUsage, type FileChange } from '@openagt/agent-driver'

// One turn of Codex's app server (`codex app-server`, JSON-RPC over stdio), talked to and read: the
// requests that open the conversation and start the turn, and what Codex sends back, turned into
// the driver's events and the turn they add up to. The process it runs in, and which conversation a
// turn continues, are the session's (`codex.ts`).

/**
 * Codex's sandbox policy for the shell commands the model writes.
 * `workspace-write` is our default: the agent can edit the workspace it was
 * pointed at, but not the rest of the computer. It is the counterpart of Claude
 * Code's `acceptEdits`, and the reason we never pass Codex's
 * `--dangerously-bypass-approvals-and-sandbox`.
 */
export type CodexSandbox = 'read-only' | 'workspace-write' | 'danger-full-access'

/** The agent's command as Codex says it: handed to a shell as one word, quoted where it needs to be, in one piece (`'git status'`) or several (`"it's "'$HOME'`). */
const SHELL_WORD = /^\S*sh -l?c ((?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^\s'"\\])+)$/

/**
 * What a Codex tool item was given, as it was given: the command without the shell wrapper Codex
 * puts around it, the files a change touches, the MCP tool, or the web search.
 */
function codexArgument(item: Record<string, unknown>): string | undefined {
  const command = item['command']
  if (typeof command === 'string') return command.replace(SHELL_WORD, (_, script: string) => script.replace(/'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([\s\S])/g, (_quoted, single?: string, double?: string, escaped?: string) => single ?? double?.replace(/\\([$`"\\])/g, '$1') ?? escaped!))
  const changes = item['changes']
  if (Array.isArray(changes)) {
    const paths = changes.map(c => (typeof c === 'object' && c !== null ? (c as Record<string, unknown>)['path'] : undefined)).filter(p => typeof p === 'string')
    return paths.length > 0 ? paths.join(', ') : undefined
  }
  if (typeof item['server'] === 'string' && typeof item['tool'] === 'string') return `${item['server']}.${item['tool']}`
  if (typeof item['tool'] === 'string' && item['tool'] !== '') return item['tool']
  if (typeof item['query'] === 'string') return item['query']
  // An image the agent viewed (`imageView`): its file.
  if (typeof item['path'] === 'string') return item['path']
  return undefined
}

/**
 * The item types of a collab call — the app-server's own spelling, and the core protocol's name
 * for the same thing, which `codex exec --json` emits. Our driver speaks app-server, so
 * `collabAgentToolCall` is the one that arrives; the other is one string compare and costs nothing.
 */
const COLLAB_ITEMS = new Set(['collabAgentToolCall', 'collab_tool_call'])

/**
 * One file of a Codex change: its path, its kind (`add`, `delete`, `update`, as a word or as
 * `{ type }`) and its `diff`. A changed file's diff is a patch, whose `+` and `-` lines are
 * counted. An added or a deleted file's diff is the file's content when it is no patch: every
 * line of it is added, or removed. A file moved (`update` with a `move_path`) is said by its new path.
 * A change with no path says nothing.
 */
function codexFileChange(raw: unknown): FileChange[] {
  if (typeof raw !== 'object' || raw === null) return []
  const change = raw as Record<string, unknown>
  const path = change['path']
  if (typeof path !== 'string') return []
  const kindOf = change['kind']
  const kind = typeof kindOf === 'string' ? kindOf : typeof kindOf === 'object' && kindOf !== null ? (kindOf as Record<string, unknown>)['type'] : undefined
  const diff = typeof change['diff'] === 'string' ? change['diff'] : ''
  const hunks = hunkLines(diff)
  if (kind === 'add') return [{ path, added: hunks ? patchSize(hunks).added : lineCount(diff), removed: 0, created: true }]
  if (kind === 'delete') return [{ path, added: 0, removed: hunks ? patchSize(hunks).removed : lineCount(diff) }]
  const moved = field(kindOf, 'move_path')
  return [{ path: typeof moved === 'string' && moved !== '' ? moved : path, ...patchSize(hunks ?? []) }]
}

/**
 * A finished search of the web, as its call is said: what it looked for, or what it did with a page
 * it found, which Codex reports as a search too (`action`): opened it, or looked for words in it.
 */
function webSearchCall(item: Record<string, unknown>): { label: string; detail?: string; whole?: string } {
  const action = item['action']
  const said = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined)
  const kind = field(action, 'type')
  const url = said(field(action, 'url'))
  if (kind === 'openPage' && url !== undefined) return { label: 'openPage', ...callArgument(url) }
  const pattern = said(field(action, 'pattern'))
  if (kind === 'findInPage' && pattern !== undefined) return { label: 'findInPage', ...callArgument(pattern) }
  const queries = field(action, 'queries')
  return { label: 'webSearch', ...callArgument(said(item['query']) ?? said(field(action, 'query')) ?? (Array.isArray(queries) ? queries.map(said).find(query => query !== undefined) : undefined)) }
}

/** The one turn a {@link CodexAppServerParser} asks for. */
export interface CodexTurnRequest {
  /** The prompt; one still to come is sent once the conversation is open ({@link CodexSession.ready}). */
  text: string | Promise<string>
  /** The images the prompt goes with, by their names in this computer's image store. */
  images?: readonly string[]
  /** The workspace. */
  cwd: string
  /** A folder of skills Codex has beside the ones it finds from {@link cwd} ({@link DriverStartOptions.skillsFolder}'s `.agents/skills`). */
  skillsRoot?: string
  sandbox: CodexSandbox
  /** The framing, given to a fresh conversation as Codex's developer instructions. */
  framing?: string
  /** Nobody goes back to this conversation: Codex writes no session file of it. */
  unsaved?: true
  model?: string
  /** The conversation to continue; without it, a fresh one starts. */
  resumeId?: string
  /** Makes an event of what Codex loaded for the conversation, which it is asked for then. */
  sayLoaded?: (loaded: Loaded) => DriverEvent
}

/** The instruction files Codex has the agent look for once it works where they apply: a subfolder's. */
export const CODEX_LATER_FILES = ['**/AGENTS.md', '**/AGENTS.override.md']

/**
 * What Codex put before the agent of its MCP servers' own instructions, by the name it gives each one's tools
 * (`mcp__docs`): their first line, which it lists the tools of most models by. It says it nowhere but in the file it
 * keeps the conversation in (`world_state`), whole, then what changed, a server gone as null. A model it hands every tool
 * to reads the instructions with them, whole, and the file has none.
 */
function serverInstructions(conversation: string | undefined): Record<string, string | undefined> {
  let said: Record<string, string | undefined> = {}
  for (const { type, payload } of conversation !== undefined ? conversationLines(conversation, 'world_state') : []) {
    if (type !== 'world_state') continue
    const tools = Object.entries(field(field(payload, 'state'), 'tools') ?? {}).map(([name, text]) => [name, typeof text === 'string' ? text : undefined] as const)
    said = { ...(field(payload, 'full') === true ? {} : said), ...Object.fromEntries(tools) }
  }
  return said
}

/** The skills Codex lists to the agent, in its answer to `skills/list`: the ones switched on, each with where its `SKILL.md` is. */
function skillsIn(result: Record<string, unknown>): Loaded['skills'] {
  const folders = Array.isArray(result['data']) ? result['data'] : []
  return folders
    .flatMap(folder => (Array.isArray(folder?.skills) ? folder.skills : []))
    .flatMap(skill => (typeof skill?.name === 'string' && skill.enabled !== false ? [{ name: skill.name, ...(typeof skill.description === 'string' ? { description: skill.description } : {}), ...(typeof skill.path === 'string' ? { path: skill.path } : {}) }] : []))
}

/**
 * A user message as Codex's app server takes it: the images it goes with first, each by its file
 * on this computer (`localImage`), then the words. An image no longer kept here is said in words in
 * its place, so the message still goes. With no words, the images go alone.
 */
export function userInput(words: string, images: readonly string[] = []): Record<string, unknown>[] {
  const pictures = images.map(name => {
    const path = imageFile(name)
    return existsSync(path) ? { type: 'localImage', path } : { type: 'text', text: '(An image sent with this message is no longer on this computer.)', text_elements: [] }
  })
  return [...pictures, ...(words !== '' || pictures.length === 0 ? [{ type: 'text', text: words, text_elements: [] }] : [])]
}

/**
 * How long the agent's conversation may stay idle on its sub agents, its turn over while they work,
 * before the session ends there: as long as Claude Code's agent may wait on its work in the
 * background (`BACKGROUND_WAIT_MS` there), long enough for a sub agent's full test run.
 */
export const SUBAGENT_WAIT_MS = 30 * 60_000

/**
 * How long the agent's conversation, idle once its last sub agent is over, is given to wake on what
 * that sub agent reported: Codex hands the report to the agent, which starts a turn on it at once.
 * Past this nothing is left to wake it, and its turn is over.
 */
export const SUBAGENT_SETTLE_MS = 5_000

/** How long the parser waits on its sub agents ({@link SUBAGENT_WAIT_MS}, {@link SUBAGENT_SETTLE_MS}); shorter in tests. */
export interface SubagentWaits {
  waitMs?: number
  settleMs?: number
}

/**
 * A sub agent of the agent's own, one Codex thread of the same session (multi-agent v2's
 * `spawn_agent`): how its row says it, and since when it works.
 */
interface SubThread {
  status: 'working' | 'ended' | 'failed' | 'stopped'
  name?: string
  model?: string
  prompt?: string
  since: string
}

/** The name a sub agent's path gives it: `/root/review` is `review`, and the agent itself `root`. */
function agentName(path: unknown): string | undefined {
  if (typeof path !== 'string') return undefined
  const name = path.split('/').filter(part => part !== '').at(-1)
  return name === undefined ? undefined : oneLine(name)
}

/** What Codex says when the account's usage limit stops a turn (codex-cli 0.144.4). */
const USAGE_LIMIT = /you've hit your usage limit/i

/** How Codex says that the account's login ended for good (revoked, expired, used up elsewhere), and not that one request was refused. */
const LOGIN_ENDED = /log out and sign in again/i

/** Items that are the conversation itself, not the agent using a tool. */
const NOT_TOOLS = new Set(['userMessage', 'agentMessage', 'reasoning'])

/** The try of one request that the chat says: the ones before it come within a second or two. */
const RETRIES_SAID_AT = 3

/** A message one of the person's own hooks stopped: Codex never reads it, and the turn ends at once with nothing said. Why, in the hook's words; none for any other hook. */
function droppedNotice(run: unknown): string | undefined {
  const status = field(run, 'status')
  if (field(run, 'eventName') !== 'userPromptSubmit' || (status !== 'blocked' && status !== 'stopped')) return undefined
  const entries = field(run, 'entries')
  const why = (Array.isArray(entries) ? entries : []).filter(entry => ['stop', 'feedback'].includes(String(field(entry, 'kind')))).map(entry => String(field(entry, 'text')))
  return `A hook in your Codex settings blocked this message, so Codex did not read it${why.length > 0 ? `: ${oneLine(why.join(' '))}` : ''}`
}

/** A field of a JSON object, when `value` is one. */
function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined
}

/**
 * Talks to `codex app-server` (JSON-RPC, one JSON message per line, over stdio) for one turn, and
 * reads what it sends back. The exchange, as observed on codex-cli 0.144.4:
 * ```
 * → {"id":1,"method":"initialize","params":{"clientInfo":{...}}}         ← {"id":1,"result":{...}}
 * → {"method":"initialized"}
 * → {"id":2,"method":"thread/start","params":{"cwd":...}}                ← {"id":2,"result":{"thread":{"id":"01a0..."},"model":"gpt-5.5",...}}
 *   (or "thread/resume" with the threadId)
 * → {"id":3,"method":"turn/start","params":{"threadId":...,"input":[...]}} ← {"id":3,"result":{"turn":{"id":"01a1..."}}}
 * ← {"method":"item/started","params":{"item":{"type":"commandExecution","command":"/bin/zsh -lc 'ls'",...}}}
 * ← {"method":"item/agentMessage/delta","params":{"itemId":"msg_1","delta":"Crea"}}
 * ← {"method":"item/completed","params":{"item":{"type":"agentMessage","id":"msg_1","text":"Created hello.txt"}}}
 * ← {"method":"thread/tokenUsage/updated","params":{"turnId":"01a1...","tokenUsage":{"last":{"inputTokens":13686,...}}}}
 * ← {"method":"turn/completed","params":{"turn":{"status":"completed"|"failed"|"interrupted","error":{"message":...}}}}
 * ```
 * Closing stdin ends the server at once, turn or no turn, so it is closed only once the turn has
 * completed, or a request was refused.
 *
 * Every notification names its thread (`threadId`). A sub agent the agent starts (multi-agent v2's
 * `spawn_agent`, said as a `subAgentActivity` item) is a thread of its own in the same server, and
 * its turns, messages and calls arrive on that thread: they are that sub agent's, said with its id
 * as their `subagent`, and never the turn's. Its own turn's end is not the agent's. The agent's turn
 * may end while a sub agent works: Codex then hands the agent the sub agent's report, which starts
 * the agent's next turn, and the session goes on until that one is over.
 */
export class CodexAppServerParser implements AgentCliParser {
  private io: CliIo | undefined
  private nextId = 0
  private readonly pending = new Map<number, (result: Record<string, unknown>) => DriverEvent[]>()
  private text = ''
  /** The message being written, as far as its pieces have got. */
  private partial = ''
  private agentProviderSessionId: string | undefined
  private turnId: string | undefined
  private usage: DriverUsage | undefined
  /** How full the conversation was at the last model call of this turn. */
  private context: number | undefined
  private failed: string | undefined
  private ended = false
  /** The account's windows as the turn last said them (`account/rateLimits/updated`). */
  private windows: DriverRateWindow[] | undefined
  /** Whether the account's usage limit is what ended the turn. */
  private stoppedByLimit = false
  /** What Codex said when the account's login had ended, which no other turn on it can get past. */
  private loginEnded: string | undefined
  /** The question the agent asked with request_user_input or request_user_input_async, which the turn was stopped on. */
  private asked: Question | undefined
  /** The person asked for the turn to end ({@link stop}): an interrupted end is that stop. */
  private stopping = false
  /** The turn ended interrupted, on the person's Stop. */
  private interrupted = false
  /** The messages handed over that the agent has not read yet, by their ids. */
  private readonly steering = new Map<unknown, DriverEvent>()
  /** The agent's sub agents, by their threads. */
  private readonly subThreads = new Map<string, SubThread>()
  /** The commands the agent and its sub agents run now, by their items' ids, each as it wrote it. */
  private readonly commands = new Map<string, string>()
  /** The MCP servers Codex started for the conversation, by name. */
  private readonly servers = new Map<string, LoadedServer>()
  /** What Codex loaded beside them, once it answered, and whether it was said. */
  private loaded: Omit<Loaded, 'servers'> | undefined
  private toldLoaded = false
  /** The file Codex keeps the conversation in. */
  private conversation: string | undefined
  /** The sub agents' turns this process saw start: the ones whose tokens are this session's. */
  private readonly subTurns = new Set<string>()
  /** The agent's turn completed while sub agents worked: it waits for their reports to wake it. */
  private idle = false
  /** That Codex tries again by itself was said, and nothing came since. */
  private saidRetry = false
  /** Ends the agent's wait on its sub agents ({@link SUBAGENT_WAIT_MS}, {@link SUBAGENT_SETTLE_MS}). */
  private waitTimer: ReturnType<typeof setTimeout> | undefined
  private readonly waitMs: number
  private readonly settleMs: number

  constructor(
    private readonly turn: CodexTurnRequest,
    waits: SubagentWaits = {},
  ) {
    this.waitMs = waits.waitMs ?? SUBAGENT_WAIT_MS
    this.settleMs = waits.settleMs ?? SUBAGENT_SETTLE_MS
  }

  /**
   * Hand the agent a message while its turn runs (`turn/steer`): Codex adds it to the turn under
   * way, and the agent reads it at its next step. Taken, it has landed; refused (the turn ended
   * meanwhile), it waits for the turn's end with the rest.
   */
  steer(message: SteeredMessage): boolean {
    // Idle on its sub agents, the agent has no turn to add to: the message waits for the session's end.
    if (this.ended || this.stopping || this.idle || this.agentProviderSessionId === undefined || this.turnId === undefined) return false
    const { words, images, ...said } = message
    // Taken is not read: Codex holds it for the agent's next step, and drops it when the turn is interrupted before.
    this.steering.set(message.id, { type: 'steered', ...said, ...(images !== undefined && images.length > 0 ? { images } : {}) })
    this.request('turn/steer', { threadId: this.agentProviderSessionId, expectedTurnId: this.turnId, clientUserMessageId: message.id, input: userInput(words, images) }, () => [], () => [])
    return true
  }

  /** The person's Stop (`turn/interrupt`): the turn ends where it is, and is over. */
  stop(): boolean {
    if (this.ended || this.agentProviderSessionId === undefined || this.turnId === undefined) return false
    this.stopping = true
    // No turn to interrupt: the session ends here, and its sub agents with it.
    if (this.idle) {
      this.interrupted = true
      this.end()
      return true
    }
    // Refused (Codex is too busy, its turn did not begin yet): the session ends here all the same, and its turn with it.
    this.request('turn/interrupt', { threadId: this.agentProviderSessionId, turnId: this.turnId }, () => [], () => {
      this.interrupted = true
      return this.end()
    })
    return true
  }

  /** The turn is settled, however it ended: no timer of the wait on sub agents holds the process. */
  over(): void {
    this.clearWait()
  }

  /** The conversation the turn continues, when it continues one. */
  get resumeId(): string | undefined {
    return this.turn.resumeId
  }

  /**
   * What the turn said of the account it ran on, once it is over. Its limit frees at the latest
   * reset of a window it filled: none when no window said it is full. The conversation is there as
   * soon as Codex said it: what a next account continues.
   */
  accountReading(): AccountReading {
    const full = (this.windows ?? []).filter(w => w.percentUsed >= 100).map(w => w.resetsAt)
    return {
      limited: this.stoppedByLimit,
      ...(full.length > 0 ? { resetsAt: Math.max(...full) } : {}),
      ...(this.windows ? { windows: this.windows } : {}),
      ...(this.agentProviderSessionId !== undefined ? { agentProviderSessionId: this.agentProviderSessionId } : {}),
      ...(this.loginEnded !== undefined ? { refused: this.loginEnded } : {}),
    }
  }

  converse(io: CliIo): void {
    this.io = io
    this.request('initialize', { clientInfo: { name: 'agent-driver', version: '1' } }, () => {
      this.send({ method: 'initialized' })
      // No approval is ever asked: a turn nobody watches could not answer one. The sandbox is what
      // bounds the agent.
      const thread = {
        cwd: this.turn.cwd,
        approvalPolicy: 'never',
        sandbox: this.turn.sandbox,
        ...(this.turn.model ? { model: this.turn.model } : {}),
      }
      const onThread = (result: Record<string, unknown>) => this.onThread(result)
      // Before the conversation opens, which is when Codex reads its skills.
      if (this.turn.skillsRoot !== undefined) this.request('skills/extraRoots/set', { extraRoots: [this.turn.skillsRoot] }, () => [], () => [])
      if (this.turn.resumeId !== undefined) this.request('thread/resume', { ...thread, threadId: this.turn.resumeId }, onThread)
      else this.request('thread/start', { ...thread, ...(this.turn.framing ? { developerInstructions: this.turn.framing } : {}), ...(this.turn.unsaved ? { ephemeral: true } : {}) }, onThread)
      return []
    })
  }

  push(line: string): DriverEvent[] {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(line) as Record<string, unknown>
    } catch {
      return [] // Banners and other noise: not every line is a message.
    }
    // `null` parses, so the catch above lets it through and every field read below throws — from
    // inside a readline handler, where nothing catches it. Noise is noise whatever it parses to.
    if (typeof msg !== 'object' || msg === null) return []
    const method = msg['method']
    const id = msg['id']
    if (typeof method !== 'string') return typeof id === 'number' ? this.onResponse(id, msg) : []
    // A request of the server's own. The agent's question is shown to the person, who answers it
    // in the chat, and the turn is stopped on it, as Claude Code's is; an approval, or a question
    // no card can ask, is refused: nobody is there to answer it.
    if (id !== undefined) {
      // A sub agent's question has nobody to answer it: its row says what it does, and no card asks for it.
      const question = method === ASK_REQUEST && this.asked === undefined && this.subThreadOf(msg['params']) === undefined ? codexQuestion(msg['params']) : undefined
      if (question === undefined) {
        this.send({ id, error: { code: -32601, message: 'agent-driver answers no requests' } })
        return []
      }
      const turnId = field(msg['params'], 'turnId')
      this.stopOn(question, typeof turnId === 'string' ? turnId : this.turnId)
      return []
    }
    const params = msg['params']
    return typeof params === 'object' && params !== null ? this.onNotification(method, params as Record<string, unknown>) : []
  }

  failure(): string | undefined {
    if (this.failed !== undefined) return this.failed
    // Output that stopped before the turn ended: failed, for a reason it never said.
    return this.ended ? undefined : ''
  }

  result(): DriverTurn {
    // Tokens but no `costUsd`: Codex prices nothing, and a `$0` would read as free
    // rather than as "we don't know" (#540).
    return {
      text: this.text,
      ...(this.agentProviderSessionId ? { agentProviderSessionId: this.agentProviderSessionId } : {}),
      ...(this.usage ? { usage: { ...this.usage, ...(this.context !== undefined ? { contextTokens: this.context } : {}) } } : {}),
      ...(this.asked ? { question: this.asked } : {}),
      ...(this.interrupted && this.asked === undefined ? { stopped: true as const } : {}),
    }
  }

  private onThread(result: Record<string, unknown>): DriverEvent[] {
    const threadId = field(result['thread'], 'id')
    if (typeof threadId !== 'string') return this.end('Codex started no conversation')
    // Announced at once: a turn that is stopped or fails before its result must not take the id,
    // the handle a later resume needs, with it.
    this.agentProviderSessionId = threadId
    const start = (text: string) => this.request('turn/start', { threadId, input: userInput(text, this.turn.images) }, started => this.onTurn(started['turn']))
    if (typeof this.turn.text === 'string') start(this.turn.text)
    else void this.turn.text.then(start)
    const path = field(result['thread'], 'path')
    if (typeof path === 'string') this.conversation = path
    this.askLoaded(Array.isArray(result['instructionSources']) ? result['instructionSources'].filter(path => typeof path === 'string') : [])
    const events: DriverEvent[] = [{ type: 'agent-provider-session', agentProviderSessionId: threadId }]
    // The model the conversation runs on, by Codex's own id, even when none was picked, and how
    // hard it thinks when that was set: picked, or in the person's config; none for the model's own.
    const model = result['model']
    const effort = result['reasoningEffort']
    if (typeof model === 'string' && model !== '') events.push({ type: 'model', model, ...(typeof effort === 'string' && effort !== '' ? { effort } : {}) })
    return events
  }

  /** Ask Codex for its skills (`skills/list`), to be said with the instruction files it named as the conversation opened; those alone when it refuses. */
  private askLoaded(files: string[]): void {
    if (!this.turn.sayLoaded) return
    const loaded = (skills: Loaded['skills']): DriverEvent[] => {
      this.loaded = { files, skills }
      return []
    }
    this.request('skills/list', { cwds: [this.turn.cwd] }, result => loaded(skillsIn(result)), () => loaded([]))
  }

  /** What Codex loaded: said once the agent is at work, what it read of its MCP servers written down by then, and as the turn ends, for a server slow to start. */
  private saidLoaded(): DriverEvent[] {
    if (!this.turn.sayLoaded || !this.loaded) return []
    this.toldLoaded = true
    const instructions = serverInstructions(this.conversation)
    return [this.turn.sayLoaded({ ...this.loaded, servers: withInstructions([...this.servers.values()], name => instructions[`mcp__${name.replace(/\W/g, '_')}`]) })]
  }

  /** An MCP server of the conversation's, as Codex starts it, then as that went. */
  private onServer({ name, status, failureReason }: Record<string, unknown>): void {
    if (typeof name !== 'string') return
    const without = failureReason === 'reauthenticationRequired' ? 'login' : status === 'failed' || status === 'cancelled' ? 'connection' : undefined
    this.servers.set(name, { name, ...(without !== undefined ? { without } : {}) })
  }

  /** The turn this process runs, from whichever says it first: the answer to `turn/start`, or `turn/started`. */
  private onTurn(turn: unknown): DriverEvent[] {
    const turnId = field(turn, 'id')
    if (typeof turnId === 'string') this.turnId ??= turnId
    return []
  }

  /** The sub agent's thread a message comes from, when it is not the agent's own. */
  private subThreadOf(params: unknown): string | undefined {
    const thread = field(params, 'threadId')
    return typeof thread === 'string' && this.agentProviderSessionId !== undefined && thread !== this.agentProviderSessionId ? thread : undefined
  }

  private onNotification(method: string, params: Record<string, unknown>): DriverEvent[] {
    const sub = this.subThreadOf(params)
    if (sub !== undefined) return this.onSubNotification(sub, method, params)
    const loaded = method === 'turn/completed' || (method.startsWith('item/') && !this.toldLoaded) ? this.saidLoaded() : []
    return [...loaded, ...this.onOwnNotification(method, params)]
  }

  /** What the agent's own thread says. */
  private onOwnNotification(method: string, params: Record<string, unknown>): DriverEvent[] {
    switch (method) {
      case 'mcpServer/startupStatus/updated':
        this.onServer(params)
        return []
      case 'turn/started': {
        // The agent woke on its sub agents' reports: this turn is the one the session waits on now.
        if (!this.idle) return this.onTurn(params['turn'])
        const turnId = field(params['turn'], 'id')
        if (typeof turnId === 'string') this.turnId = turnId
        this.idle = false
        this.clearWait()
        return [{ type: 'background', tasks: [] }]
      }
      case 'item/agentMessage/delta': {
        const delta = params['delta']
        if (typeof delta !== 'string' || delta === '') return []
        this.partial += delta
        return [{ type: 'partial', text: this.partial }]
      }
      case 'thread/tokenUsage/updated': {
        // A resumed conversation first repeats its last turn's reading: only this turn's count.
        if (this.turnId === undefined || params['turnId'] !== this.turnId) return []
        // `last` is one model call; a turn makes several, and its usage is their sum. How full
        // the conversation is, though, is that one call's prompt and answer — the newest reading
        // wins rather than being added, or a long turn would read as a window many times over.
        const last = parseCodexUsage(field(params['tokenUsage'], 'last'))
        if (!last) return []
        this.usage = addUsage(this.usage, last)
        const tokens = last.inputTokens + last.cacheReadTokens + last.cacheCreationTokens + last.outputTokens || recounted(params['tokenUsage'])
        if (tokens === 0) return []
        this.context = tokens
        return [{ type: 'context', tokens }]
      }
      case 'account/rateLimits/updated': {
        const windows = codexWindows(params['rateLimits'])
        if (windows.length > 0) this.windows = windows
        return []
      }
      case 'turn/completed': {
        const status = field(params['turn'], 'status')
        // Over, unless sub agents still work: their reports wake the agent for another turn.
        if (status === 'completed' && this.asked === undefined && !this.stopping && this.working().length > 0) return this.waitOnSubagents()
        // Stopped on the agent's question: asked, and over.
        if (status === 'completed' || (status === 'interrupted' && this.asked !== undefined)) return this.end()
        // Stopped by the person: over too.
        if (status === 'interrupted' && this.stopping) {
          this.interrupted = true
          return this.end()
        }
        const error = field(params['turn'], 'error')
        // Codex's own word for it, and its sentence ("You've hit your usage limit…") when an older one says no word.
        const info = field(error, 'codexErrorInfo')
        const message = field(error, 'message')
        if (info === 'usageLimitExceeded' || (info == null && typeof message === 'string' && USAGE_LIMIT.test(message))) this.stoppedByLimit = true
        if (info === 'unauthorized' && typeof message === 'string' && LOGIN_ENDED.test(message)) this.loginEnded = message.trim()
        return [...this.limitHit(), ...this.end(typeof message === 'string' && message.trim() !== '' ? codexErrorMessage(message.trim()) : `Codex's turn ended ${typeof status === 'string' ? status : 'without finishing'}`)]
      }
      case 'item/started':
      case 'item/completed':
        return this.onItem(method === 'item/completed', params['item'])
      case 'error':
        return this.onRetry(params)
      case 'hook/completed': {
        const message = droppedNotice(params['run'])
        return message !== undefined ? [{ type: 'notice', message }] : []
      }
      default:
        return []
    }
  }

  /** The window whose limit stopped the turn, the one that frees last: what the chat says it stopped at, and until when. */
  private limitHit(): DriverEvent[] {
    const full = this.stoppedByLimit ? (this.windows ?? []).filter(w => w.percentUsed >= 100).sort((a, b) => b.resetsAt - a.resetsAt)[0] : undefined
    return full !== undefined ? [{ type: 'rate-limit', limit: { status: 'rejected', window: full.window, resetsAt: full.resetsAt, windows: this.windows! } }] : []
  }

  /**
   * Codex lost its connection and tries again by itself: said once it did so a few times, or waits for the network, which it does
   * without an end. A busy service says when to ask again, minutes later too, and Codex waits for that: said at once.
   */
  private onRetry(params: Record<string, unknown>): DriverEvent[] {
    const message = String(field(params['error'], 'message'))
    const tries = /(\d+)\s*\/\s*\d+/.exec(message)?.[1]
    const info = field(params['error'], 'codexErrorInfo')
    const busy = info === 'serverOverloaded' || field(field(info, 'responseStreamDisconnected'), 'httpStatusCode') === 429
    if (params['willRetry'] !== true || this.saidRetry || (!busy && tries !== undefined && Number(tries) < RETRIES_SAID_AT)) return []
    this.saidRetry = true
    const why = field(params['error'], 'additionalDetails')
    return [{ type: 'notice', message: `${busy ? "Codex's service is busy, so Codex is waiting to retry" : 'Codex lost its connection and is retrying'}: ${oneLine(typeof why === 'string' && why.trim() !== '' ? why : message)}` }]
  }

  /** What a sub agent's own thread says: its turns, which are its own, and its steps, which are said as its. */
  private onSubNotification(thread: string, method: string, params: Record<string, unknown>): DriverEvent[] {
    switch (method) {
      case 'turn/started': {
        const turnId = field(params['turn'], 'id')
        if (typeof turnId === 'string') this.subTurns.add(turnId)
        return this.subStatus(thread, 'working')
      }
      case 'turn/completed': {
        const status = field(params['turn'], 'status')
        return [...this.subStatus(thread, status === 'completed' ? 'ended' : status === 'interrupted' ? 'stopped' : 'failed'), ...this.settle()]
      }
      case 'thread/tokenUsage/updated': {
        // Its tokens are the session's too; how full the agent's own conversation is, they say nothing of.
        const turnId = params['turnId']
        const last = typeof turnId === 'string' && this.subTurns.has(turnId) ? parseCodexUsage(field(params['tokenUsage'], 'last')) : undefined
        if (last) this.usage = addUsage(this.usage, last)
        return []
      }
      case 'item/started':
      case 'item/completed':
        return [...(this.subThreads.has(thread) ? [] : this.subStatus(thread, 'working')), ...this.onItem(method === 'item/completed', params['item'], thread)]
      default:
        return []
    }
  }

  /**
   * A sub agent's row, said again when it changed: its status, and its name and model once known.
   * A thread first heard of by its own messages is a sub agent that works.
   */
  private subStatus(thread: string, status: SubThread['status'], said: { name?: string | undefined; model?: string | undefined; prompt?: string | undefined } = {}): DriverEvent[] {
    const was = this.subThreads.get(thread)
    const name = said.name ?? was?.name
    const model = said.model ?? was?.model
    const prompt = said.prompt ?? was?.prompt
    if (was !== undefined && was.status === status && was.name === name && was.model === model && was.prompt === prompt) return []
    const row = { status, ...(name !== undefined ? { name } : {}), ...(model !== undefined ? { model } : {}), ...(prompt !== undefined ? { prompt } : {}) }
    this.subThreads.set(thread, { ...row, since: was?.since ?? new Date().toISOString() })
    return [{ type: 'subagent', id: thread, ...row }]
  }

  /**
   * A `subAgentActivity` item: a sub agent started, or over, or a message between two agents —
   * on `from`'s thread, a sub agent's when it is not the agent's own.
   */
  private onSubAgentActivity(item: Record<string, unknown>, from: string | undefined): DriverEvent[] {
    const thread = item['agentThreadId']
    if (typeof thread !== 'string' || thread === '') return []
    const name = agentName(item['agentPath'])
    const model = typeof item['model'] === 'string' && item['model'].trim() !== '' ? oneLine(item['model']) : undefined
    const id = item['id']
    switch (item['kind']) {
      case 'started':
        return this.subStatus(thread, 'working', { name, model })
      case 'completed':
        // Over: as its own turn said, when that failed.
        return [...this.subStatus(thread, this.subThreads.get(thread)?.status === 'failed' ? 'failed' : 'ended', { name, model }), ...this.settle()]
      case 'interrupted':
        return [...this.subStatus(thread, 'stopped', { name, model }), ...this.settle()]
      case 'interacted': {
        if (typeof id !== 'string') return []
        const by = from !== undefined ? { subagent: from } : {}
        return [
          { type: 'action', label: 'message', ...(name !== undefined ? { detail: name } : {}), id, ...by },
          { type: 'output', id, text: '', ...by },
        ]
      }
      default:
        return []
    }
  }

  /**
   * A collab call of an older multi-agent Codex, over: the agents it started are its sub agents, by the
   * threads they are, which say the rest themselves. A wait on them, a message to one or its end says nothing more.
   */
  private onCollab(item: Record<string, unknown>): DriverEvent[] {
    const threads = item['receiverThreadIds']
    if (item['tool'] !== 'spawnAgent' || !Array.isArray(threads)) return []
    const said = { model: typeof item['model'] === 'string' && item['model'].trim() !== '' ? oneLine(item['model']) : undefined, prompt: typeof item['prompt'] === 'string' && item['prompt'].trim() !== '' ? cutOutput(item['prompt']) : undefined }
    // None started: a row of the call's own says so.
    if (item['status'] === 'failed') return [{ type: 'subagent', id: String(item['id']), status: 'failed', ...(said.prompt !== undefined ? { prompt: said.prompt } : {}) }]
    return threads.flatMap(thread => this.subStatus(String(thread), this.subThreads.get(String(thread))?.status ?? 'working', said))
  }

  /** What the agent runs now and has not finished: its commands as it wrote them, and its sub agents at work, each by its name. */
  running(): string[] {
    const agents = [...this.subThreads.values()].filter(sub => sub.status === 'working').map(sub => (sub.name !== undefined ? `the sub agent ${sub.name}` : 'a sub agent'))
    return [...this.commands.values(), ...agents]
  }

  /** The sub agents that work now, as the work the agent waits on. */
  private working(): BackgroundTask[] {
    return [...this.subThreads].filter(([, sub]) => sub.status === 'working').map(([id, sub]) => ({ id, ...(sub.name !== undefined ? { description: sub.name } : {}), since: sub.since }))
  }

  /** The agent's turn is over and its sub agents work: it waits for them, at most {@link SUBAGENT_WAIT_MS}. */
  private waitOnSubagents(): DriverEvent[] {
    this.idle = true
    this.armWait(this.waitMs)
    return [{ type: 'background', tasks: this.working() }]
  }

  /** A sub agent is over: once none works, the idle agent is given {@link SUBAGENT_SETTLE_MS} to wake on their reports. */
  private settle(): DriverEvent[] {
    if (this.idle && this.working().length === 0) this.armWait(this.settleMs)
    return []
  }

  private armWait(ms: number): void {
    this.clearWait()
    // A transcript read after the fact has no turn to end.
    if (!this.io) return
    this.waitTimer = setTimeout(() => {
      this.waitTimer = undefined
      if (this.idle && !this.ended) this.end()
    }, ms)
    // Not unref'd: it is what ends the session, so it holds the process until then.
  }

  private clearWait(): void {
    if (this.waitTimer !== undefined) clearTimeout(this.waitTimer)
    this.waitTimer = undefined
  }

  /** One item, the agent's own, or the sub agent's of `subagent`'s thread. */
  private onItem(completed: boolean, raw: unknown, subagent?: string): DriverEvent[] {
    if (typeof raw !== 'object' || raw === null) return []
    const item = raw as Record<string, unknown>
    const type = item['type']
    if (typeof type !== 'string') return []
    const by = subagent !== undefined ? { subagent } : {}
    if (type === 'userMessage') {
      const read = this.steering.get(item['clientId'])
      this.steering.delete(item['clientId'])
      return read !== undefined ? [read] : []
    }
    // It works again: a wait on the network after this is another one.
    this.saidRetry = false
    if (type === 'agentMessage') {
      if (subagent === undefined) this.partial = ''
      const text = item['text']
      if (!completed || typeof text !== 'string' || text.trim() === '') return []
      // A sub agent's message is its own, never the agent's answer.
      if (subagent !== undefined) return [{ type: 'text', text, subagent }]
      // The agent's call of request_user_input_async, which Codex answers at once and says as a
      // message holding its questions written out: the card asks them, and the turn stops on them,
      // as on request_user_input. The answer comes back as the next message, as that tool says.
      const question = this.asked === undefined ? codexAsyncQuestion(item['questions']) : undefined
      if (question !== undefined) {
        this.stopOn(question, this.turnId)
        return []
      }
      // Codex narrates in several messages; the last is its answer, and the
      // rest are progress. Keep the last as the turn, stream them all.
      this.text = text
      return [{ type: 'text', text }]
    }
    if (type === 'reasoning') {
      // Codex's summary of its thinking: a one-line headline, sometimes a few.
      const summary = item['summary']
      // One with no words under its headline has an empty comment there.
      const text = Array.isArray(summary) ? summary.filter(s => typeof s === 'string').join('\n').replace(/\s*<!--\s*-->/g, '').trim() : ''
      return completed && text !== '' ? [{ type: 'thought', text, ...by }] : []
    }
    // A sub agent started, over, or messaged: its row says it, said once the item is whole.
    if (type === 'subAgentActivity') return completed ? this.onSubAgentActivity(item, subagent) : []
    // Any other item is the agent using a tool: its kind, and what it did.
    if (NOT_TOOLS.has(type)) return []
    const id = item['id']
    if (type === 'commandExecution' && typeof id === 'string') {
      if (completed) this.commands.delete(id)
      else if (typeof item['command'] === 'string') this.commands.set(id, codexArgument(item)!)
    }
    // A search of the web says what it looked for only once it is over: said then, whole.
    if (type === 'webSearch') return completed ? [{ type: 'action', ...webSearchCall(item), ...(typeof id === 'string' ? { id } : {}), ...by }] : []
    if (COLLAB_ITEMS.has(type)) return completed ? this.onCollab(item) : []
    if (!completed) return [{ type: 'action', label: type, ...callArgument(codexArgument(item)), ...(typeof id === 'string' ? { id } : {}), ...by }]
    if (typeof id !== 'string') return []
    // A change to files that finished reports each file and its patch. A change that did not go
    // through changed none.
    const refused = item['status'] === 'failed' || item['status'] === 'declined'
    if (Array.isArray(item['changes'])) {
      if (refused) return [{ type: 'output', id, text: '', failed: true, ...by }]
      const changed = item['changes'].flatMap(codexFileChange)
      return changed.length > 0 ? [{ type: 'output', id, text: '', changed, ...by }] : []
    }
    // An MCP tool gives back words and images, or says why it failed.
    if (type === 'mcpToolCall') {
      const content = field(item['result'], 'content')
      const blocks: unknown[] = Array.isArray(content) ? content : []
      const text = cutOutput([field(item['error'], 'message'), ...blocks.map(block => field(block, 'text'))].filter(said => typeof said === 'string').join('\n'))
      const seen = blocks.flatMap(block => (field(block, 'type') === 'image' ? [{ mediaType: String(field(block, 'mimeType')), data: String(field(block, 'data')) }] : []))
      return text !== '' || seen.length > 0 || refused ? [{ type: 'output', id, text, ...(refused ? { failed: true as const } : {}), ...(seen.length > 0 ? { seen } : {}), ...by }] : []
    }
    // An image the agent viewed gave it the file's picture: the log keeps it, for the chat to show.
    if (type === 'imageView' && typeof item['path'] === 'string') return [{ type: 'output', id, text: '', seen: [{ path: item['path'] }], ...by }]
    // One it made: Codex saves it, and says where.
    if (type === 'imageGeneration') return [{ type: 'output', id, text: '', ...(refused || field(item, 'failure') ? { failed: true as const } : {}), ...(typeof item['savedPath'] === 'string' ? { seen: [{ path: item['savedPath'] }] } : {}), ...by }]
    // A command that finished reports all it printed, and its exit code. Other tools report neither.
    const printed = item['aggregatedOutput']
    const exitCode = item['exitCode']
    const failed = refused || (typeof exitCode === 'number' && exitCode !== 0)
    const text = typeof printed === 'string' ? cutOutput(printed) : ''
    if (text === '' && !failed) return []
    return [{ type: 'output', id, text, ...(failed ? { failed: true as const } : {}), ...(typeof exitCode === 'number' ? { exitCode } : {}), ...by }]
  }

  /** The agent's question, asked: the card shows it, and the turn is stopped on it as the person's Stop stops it. */
  private stopOn(question: Question, turnId: string | undefined): void {
    this.asked = question
    this.request('turn/interrupt', { threadId: this.agentProviderSessionId, turnId }, () => [])
  }

  private onResponse(id: number, msg: Record<string, unknown>): DriverEvent[] {
    const then = this.pending.get(id)
    if (!then) return []
    this.pending.delete(id)
    const refused = this.refused.get(id)
    this.refused.delete(id)
    const error = msg['error']
    if (typeof error === 'object' && error !== null && refused) return refused()
    if (typeof error === 'object' && error !== null) {
      const message = field(error, 'message')
      return this.end(typeof message === 'string' && message.trim() !== '' ? codexErrorMessage(message.trim()) : 'Codex refused the request')
    }
    const result = msg['result']
    return then(typeof result === 'object' && result !== null ? (result as Record<string, unknown>) : {})
  }

  /** A request whose refusal is not the turn's failure: what happens then instead. */
  private readonly refused = new Map<number, () => DriverEvent[]>()

  private request(method: string, params: Record<string, unknown>, then: (result: Record<string, unknown>) => DriverEvent[], refused?: () => DriverEvent[]): void {
    const id = ++this.nextId
    this.pending.set(id, then)
    if (refused) this.refused.set(id, refused)
    this.send({ id, method, params })
  }

  private send(msg: Record<string, unknown>): void {
    this.io?.write(JSON.stringify(msg))
  }

  /** The turn is over, or failed with `reason`: stdin closes, and with it the server. */
  private end(reason?: string): DriverEvent[] {
    if (reason !== undefined) this.failed ??= reason
    this.ended = true
    this.idle = false
    this.clearWait()
    this.io?.end()
    return []
  }
}

/** The server request request_user_input arrives as. */
const ASK_REQUEST = 'item/tool/requestUserInput'

/**
 * The questions a request_user_input request asks, from its params: `{questions: [{id, header,
 * question, isOther, isSecret, options: [{label, description}]}]}`. Every one, as with Claude
 * Code's: the first, with the others as its `next`. One that asks for a secret is no card's to ask,
 * and the request is refused.
 */
export function codexQuestion(params: unknown): Question | undefined {
  const questions = field(params, 'questions')
  if (Array.isArray(questions) && questions.some(question => field(question, 'isSecret') === true)) return undefined
  return toolQuestions(questions)
}

/**
 * The questions a request_user_input_async call asks, from the agent message Codex says the call as
 * (codex-cli 0.177.4): `[{title, options}]`, each option a label alone, "the recommended answer
 * first". Read as request_user_input's are: the first, with the others as its `next`; the option
 * whose label ends "(Recommended)" is the recommended one, else the first. None when any has nothing
 * to pick, a question only words answer: no card asks it.
 */
export function codexAsyncQuestion(questions: unknown): Question | undefined {
  if (!Array.isArray(questions)) return undefined
  const asked = toolQuestions(
    questions.map(one => {
      const options = field(one, 'options')
      return { question: field(one, 'title'), options: Array.isArray(options) ? options.map(label => ({ label })) : [] }
    }),
  )
  if (asked === undefined) return undefined
  const firstRecommended = (question: Question): Question => ({ ...question, recommended: question.recommended ?? question.options[0]!.id })
  const { next, ...first } = asked
  return { ...firstRecommended(first), ...(next !== undefined ? { next: next.map(firstRecommended) } : {}) }
}

/**
 * How full the conversation is, by a reading Codex counted itself, with no model call and so no input: once compacted, what is left
 * of it (`last`); once it no longer fits, the model's whole window (`total`, which then has no input either).
 */
function recounted(reading: unknown): number {
  const count = (part: string, key: string): number => Number(field(field(reading, part), key) ?? 0)
  return (count('total', 'inputTokens') === 0 && count('total', 'totalTokens')) || count('last', 'totalTokens')
}

/** Two token readings added up. */
function addUsage(a: DriverUsage | undefined, b: DriverUsage): DriverUsage {
  if (!a) return b
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheCreationTokens: a.cacheCreationTokens + b.cacheCreationTokens,
  }
}

/**
 * The sentence inside a Codex failure message. An API refusal arrives as the API's own JSON body,
 * `{"type":"error","status":400,"error":{"message":"..."}}`, whose inner message is the part a
 * person reads; any other message is already that sentence.
 */
function codexErrorMessage(message: string): string {
  if (/already has an active writer/.test(message)) return 'This conversation is open in another Codex, such as a terminal or an editor. Close it there, then send your message again.'
  try {
    const body = JSON.parse(message) as { error?: { message?: unknown } } | null
    const inner = body?.error?.message
    if (typeof inner === 'string' && inner.trim() !== '') return inner.trim()
  } catch {
    // Not JSON: already the sentence.
  }
  return message
}

/**
 * Map one Codex token reading (a `tokenUsage.last`) onto {@link DriverUsage}. The dialect is
 * OpenAI's Responses API shape, flattened:
 * `{inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens, totalTokens}`.
 *
 * Two things that shape the mapping, both verified against codex-cli 0.144.4:
 *
 * - `inputTokens` is the **total** input, cached included. Repeating one prompt
 *   held it at 12218 while `cachedInputTokens` rose 9984 -> 12032; a non-cached
 *   count would have fallen. So the uncached part is the difference, which is what
 *   {@link DriverUsage.inputTokens} means here.
 * - `reasoningOutputTokens` is a **subset** of `outputTokens` (as
 *   `cachedInputTokens` is of `inputTokens`), so adding it would double-count.
 *
 * No price, and no cache-*write* count: OpenAI caches implicitly and bills no
 * separate write, so `cacheCreationTokens` is honestly 0 rather than a guess.
 */
export function parseCodexUsage(raw: unknown): DriverUsage | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const usage = raw as Record<string, unknown>
  const num = (key: string): number => {
    const value = usage[key]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
  }
  const input = num('inputTokens')
  const cached = Math.min(num('cachedInputTokens'), input)
  return {
    inputTokens: input - cached,
    outputTokens: num('outputTokens'),
    cacheReadTokens: cached,
    cacheCreationTokens: 0,
  }
}
