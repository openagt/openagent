import { killTree, registerChild, unregisterChild } from './child-registry.js'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cutOutput, promptSent, startEvent, type PromptExtras } from './session-support.js'
import { appendInbox, attachmentsOf, putBack, takeInbox } from './inbox.js'
import { FOR_RESTART, type DriverEvent, type DriverTurn, type InboxLine, type PromptLine, type Sender } from './agent.js'
import type { PartLength } from './told-part.js'

// The agent-agnostic core for running one wrapped agent provider's CLI: spawn it in its own
// process group, stream its output through a parser, and gate the turn on its exit. Each
// concrete driver (claude-code, codex) supplies the argv and an AgentCliParser for its own
// output dialect; everything about the *process* lives here, so a second driver reuses it
// rather than reaching into the first driver's file for it.

/** Grace between SIGTERM and the SIGKILL that forces a hung agent tree down. */
const TERMINATE_GRACE_MS = 5000

/** How long an agent asked to stop has to end its turn before its process is ended instead. */
const STOP_GRACE_MS = 10_000

/** How often the inbox is read while a turn runs: a message reaches the agent within this. */
const INBOX_EVERY_MS = 250

/** The slice of `child_process.spawn` a driver needs. Injectable for tests. */
export type SpawnLike = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; detached?: boolean },
) => SpawnedProcess

/** The slice of a spawned process a driver reads. */
export interface SpawnedProcess {
  /** OS pid; present for a real child, absent for in-memory test fakes. */
  pid?: number | undefined
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  stdin: NodeJS.WritableStream | null
  on(event: 'close', listener: (code: number | null) => void): unknown
  on(event: 'error', listener: (err: Error) => void): unknown
  kill(signal?: NodeJS.Signals): unknown
}

/**
 * The slice of a driver's output parser {@link runAgentProviderTurn} drives: fed one line
 * at a time, asked for the turn at the end. Each wrapped agent speaks its own
 * dialect (`StreamJsonParser` for Claude Code, `CodexAppServerParser` for
 * Codex), but the process handling around it is identical.
 */
export interface AgentCliParser {
  /** Fold one line of the agent's output in, and surface anything worth emitting. */
  push(line: string): DriverEvent[]
  /** The turn the lines added up to. */
  result(): DriverTurn
  /**
   * Why the turn failed, when the agent's output shows it did: the reason the agent gave, a truer
   * one than whatever it printed to stderr, or `''` when its output stopped before the turn ended
   * without saying why. A failure fails the turn even when the process exits 0.
   */
  failure?(): string | undefined
  /**
   * For a CLI that is talked to rather than handed its prompt (a JSON-RPC server on stdio): called
   * once, as soon as the process is spawned, with a way to write a line to its stdin and to close
   * it. Without it, the prompt is written whole and stdin closed at once.
   */
  converse?(io: CliIo): void
  /**
   * Hand the agent a message while its turn runs, for it to read between two of its steps. The
   * parser emits a `steered` event with all of it but `words` once the agent read it. False when the
   * turn takes none now: it has not begun, or it is over.
   */
  steer?(message: SteeredMessage): boolean
  /** Take back a message {@link steer} handed over that the agent has not read yet. */
  withdraw?(id: string): void
  /** Let the messages handed over reach the agent now: what it is running goes on in the background. */
  hurry?(): void
  /** Stop one task the agent runs (a command in the background, a subagent), by the id the parser said it by; the agent goes on. */
  stopTask?(task: string): void
  /**
   * Ask the agent to end its turn where it is, and the work it runs in the background with it; its
   * turn's result then says `stopped`. False when it cannot be asked, and its process is ended instead.
   */
  stop?(): boolean
  /** What the agent runs now and has not finished, each command as it wrote it: what a restart cuts off ({@link DriverTurn.cutOff}). */
  running?(): string[]
  /** The turn is settled, however it ended (an answer, an exit, a kill): let go of what the parser holds, a timer of its own. */
  over?(): void
}

/** Writing to the CLI's stdin, for a parser that converses with it. */
export interface CliIo {
  /** Write one line (the newline is added). */
  write(line: string): void
  /** Close stdin: the CLI's cue that nothing more is coming. */
  end(): void
}

/**
 * A message handed to the agent while its turn runs: `words` is what it is sent, `text` the person's
 * own part of it, `attached` and `added` the caller's (what it handed over with it, the sentence it
 * put after it), `attachedParts` who told each part of `attached`, `id` its name, `by` who sent it.
 */
export interface SteeredMessage {
  id: string
  text: string
  words: string
  images?: string[]
  files?: string[]
  attached?: string
  attachedParts?: PartLength[]
  added?: string
  /** Who sent it: its `steered` event says so. */
  by?: Sender
}

/**
 * How to run one agent-CLI invocation. What the caller says around the prompt ({@link PromptExtras}: the text it
 * hands over, the sentence after it, the images, who it is from) the `start` event names apart; the
 * parser hands the images to the agent.
 */
export interface AgentProviderTurnOptions extends PromptExtras {
  bin: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  prompt: string
  /** What goes to the CLI's stdin, for a CLI that reads the prompt wrapped. Default the prompt with the attached text and the added sentence after it. Unused when the parser converses. */
  stdin?: string
  spawn: SpawnLike
  emit: (event: DriverEvent) => void
  signals: AbortSignal[]
  /** The agent's own output dialect. */
  parser: AgentCliParser
  /** The driver's id, for error messages, e.g. `"claude-code"`. */
  driver: string
  /** Ends the turn on purpose ({@link AgentCliParser.stop}), where {@link signals} kill it. */
  stop?: AbortSignal
  /**
   * The inbox (`inbox.ts`), read while the turn runs: each message goes to the agent at once
   * ({@link AgentCliParser.steer}) as the words {@link steered} makes of it; one for later, or one
   * the agent could not take, is on the turn's `held`.
   */
  inbox?: string
  /** What a message read from the inbox is sent as, and what of it is the caller's. Default its text alone. */
  steered?: (line: Extract<InboxLine, { kind: 'message' }>) => Promise<Pick<SteeredMessage, 'words' | 'attached' | 'attachedParts' | 'added'>>
  /**
   * Whether a message read from the inbox needs a turn of its own (`DriverPromptOptions.ownTurn`):
   * the turn is ended where it is, and the message is on its `held`, for the next prompt.
   */
  ownTurn?: (line: Extract<InboxLine, { kind: 'message' }>) => boolean
}

/**
 * What the session's log says where a turn was ended for a message that needs a turn of its own:
 * why, and what the agent was running then, which ended with it.
 */
export function endedForNextLine(running: readonly string[]): string {
  const cut = running.length > 0 ? ` This was stopped too: ${running.join('; ')}.` : ''
  return `The turn ended here because the next message uses another model, effort or account, which cannot change during a turn.${cut}`
}

/** Why a turn failed whose process was ended from outside, saying nothing: never the agent's last words, which are no reason. */
function endedBySignal(signal: NodeJS.Signals): string {
  return `Its process was ended from outside (${signal})${signal === 'SIGKILL' ? ': the computer may have run out of memory' : ''}.`
}

/** Why the agent's process could not start, in words: Node says `spawn claude ENOENT` alike where the program is missing and where the folder is. */
function notStarted(err: Error, { bin, cwd }: { bin: string; cwd: string }): Error {
  if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return err
  return new Error(existsSync(cwd) ? `\`${bin}\` not found. Install it, or put it back on your PATH, then send your message again.` : `The folder this session works in is gone: ${cwd}`)
}

/**
 * A turn that failed: the agent provider's process exited with an error, or exited cleanly after its
 * output said the turn failed (code 0). The message says it all, `<driver> exited (<code>): <reason>`,
 * or `<driver> failed: <reason>` for code 0, for a caller that only prints it; the parts are kept
 * apart for a caller that already showed the reason, from the `error` event sent just before, and
 * wants to say only that the agent exited.
 */
export class AgentExitError extends Error {
  override readonly name = 'AgentExitError'
  constructor(
    /** The driver's id, e.g. `"codex"`. */
    readonly driver: string,
    /** The exit code, `null` when the process was ended by a signal, 0 when it exited cleanly on a failed turn. */
    readonly code: number | null,
    /** What the agent said went wrong: the same text as the `error` event. */
    readonly reason: string,
  ) {
    super(`${code === 0 ? `${driver} failed` : `${driver} exited (${code ?? 'null'})`}: ${reason}`)
  }

  /** The failure without the reason: `<driver> exited (<code>)`, or `<driver> failed`. */
  get exit(): string {
    return this.code === 0 ? `${this.driver} failed` : `${this.driver} exited (${this.code ?? 'null'})`
  }
}

/**
 * Spawn one agent-CLI invocation and resolve with its final turn.
 *
 * Everything here is about the *process*, not the driver: its own process group
 * so an interrupt kills the whole tree rather than orphaning it, a SIGTERM/
 * SIGKILL grace window, abort wiring, and a non-zero exit failing the turn even
 * when text was streamed first. Only {@link AgentProviderTurnOptions.parser} knows
 * which CLI is on the other end — a second driver gets all of this for free
 * rather than a second copy of it.
 */
export function runAgentProviderTurn(opts: AgentProviderTurnOptions): Promise<DriverTurn> {
  return new Promise<DriverTurn>((resolvePromise, rejectPromise) => {
    for (const s of opts.signals) {
      if (s.aborted) {
        rejectPromise(new Error(`${opts.driver} prompt aborted`))
        return
      }
    }

    opts.emit(startEvent(opts.prompt, opts))
    // `detached` makes the child its own process-group leader so we can kill the
    // whole agent subtree (claude + node workers + tool calls) at once, not just
    // the top process — otherwise an interrupt orphans the tree (the leak).
    const child = opts.spawn(opts.bin, opts.args, { cwd: opts.cwd, env: opts.env, detached: true })
    const pid = child.pid
    if (pid != null) registerChild(pid)
    const parser = opts.parser
    const agent = opts.driver
    let settled = false
    let hardKillTimer: ReturnType<typeof setTimeout> | undefined
    // Raw bytes, decoded once at close: a per-chunk `String(chunk)` corrupts a multibyte
    // UTF-8 codepoint split across two chunks, and this text becomes the turn's error detail.
    const stderrChunks: Buffer[] = []

    // Kill the agent's whole process group: SIGTERM to let it flush, then a
    // SIGKILL after a grace window in case it ignores the term (mid tool-call).
    const terminate = () => {
      if (pid != null) killTree(pid, 'SIGTERM')
      else child.kill('SIGTERM')
      hardKillTimer = setTimeout(() => {
        if (pid != null) killTree(pid, 'SIGKILL')
        else child.kill('SIGKILL')
      }, TERMINATE_GRACE_MS)
      hardKillTimer.unref?.()
    }

    // Runs exactly once the process is done with (closed, errored, or killed):
    // stop tracking it and cancel any pending hard-kill.
    const cleanup = () => {
      if (pid != null) unregisterChild(pid)
      if (hardKillTimer) clearTimeout(hardKillTimer)
    }

    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      for (const { signal, handler } of aborts) signal.removeEventListener('abort', handler)
      opts.stop?.removeEventListener('abort', onStop)
      if (stopTimer) clearTimeout(stopTimer)
      void reading?.over()
      parser.over?.()
      fn()
    }

    const aborts = opts.signals.map(signal => {
      const handler = () => {
        if (settled) return
        terminate()
        finish(() => rejectPromise(new Error(`${agent} prompt aborted`)))
      }
      signal.addEventListener('abort', handler)
      return { signal, handler }
    })

    // Stop: the agent is asked to end its turn, and its process is ended only when it cannot be
    // asked or does not end it in time.
    let stopTimer: ReturnType<typeof setTimeout> | undefined
    // The turn was ended for a message that needs a turn of its own: it is over, not stopped, and that message goes next.
    let endedForNext = false
    // What the agent was running as a restart came, before stopping it ends any of it.
    let cutOff: string[] = []
    const onStop = () => {
      if (settled) return
      if (opts.stop?.reason === FOR_RESTART) cutOff = parser.running?.() ?? []
      const asked = parser.stop?.()
      if (asked) {
        // Not unref'd: it is what ends a turn whose agent never ends it, so it holds the process until
        // then. The turn's end lets go of it.
        stopTimer = setTimeout(terminate, STOP_GRACE_MS)
        return
      }
      terminate()
      finish(() => rejectPromise(new Error(`${agent} prompt aborted`)))
    }
    opts.stop?.addEventListener('abort', onStop, { once: true })

    // A message that needs a turn of its own: the agent is asked to end this one, as on a stop, and
    // the log says what that ended. One that cannot be asked goes on to its end, the message after it.
    const endForNext = (): void => {
      if (settled || endedForNext || opts.stop?.aborted) return
      const running = parser.running?.() ?? []
      if (!parser.stop?.()) return
      endedForNext = true
      opts.emit({ type: 'notice', message: endedForNextLine(running) })
      stopTimer = setTimeout(terminate, STOP_GRACE_MS)
    }

    const reading = opts.inbox !== undefined && parser.steer ? readInbox(opts.inbox, parser, opts.steered, opts.emit, opts.ownTurn && { ownTurn: opts.ownTurn, end: endForNext }) : undefined

    child.on('error', err => {
      cleanup()
      finish(() => rejectPromise(notStarted(err, opts)))
    })

    if (child.stdout) {
      const read = (line: string): void => {
        // The turn is over, and said so: what the CLI still prints as it is ended (a task it kills
        // on its way out) would land after the session's end in its log.
        if (settled) return
        for (const event of parser.push(line)) {
          if (event.type === 'steered' && event.id !== undefined) reading?.landed(event.id)
          opts.emit(event)
        }
      }
      // A line ends at its newline alone: `readline` ends one at a U+2028 too, which JSON may hold as it is, and the message with it was lost.
      let unfinished = ''
      child.stdout
        .setEncoding('utf8')
        .on('data', (chunk: string) => {
          const lines = chunk.split('\n')
          lines[0] = unfinished + lines[0]!
          unfinished = lines.pop()!
          lines.forEach(read)
        })
        .on('end', () => {
          if (unfinished !== '') read(unfinished)
        })
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk: Buffer | string) => stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
    }

    const closed = (code: number | null, held: PromptLine[]): void => {
      if (settled) return
      const ended = parser.result()
      // Ended for the message held for the next turn: over, so the turns after it go on.
      const { stopped: _stopped, ...over } = ended
      const turn: DriverTurn = { ...(endedForNext && !opts.stop?.aborted ? over : ended), ...(held.length > 0 ? { held } : {}), ...(cutOff.length > 0 ? { cutOff } : {}) }
      const failure = parser.failure?.()
      // A non-zero exit is a failed turn even when the agent streamed some text
      // first: the loop gates on the outcome, so a crash mid-build must not pass
      // as a result; so is a clean exit after output that says the turn failed.
      // Surface the failure the agent reported, else stderr, else (for a crash) the partial text, as context.
      // A turn the driver stopped, on the agent's own question or on the person's Stop, is over:
      // the CLI says its stopped turn failed, and exits so, but nothing went wrong.
      // So is one ended for the message held for the next turn, also when it had to be killed (an agent that did not end its turn in time):
      // the turns after it go on, the message first.
      if ((code !== 0 || failure !== undefined) && turn.question === undefined && ended.stopped === undefined && !endedForNext) {
        // A real process names the signal that ended it; a test's may not.
        const { signalCode: signal } = child as { signalCode?: NodeJS.Signals | null }
        const detail = failure || cutOutput(Buffer.concat(stderrChunks).toString('utf8').trim()) || (signal ? endedBySignal(signal) : code === 0 ? 'the turn did not finish' : turn.text.trim() || `exit code ${code ?? 'null'}`)
        opts.emit({ type: 'error', message: detail })
        // What it took from the inbox and its agent never read goes with the next turn.
        const kept = opts.inbox !== undefined ? putBack(opts.inbox, held).catch(() => {}) : Promise.resolve()
        void kept.then(() => finish(() => rejectPromise(new AgentExitError(agent, code, detail))))
        return
      }
      opts.emit({
        type: 'result',
        text: turn.text,
        ...(turn.agentProviderSessionId ? { agentProviderSessionId: turn.agentProviderSessionId } : {}),
        ...(turn.usage ? { usage: turn.usage } : {}),
      })
      finish(() => resolvePromise(turn))
    }


    child.on('close', code => {
      cleanup()
      // An abort (or a spawn error) already settled and reported the turn; the process
      // still closes afterward, but its late exit must not emit a second telemetry event.
      if (settled) return
      // A read of the inbox under way finishes first: what it took is held, never dropped.
      if (reading) void reading.over().then(held => closed(code, held))
      else closed(code, [])
    })

    // Feed the prompt over stdin so long prompts never hit arg-length limits.
    const stdin = child.stdin
    if (stdin) {
      // A CLI that exits before reading stdin (bad flag, instant crash) surfaces an async
      // EPIPE on the stream; with no listener that is an uncaught exception in the calling process
      // (#943). The close handler already reports the failed turn, so the error carries
      // nothing the caller needs.
      stdin.on('error', () => {})
      if (parser.converse) {
        let ended = false
        parser.converse({
          write: line => {
            if (!ended) stdin.write(line + '\n')
          },
          end: () => {
            if (ended) return
            ended = true
            stdin.end()
          },
        })
      } else {
        stdin.write(opts.stdin ?? promptSent(opts.prompt, opts))
        stdin.end()
      }
    }
  })
}

/**
 * The inbox read while a turn runs: every few hundred milliseconds what waits there is taken, and
 * each message handed to the agent unless it is for later. Send now can move a queued message to
 * the same delivery path. What was taken and never reached the agent is held for the next turn.
 * Each message held for later is said as it is held, and again as it stops waiting (taken back,
 * or sent now): the session's log is where its page reads what is queued, from any device.
 */
export function readInbox(
  path: string,
  parser: Pick<AgentCliParser, 'steer' | 'withdraw' | 'hurry' | 'stopTask'>,
  steered: AgentProviderTurnOptions['steered'],
  emit: AgentProviderTurnOptions['emit'],
  /** A message that needs a turn of its own is held, and the turn ended. */
  next?: { ownTurn: NonNullable<AgentProviderTurnOptions['ownTurn']>; end: () => void },
) {
  const taken: PromptLine[] = []
  const landed = new Set<string>()
  const cancelled = new Set<string>()
  let reading = Promise.resolve()
  let over = false
  const steer = async (message: Extract<PromptLine, { kind: 'message' }> & { id: string }) => {
    if (over || cancelled.has(message.id)) return
    // Held, as the agent never read it: the turn's end hands it on as the next prompt.
    if (next?.ownTurn(message)) return next.end()
    const sent = steered ? await steered(message) : { words: message.text }
    if (!over && !cancelled.has(message.id)) parser.steer!({ id: message.id, text: message.text, ...sent, ...attachmentsOf(message), ...(message.by !== undefined ? { by: message.by } : {}) })
  }
  /** Whether the message `id` waits held for the turn's end. */
  const queued = (id: string): boolean => taken.some(one => one.kind === 'message' && one.later && one.id === id) && !cancelled.has(id) && !landed.has(id)
  const read = async (): Promise<void> => {
    for (const line of await takeInbox(path)) {
      if (line.kind === 'cancel') {
        const waited = queued(line.id)
        cancelled.add(line.id)
        parser.withdraw?.(line.id)
        if (waited) emit({ type: 'unqueued', id: line.id })
        continue
      }
      if (line.kind === 'now') {
        if (line.id === undefined) {
          parser.hurry?.()
        } else {
          const index = taken.findIndex(one => one.kind === 'message' && one.later && one.id === line.id)
          const held = taken[index]
          if (held?.kind === 'message' && !cancelled.has(line.id)) {
            const { later: _later, ...message } = held
            const promoted = { ...message, id: line.id }
            taken[index] = promoted
            emit({ type: 'unqueued', id: line.id })
            await steer(promoted)
          }
        }
        continue
      }
      if (line.kind === 'stop-task') {
        parser.stopTask?.(line.task)
        continue
      }
      // Named, so the agent's reading it can be told apart from its other messages.
      const named = line.kind === 'message' && line.id === undefined ? { ...line, id: randomUUID() } : line
      taken.push(named)
      if (named.kind === 'message' && named.later && named.id !== undefined) emit({ type: 'queued', id: named.id, text: named.text, ...attachmentsOf(named) })
      if (named.kind === 'message' && !named.later && named.id !== undefined) await steer({ ...named, id: named.id })
    }
  }
  const timer = setInterval(() => {
    reading = reading.then(read).catch(() => {})
  }, INBOX_EVERY_MS)
  timer.unref?.()
  return {
    landed: (id: string) => landed.add(id),
    /** Stop reading; resolves, once a read under way is done, with what is held. */
    over: async (): Promise<PromptLine[]> => {
      over = true
      clearInterval(timer)
      await reading
      // A message taken back that this turn never took waits in the drain of the turn before: it is told there.
      const known = new Set(taken.flatMap(line => (line.kind === 'message' && line.id !== undefined ? [line.id] : [])))
      for (const id of cancelled) if (!known.has(id)) await appendInbox(path, { kind: 'cancel', id }).catch(() => {})
      return taken.filter(line => line.kind === 'answer' || line.id === undefined || (!landed.has(line.id) && !cancelled.has(line.id)))
    },
  }
}
