import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileWhole } from './write-whole.js'
import type { BackgroundTask, DriverEvent, LogCard, LogEndStatus, Sender, SessionLog, SessionLogOptions, WrittenCard } from './agent.js'
import { withKnownTexts, type LoadedEvent } from './loaded.js'
import { SessionImages } from './session-images.js'

/**
 * The session's log: two files at a directory the caller gives, written as the agent works, in
 * the shape of a session record. `<id>.json` is the card, what the session is and how it stands;
 * `<id>.jsonl` is the diary, one JSON line per thing that happened. A dashboard reads them
 * while the agent runs; a runner copies them onto its records when the session ends, unchanged.
 * The shape is data, stated here, so that a runner and a dashboard agree on it without either
 * importing the other.
 *
 * The card: `id`, `startedAt`, `status` (`running` until ended, then `done`, `stopped`, `failed` or `waiting`), `endedAt`, `intent`, `driver`,
 * `promptedAt` (the last `start` or `steered` event), `model` (the one the caller asked for, until the agent names the one it runs: its full id), `branch`, `pr`, `cost` (dollars, summed from the turns that priced themselves), and
 * `caller`, one key for whatever the caller wants kept (its own mark, the pid, the session id).
 *
 * The diary: `said` (a text chunk), `result` (a turn's final text), `cost` (a turn's price,
 * `usd`), `question` (the question a turn ended on), `ended` (the status and a detail), and every
 * other event as a line of its own kind (`start`, `agent-provider-session`, `action`, `output`, `subagent`,
 * `thought`, `rate-limit`, `error`, `notice`). Every line the log writes carries `at`, the time it was written (ISO 8601), so a
 * reader shows when each thing happened, whenever it reads the diary. The agent's environment
 * names the diary ({@link DIARY_ENV}), so a command it runs may append whole lines of its own
 * kinds there too, with an `at` of their own to be shown with a time.
 *
 * The images of the session's (`session-images.ts`) are kept on this computer as the lines are written: an
 * `output` line names those its call gave back or made, and a `said` line the image files its
 * message names, each as `images`, by its name in the image store and its path.
 *
 * A third file, `<id>.live`, holds the message the agent is writing, as far as it has got, as
 * plain text: rewritten as the pieces arrive, and removed once the message is whole in the diary.
 * It is there only while a message is being written. A runner copies the card and the diary, never
 * this file, so the pieces live only as long as the session's own directory.
 */

/** The variable that names the diary in the agent's environment, when the session keeps one. */
export const DIARY_ENV = 'AGENT_DIARY'

/** The agent's environment: the given one, plus where the diary is when the session keeps a log. */
export function agentEnv(env: NodeJS.ProcessEnv, log: SessionLog | undefined): NodeJS.ProcessEnv {
  return log ? { ...env, [DIARY_ENV]: log.diaryPath } : env
}

/** The card's file name for a session id, and the diary's. */
export function logCardFile(id: string): string {
  return `${id}.json`
}
export function logDiaryFile(id: string): string {
  return `${id}.jsonl`
}
/**
 * The live file's name: the message or the thought being written, as JSON (`{"text": …}`, and
 * `"thought": true` for a thought).
 */
export function logLiveFile(id: string): string {
  return `${id}.live`
}

/** The session's log, kept current as events arrive. Writes stay ordered; a failed write never breaks the session. */
export class FileSessionLog implements SessionLog {
  card: WrittenCard
  private tail: Promise<void> = Promise.resolve()
  private opened = false
  /** The diary held open, to read what it held where the agent's `git clean -fdx` took its folder; and the `.gitignore` beside it. */
  private held: number | undefined
  private ignored: string | undefined
  /** The newest partial text not yet written, when a write of it is queued. */
  private partial: { text: string; thought?: true } | undefined
  /** What the diary's last line on it says the agent loaded, once read. */
  private loaded: LoadedEvent | undefined
  /** Whether the live file holds text that a whole message has not replaced yet. */
  private liveWritten = false
  /** The agent's subagents, by every id their events name them by: in the background, they are its work, not commands it waits on. */
  private readonly subagents = new Set<string>()

  constructor(
    private readonly dir: string,
    card: LogCard,
    private readonly continued = false,
    private readonly clock: () => string = () => new Date().toISOString(),
    /** Keeps the session's images: none, and the lines name none. */
    private readonly images?: SessionImages,
  ) {
    this.card = { ...card, startedAt: card.startedAt ?? this.clock(), status: 'running' }
  }

  /** The card's path. */
  get cardPath(): string {
    return join(this.dir, logCardFile(this.card.id))
  }

  /** The diary's path. */
  get diaryPath(): string {
    return join(this.dir, logDiaryFile(this.card.id))
  }

  /** The live file's path. */
  get livePath(): string {
    return join(this.dir, logLiveFile(this.card.id))
  }

  /** Make the directory and write the card and, unless continuing an earlier session's log, an empty diary. Called by the driver when the session starts. */
  open(): Promise<void> {
    this.opened = true
    return this.queue(async () => {
      await mkdir(this.dir, { recursive: true })
      if (!this.continued) await writeFile(this.diaryPath, '')
      await this.writeCard()
    })
  }

  /**
   * Fold one event in: a diary line, and the card's cost or session id when the event carries one.
   * The model is a fact about the session, not something that happened in it: it goes on the card only.
   */
  record(event: DriverEvent): Promise<void> {
    if (event.type === 'account') {
      this.card.account = event.account
      return this.queue(() => this.writeCard())
    }
    if (event.type === 'model') {
      this.card.model = event.model
      if (event.effort !== undefined) this.card.effort = event.effort
      return this.queue(() => this.writeCard())
    }
    // How full the conversation is now, said while the turn goes on: the card's reading, for a page to see it fill up.
    if (event.type === 'context') {
      this.card.contextTokens = event.tokens
      return this.queue(() => this.writeCard())
    }
    if (event.type === 'loaded') return this.queue(() => this.writeLoaded(event))
    if (event.type === 'partial') return this.writePartial(event.thought ? { text: event.text, thought: true } : { text: event.text })
    if (event.type === 'subagent') {
      this.subagents.add(event.id)
      if (event.task !== undefined) this.subagents.add(event.task)
    }
    // The whole message or thought replaces its pieces: a write of them still queued is dropped. A
    // subagent's is none of the agent's pieces.
    const ownThought = event.type === 'thought' && event.subagent === undefined
    const ownText = event.type === 'text' && event.subagent === undefined
    if (ownText || ownThought) this.partial = undefined
    const line = { ...diaryLine(event), at: this.clock() }
    if (event.type === 'start' || event.type === 'steered') this.card.promptedAt = line.at
    if (event.type === 'background') this.idleOn(event.tasks, line.at)
    const cost = event.type === 'result' ? this.turnCost(event) : undefined
    if (cost !== undefined) this.card.cost = (this.card.cost ?? 0) + cost
    // How full the conversation is now, not a total: the newest turn's reading replaces the one before.
    if (event.type === 'result' && event.usage?.contextTokens !== undefined) this.card.contextTokens = event.usage.contextTokens
    if (event.type === 'result' && event.usage?.contextWindow !== undefined) this.card.contextWindow = event.usage.contextWindow
    if ((event.type === 'agent-provider-session' || event.type === 'result') && event.agentProviderSessionId) {
      this.card.caller = { ...this.card.caller, agentProviderSessionId: event.agentProviderSessionId }
    }
    // Asked now, in the order the events came: a call's words are known before its output.
    const images = this.images?.of(event).catch(() => [])
    return this.queue(async () => {
      const kept = (await images) ?? []
      // The pieces of a thought go before the whole: a watcher that reads the diary, then the live
      // file, never reads them after the thought, as if it were thought again.
      if (ownThought) await this.clearLive()
      await this.append(kept.length > 0 ? { ...line, images: kept } : line)
      if (event.type === 'result' && line.kind === 'result' && cost !== undefined) {
        await this.append({ kind: 'cost', usd: cost, at: line.at })
      }
      if (ownText) await this.clearLive()
      await this.writeCard()
    })
  }

  /**
   * What a turn cost by itself. A driver that says its conversation's whole cost so far (`costSoFar`, Claude Code) is
   * counted by what that grew by since the session last said it, kept on the card by the session's id across the
   * session's legs: added up as it was said, three turns of one session cost their sum, twice over. A total lower than
   * the last is a conversation counted afresh.
   */
  private turnCost(event: Extract<DriverEvent, { type: 'result' }>): number | undefined {
    const usd = event.usage?.costUsd
    if (usd === undefined || !event.usage?.costSoFar) return usd
    const said = this.card.caller?.['agentProviderSessionCost']
    const last = typeof said === 'object' && said !== null ? (said as { id?: unknown; usd?: unknown }) : {}
    const id = event.agentProviderSessionId ?? (typeof this.card.caller?.['agentProviderSessionId'] === 'string' ? (this.card.caller['agentProviderSessionId'] as string) : undefined)
    const before = id !== undefined && last.id === id && typeof last.usd === 'number' && last.usd <= usd ? last.usd : 0
    if (id !== undefined) this.card.caller = { ...this.card.caller, agentProviderSessionCost: { id, usd } }
    return usd - before
  }

  /**
   * The live file, to the newest partial text. Pieces come faster than files are written, so a
   * write already queued takes the newest text when its turn comes, and no second write is queued.
   */
  private writePartial(partial: { text: string; thought?: true }): Promise<void> {
    const queued = this.partial !== undefined
    this.partial = partial
    if (queued) return this.tail
    return this.queue(async () => {
      const newest = this.partial
      this.partial = undefined
      if (newest === undefined) return
      this.liveWritten = true
      // Written aside and moved over the old one: a watcher reading the file between a write's
      // emptying it and its filling it read nothing, and the page lost the message for a frame.
      await writeFile(`${this.livePath}.next`, JSON.stringify(newest))
      await rename(`${this.livePath}.next`, this.livePath)
    })
  }

  /**
   * What the agent loaded, when it changed since the diary's last such line, an earlier leg's too: each process an agent
   * runs in says it, at first with no text of a server that is still connecting ({@link withKnownTexts}).
   */
  private async writeLoaded(event: LoadedEvent): Promise<void> {
    if (this.loaded === undefined) {
      const last = (await readFile(this.diaryPath, 'utf8')).split('\n').filter(one => one.startsWith('{"kind":"loaded"')).at(-1)
      if (last !== undefined) this.loaded = loadedIn(JSON.parse(last) as LogLine)
    }
    const now = this.loaded === undefined ? event : withKnownTexts(event, this.loaded)
    if (this.loaded !== undefined && JSON.stringify(now) === JSON.stringify(this.loaded)) return
    this.loaded = now
    await this.append({ ...diaryLine(now), at: this.clock() })
  }

  /** Add a line to the diary, put back first as it was where its folder is gone. */
  private async append(line: LogLine): Promise<void> {
    if (this.held !== undefined && !existsSync(this.diaryPath)) {
      await mkdir(this.dir, { recursive: true })
      if (this.ignored !== undefined) await writeFile(join(this.dir, '.gitignore'), this.ignored)
      await writeFile(this.diaryPath, readFileSync(this.held))
      closeSync(this.held)
      this.held = undefined
    }
    await appendFile(this.diaryPath, JSON.stringify(line) + '\n')
    if (this.held !== undefined) return
    this.held = openSync(this.diaryPath, 'r')
    this.ignored = await readFile(join(this.dir, '.gitignore'), 'utf8').catch(() => undefined)
  }

  private async clearLive(): Promise<void> {
    if (!this.liveWritten) return
    this.liveWritten = false
    await rm(this.livePath, { force: true })
  }

  /** Add or change card fields the caller learns later: the branch, the pull request, its own mark. */
  patch(fields: { [K in keyof Omit<LogCard, 'id'>]?: LogCard[K] | undefined }): Promise<void> {
    const { caller, ...rest } = fields
    const merged: Record<string, unknown> = { ...this.card, ...rest, ...(caller ? { caller: { ...this.card.caller, ...caller } } : {}) }
    for (const [key, value] of Object.entries(merged)) if (value === undefined) delete merged[key]
    this.card = merged as unknown as WrittenCard
    return this.queue(() => this.writeCard())
  }

  /**
   * The session's short name: on the card, so every list of sessions reads it, and a diary line too, so
   * the conversation shows where the name came from. Nothing else names a session, so the first one
   * given stays.
   */
  title(text: string): Promise<void> {
    if (this.card.title !== undefined) return this.tail
    this.card = { ...this.card, title: text }
    const at = this.clock()
    return this.queue(async () => {
      await this.append({ kind: 'title', text, at })
      await this.writeCard()
    })
  }

  /**
   * The card says since when the agent's turn is over and it waits, idle, on commands in the
   * background (`backgroundSince`): from the first set its driver says as it goes idle, through the
   * sets it says as they change, until it says none, awake again. Its subagents alone are its work.
   */
  private idleOn(tasks: readonly BackgroundTask[], at: string): void {
    const commands = tasks.some(task => !this.subagents.has(task.id))
    if (commands && this.card.backgroundSince === undefined) this.card = { ...this.card, backgroundSince: at }
    if (!commands) this.card = withoutBackground(this.card)
  }

  /** Close the log: the `ended` line and the card's status and end time. */
  end(status: LogEndStatus, detail?: string, by?: Sender): Promise<void> {
    const at = this.clock()
    this.card = { ...withoutBackground(this.card), status, endedAt: at }
    // A session stopped mid-message leaves its pieces unfinished: they go, like the message.
    this.partial = undefined
    return this.queue(async () => {
      await this.clearLive()
      await this.append({ kind: 'ended', status, ...(detail !== undefined ? { detail } : {}), ...(by !== undefined ? { by } : {}), at })
      if (this.held !== undefined) closeSync(this.held)
      this.held = undefined
      await this.writeCard()
    })
  }

  /**
   * Open an ended log again, for more turns of the same session: the card back to `running`, its
   * end time gone. The diary keeps its `ended` line; the turns that follow are appended after it,
   * as a resumed session's are.
   */
  reopen(): Promise<void> {
    const { endedAt: _endedAt, ...card } = withoutBackground(this.card)
    this.card = { ...card, status: 'running' }
    return this.queue(() => this.writeCard())
  }

  /** Resolves once every write so far has landed. */
  settled(): Promise<void> {
    return this.tail
  }

  private queue(task: () => Promise<void>): Promise<void> {
    if (!this.opened) return Promise.resolve()
    this.tail = this.tail.then(task).catch(() => {})
    return this.tail
  }

  private writeCard(): Promise<void> {
    return writeFileWhole(this.cardPath, JSON.stringify(this.card, null, 2) + '\n')
  }
}

/** The card with no wait in the background on it. */
function withoutBackground(card: WrittenCard): WrittenCard {
  const { backgroundSince: _since, ...rest } = card
  return rest
}

/** A line of the diary: one thing that happened. */
type LogLine = { kind: string } & Record<string, unknown>

/** What the agent had loaded, as a `loaded` line of the diary says it; nothing for a line from before the things an agent was given had one shape. */
function loadedIn({ kind: _kind, at: _at, ...said }: LogLine): LoadedEvent | undefined {
  return Array.isArray(said['given']) ? ({ type: 'loaded', ...said } as LoadedEvent) : undefined
}

/** One event as a diary line. */
export function diaryLine(event: DriverEvent): { kind: string } & Record<string, unknown> {
  switch (event.type) {
    case 'text':
      return { kind: 'said', text: event.text, ...(event.subagent !== undefined ? { subagent: event.subagent } : {}) }
    case 'result': {
      const { type: _type, usage: _usage, ...rest } = event
      return { kind: 'result', ...rest }
    }
    case 'question':
      return { kind: 'question', ...event.question }
    // What the call gave back to the agent is kept as images (`images`), never written out.
    case 'output': {
      const { type: _type, seen: _seen, ...rest } = event
      return { kind: 'output', ...rest }
    }
    default: {
      const { type, ...rest } = event
      return { kind: type, ...rest }
    }
  }
}

/**
 * Attach a log to a session's start options when the caller asked for one: every event is
 * recorded before it reaches the caller's listener. Returns the options to build the session
 * with, and the log, or `undefined` when none was asked for.
 */
export function attachLog<O extends { onEvent?: (event: DriverEvent) => void; log?: SessionLogOptions; cwd?: string }>(opts: O): { opts: O; log?: SessionLog } {
  if (!opts.log) return { opts }
  const log = new FileSessionLog(opts.log.dir, opts.log.card, opts.log.continue === true, undefined, new SessionImages(opts.cwd))
  void log.open()
  const onEvent = opts.onEvent
  return {
    log,
    opts: {
      ...opts,
      onEvent: (event: DriverEvent) => {
        void log.record(event)
        onEvent?.(event)
      },
    },
  }
}
