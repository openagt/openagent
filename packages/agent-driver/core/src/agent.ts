/**
 * The agent provider's contract (#2394): what an adapter (`agent-driver-claude-code`,
 * `agent-driver-codex`) implements, and what whoever runs an agent, or shows a session of one,
 * reads of it. The rest of this package is what an adapter builds it with.
 */

import type { AgentCalls } from './calls.js'
import type { PartLength, ToldPart } from './told-part.js'

/**
 * Who did something to a session from outside its agent (sent a message, answered, ended it): an object of
 * the caller's own, which this package never reads. It hands it back in the event and the line of the log
 * that the message or the end becomes.
 */
export type Sender = object

/**
 * The **driver** seam: the one abstraction an agent provider's CLI is wrapped behind.
 * A driver treats the CLI (Claude Code, Codex) as a **black box**: hand it a
 * prompt, let its *own* loop run to completion, then read the code it produced
 * and gate on the outcome.
 *
 * The seam is deliberately the **code and the outcome**, never the agent's
 * individual tool calls (#165): drive by prompting, verify by result, so the
 * wrapped CLI keeps its subscription-based auth and its internal loop stays
 * untouched and swappable.
 *
 * Everything runs *through* the driver: a role is prompt framing
 * ({@link DriverStartOptions.system}), and each pass is a **fresh**
 * {@link AgentProviderSession.prompt} call, so `prompt` is the fresh-context unit.
 *
 * `Driver` is intentionally tiny: `start` an agent provider session, `prompt` it, read the code,
 * `dispose` — four moves a second CLI slots in behind.
 */

/**
 * The stable id of one concrete implementation, as recorded on a session's meta. A driver has one
 * per place it can run — `claude-code` locally, `github-actions` on a runner — which is why this is
 * wider than the user's driver choice.
 */
export type DriverImplId = 'claude-code' | 'github-actions' | 'codex' | 'opencode' | 'fake'

/** A wrapped agent provider's CLI. Boots {@link AgentProviderSession}s bound to a workspace. */
export interface Driver {
  /**
   * Stable id for this concrete implementation, e.g. `"claude-code"`. Not the driver's *name*
   * (`claude`), which is the user's choice: one driver has an implementation per place it can run —
   * the caller maps it back to the choice.
   */
  readonly id: DriverImplId
  /**
   * The agent asks the person with a tool of its own, as Claude Code's AskUserQuestion, and a turn
   * that asked ends on it with {@link DriverTurn.question}. Such an agent is given no skill that
   * teaches another way to ask: it would ask that way instead.
   */
  readonly ownQuestionTool?: boolean
  /** It has no way to cap a conversation ({@link DriverPromptOptions.contextCap}): its sessions hold their model's full window. */
  readonly fullWindowOnly?: boolean
  /**
   * A small, quick model of the agent's, which a session's short name is asked of: the same for all its
   * sessions, or, for an agent with the models of many providers, the one for a session on `model` (none
   * picked: the one the agent runs by itself). None, and the session is not named.
   */
  readonly namingModel?: string | ((model: string | undefined, signal?: AbortSignal) => Promise<string | undefined>)
  /** Boot an agent provider session bound to a workspace directory. */
  start(opts: DriverStartOptions): Promise<AgentProviderSession>
  /**
   * Ask the agent where the account's usage stands (#521), for the
   * consumption limits in #519. Account-wide and independent of any session, so
   * it hangs off the driver rather than off {@link AgentProviderSession}.
   *
   * Optional: an agent that can't report it omits the method entirely, the same
   * way {@link DriverRateLimit} is omitted by drivers that can't emit it.
   */
  readAccountUsage?(opts?: { signal?: AbortSignal }): Promise<DriverAccountUsage>
  /**
   * Ask the agent which models it offers, in the order it lists them: the same list its own model
   * picker shows the person, for their login. Account-wide like {@link readAccountUsage}, and costs no
   * prompt. On accounts ({@link AgentProviderOptions.accounts}), asked on the one a session takes first. Rejects,
   * with the reason in words, when the agent could not say, and with the error's `code` `ENOENT` where
   * its program is not on this computer.
   *
   * Optional: an agent that cannot list its models omits the method.
   */
  listModels?(opts?: { signal?: AbortSignal }): Promise<DriverModel[]>
}

/** What an agent provider's own settings name: a model, and the effort for a model. */
export interface AgentSaved {
  model?: string
  effort(model: string): string | undefined
}

/**
 * An agent provider, as its adapter gives it (#2394): what a session on it is built with,
 * and whether one can start here. The session engine names no agent: it takes the one a session's options
 * or record name from the modules of its distribution.
 */
export interface AgentProvider {
  /** What a session's options and record name it by: `claude-code`, `codex`. */
  readonly id: string
  /** Its name for a person: `Claude Code`. */
  readonly label: string
  /** Its mark, as SVG markup drawn in the text's colour (`fill="currentColor"`): beside its name, wherever a session on it is shown. */
  readonly logo?: string
  /** Its program on this computer, for its updates: the command it runs as (`claude`), and the npm package its versions come out under. */
  readonly program?: { readonly bin: string; readonly npm: string }
  /** It asks the person with a tool of its own ({@link Driver.ownQuestionTool}): its sessions get no skill that teaches asking. */
  readonly ownQuestionTool?: boolean
  /** Its sessions hold their model's full window, whatever cap is picked ({@link Driver.fullWindowOnly}): no cap is offered for them. */
  readonly fullWindowOnly?: boolean
  /** How its tool calls read in the chat, by the labels its `action` events give them: none, each is said by its label. */
  readonly calls?: AgentCalls
  /**
   * Its accounts on this computer: the list its turns take, the accounts a person added for it
   * beside its own login, and a profile's picks among them.
   * None: it runs on whatever login it has.
   */
  readonly accounts?: AgentLogins
  /**
   * The models its program ships with, before an account's own list is fetched (Codex's bundled
   * catalog), in its own order: a picker greys out the ones {@link Driver.listModels} does not list on the
   * account, as a free plan's does not. Rejects where it cannot say. Absent: its list is the same
   * on every account.
   */
  shippedModels?(): Promise<DriverModel[]>
  /**
   * The model and the effort its own settings on this computer name, the project's in `cwd` and the
   * person's, which `personal.skills` off leaves out: what a session takes where none is picked.
   * `effort` is the one for a model, by its full id. Absent: it has no settings that are read.
   */
  saved?(opts: { cwd?: string; personal: PersonalSetup }): Promise<AgentSaved>
  /** What would stop a session on it here, asked before a session spends a copy: its CLI missing or signed out. */
  ready(opts: AgentProviderReadyOptions): Promise<DriverReadiness>
  /** The driver a session's agent starts on, unrestricted: nobody is there to approve what its agent does in the session's copy. */
  driver(opts: AgentProviderOptions): Driver
  /**
   * The command that picks one of its own sessions back up in a person's terminal (`claude --resume
   * <id>`): `cwd` is the folder the session ran in, which may be gone by then. None: its own
   * sessions are not picked up outside OpenAgent's.
   */
  resumeCommand?(session: { id: string; cwd?: string }): string
}

/** What an agent provider's readiness is asked with. */
export interface AgentProviderReadyOptions {
  /** The parts of the person's own setup its sessions keep here: one it cannot keep out is a warning. */
  personal: PersonalSetup
  /** An account was added to its list: sessions use it where the agent's own login is out. */
  addedAccount: boolean
}

/** What one session's driver is built with. */
export interface AgentProviderOptions {
  /** The environment the agent runs in: the session's process's, with the session's id. */
  env: NodeJS.ProcessEnv
  /** The parts of the person's own setup the session keeps. */
  personal: PersonalSetup
  /** The accounts of its list its turns take, the next free one going on at a limit; none when it runs on its own login. */
  accounts?: AccountRotation
}

/** One effort level of a model: how hard it may think. */
export interface DriverEffort {
  /** Its name, as its own agent takes it ({@link DriverPromptOptions.effort}), e.g. `high`. */
  id: string
  /** What its agent says of it, in the agent's own words; absent when it says nothing. */
  description?: string
}

/** One model an agent provider offers. */
export interface DriverModel {
  /** What {@link DriverPromptOptions.model} takes to run it, e.g. `opus` or `gpt-5.6-terra`. */
  id: string
  /** Its name as the agent shows it, e.g. `Opus 5.5`. */
  name: string
  /**
   * The full id it runs today, when {@link id} is an alias: `claude-opus-5-5` for `opus`. The
   * id a session's {@link DriverEvent} `model` names, so a reader finds the entry by either.
   */
  resolvedId?: string
  /** How hard it may think: its effort levels, in the order the agent lists them. Empty or absent: this model takes no effort. */
  efforts?: DriverEffort[]
  /** The effort it thinks at when none is picked: as its agent lists it (Codex), or as its adapter knows it (Claude Code). */
  defaultEffort?: string
  /** The model its agent recommends: what it runs when none is picked. At most one of the list; with none, the first is. */
  recommended?: true
  /** Its provider may use what is sent to it to improve the model, as some free models' do: said where it is picked, and never {@link recommended} where another is offered. */
  mayTrain?: true
  /** How many tokens of conversation it holds, when the agent says; absent when it does not. */
  contextWindow?: number
}

/** The parts of the person's own setup an agent provider can load, by the names every adapter takes. */
export const PERSONAL_PARTS = ['memory', 'connectors', 'skills'] as const

/**
 * Which parts of the person's own setup an agent provider loads: `true` loads the part, `false`
 * keeps it out. `memory` is what the agent remembers across sessions on its own; `connectors` are
 * the apps and accounts linked to the person's login; `skills` are the person's own instructions,
 * skills and settings files. Every adapter that starts an agent provider on this computer takes the same three and turns each
 * off with its own switches; a part an adapter cannot turn off is a warning in its readiness check, never a
 * silent "off". An adapter given none loads everything, as its CLI does on its own.
 */
export type PersonalSetup = Record<(typeof PERSONAL_PARTS)[number], boolean>

/** How to boot an {@link AgentProviderSession}. */
export interface DriverStartOptions {
  /** Absolute path to the workspace the agent reads and edits. */
  cwd: string
  /**
   * Role framing prepended to every prompt in this session (a role is prompt
   * framing, not a separate kind of agent). Maps to the agent's system prompt.
   */
  system?: string
  /**
   * This agent provider session has nothing to do in its folder: it is asked one question and answers in words
   * (naming a session, sessions' `engine/title.ts`). An agent that can be started without its built-in
   * tools is, which is both cheaper — the tools and what they bring are most of what such a turn
   * sends — and safer: with no tool to reach for, a small model cannot mistake the words it is
   * given for work to do. A driver whose agent has no such mode ignores it and runs as usual.
   *
   * Every driver takes it, each as far as its agent lets it. Claude Code has one switch for it
   * (`--tools ""`), which takes a turn from ~23,000 tokens to ~3,600. Codex has none: its tools
   * ride on its feature flags, which go off one by one, and what is left is its own base
   * instructions — ~11,300 tokens down to ~8,800.
   *
   * An agent that speaks ACP keeps its tools, and is refused each one it asks for.
   *
   * None keeps its conversation: nobody goes back to it.
   */
  noTools?: boolean
  /**
   * Variables this session's agent gets on top of the driver's own environment: the session's
   * own, such as the account it works as at its git host.
   */
  env?: Readonly<Record<string, string>>
  /**
   * A folder outside {@link cwd} whose skills the agent has too, laid out as a copy's are
   * (`.claude/skills/<name>`, `.agents/skills/<name>`): the session's own, for a session that works in the
   * project's folder, where nothing of the session's is put. A driver whose agent takes none ignores it.
   */
  skillsFolder?: string
  /** Abort the whole session; disposing kills the underlying process. */
  signal?: AbortSignal
  /**
   * End the turn that runs when it fires, as the person's Stop does in Claude Code: the agent is
   * asked to stop where it is, the work it runs in the background ends with its turn, also when the
   * agent only waits on that work, its conversation keeps everything up to there, and the turn
   * resolves with {@link DriverTurn.stopped} rather than failing. A driver that cannot ask its agent
   * ends the process instead, as {@link signal} does. Fired with {@link FOR_RESTART} as its reason,
   * the program that runs it stops to start again, and the session pauses rather than stopping.
   */
  stop?: AbortSignal
  /**
   * Resume an agent provider session by its id (#720): seed the session so its very first
   * prompt (with `resume`) continues that conversation instead of starting fresh.
   * This is how a finished agent is revived from a UI — its agent provider session
   * id is threaded here so the opening message lands with the full prior context.
   * A driver that can't resume ignores it and runs fresh (the best-effort contract). One that can,
   * asked to continue a conversation its agent no longer has, throws `ConversationGoneError`.
   */
  resumeAgentProviderSessionId?: string
  /**
   * Keep the session's log, two files in a session record's shape at this directory, written as the
   * agent works (agent-driver's `attachLog`). The session exposes it as {@link AgentProviderSession.log} for the
   * caller to patch and to end.
   */
  log?: SessionLogOptions
  /**
   * Observe the agent's *own* progress as it works. Black-box granularity: we
   * forward these for visibility (a UI) but never branch control flow
   * on them. Isolated: a throwing callback must not break the agent.
   */
  onEvent?: (event: DriverEvent) => void
}

/** A booted agent provider session, bound to one workspace. */
export interface AgentProviderSession {
  /** Stable id the driver mints for it. The id the wrapped CLI gives its session, when it has one, is {@link DriverTurn.agentProviderSessionId}. */
  readonly id: string
  /** Absolute workspace path the agent is bound to. */
  readonly cwd: string
  /**
   * Send one prompt, let the agent's built-in loop run to completion, and
   * resolve with its final turn. Each call is a **fresh** invocation (fresh
   * context per loop pass) unless a driver documents otherwise.
   */
  prompt(text: string, opts?: DriverPromptOptions): Promise<DriverTurn>
  /**
   * Read a file the agent produced (the seam is the code). Optional: a driver
   * whose workspace is not host-readable may omit it and rely on a runner.
   */
  readCode?(path: string): Promise<string>
  /** The session's log, when {@link DriverStartOptions.log} asked for one. */
  readonly log?: SessionLog
  /**
   * One fresh prompt whose process starts now, before its words are known: the agent's own
   * start-up is done while nothing waits on it, and the words, once given, go straight to the
   * model. Measured with a small model and no tools: an answer in a second where a fresh process
   * takes two (Claude Code), and in two where it takes four (Codex, whose conversation is opened
   * ahead too). Optional: a driver without it is only ever prompted the usual way.
   */
  ready?(opts?: Pick<DriverPromptOptions, 'model' | 'effort'>): ReadyPrompt
  /** Tear the session down (kill the process, free resources). Idempotent. */
  dispose(): Promise<void>
}

/** A prompt whose process was started before its words were known ({@link AgentProviderSession.ready}). */
export interface ReadyPrompt {
  /** Send the words and wait for the turn. A process takes one prompt: a second, or one after it ended, is refused. */
  prompt(text: string): Promise<DriverTurn>
  /** Whether it is still waiting for its words: one whose process ended on its own takes none. */
  readonly waiting: boolean
  /** End the process without a prompt. Idempotent. */
  cancel(): void
}

/**
 * One thing an agent was given, as a session's page lists it: a file, an MCP server, a skill, or whatever else its driver
 * names. The driver says all of it in words, so a page draws it knowing nothing of what it is.
 */
export interface GivenItem {
  /** What it is called: `AGENTS.md`, `deploy`. */
  name: string
  /** More on it, said after its name: when the agent reads it, or what is wrong with it. A name in it is in backticks (`web/`). */
  note?: string
  /** What it says, which opens under it. */
  text?: string
  /** The name its text is kept under instead, where the log only names it: read as it is opened (`readSkillFile`). */
  kept?: string
  /** What is under it, which opens with it: a skill's `SKILL.md`. */
  items?: GivenItem[]
}

/** Per-prompt overrides. */
export interface DriverPromptOptions {
  /** Extra framing for just this prompt, appended after the session `system`. */
  system?: string
  /** Abort just this prompt (the in-flight invocation). */
  signal?: AbortSignal
  /**
   * Continue the agent's *previous* turn instead of starting fresh (#714): the
   * live-chat path resumes the same session so the message lands in the ongoing
   * conversation with full context. Best-effort — a driver that can't resume
   * (or has no prior turn yet) runs a fresh invocation, the normal case. Honored
   * by the Claude Code driver via `--resume <agentProviderSessionId>` and by the Codex driver via
   * its app server's `thread/resume`.
   */
  resume?: boolean
  /**
   * The inbox, a file of lines from outside the agent (`inbox.ts`): when the turn ends, every
   * line waiting there is sent as a further prompt of the same session, in order, until the file
   * is empty; then this prompt resolves with the last turn. Nothing waits for a line that has not
   * come: a later line is for a resume of the session by its id.
   */
  inbox?: string
  /**
   * `false`: the inbox is read while the turn runs, and is not drained when it ends. A prompt the
   * drain sends goes so: the drain sends what waits in the order it came, the next once this one ends.
   */
  drain?: false
  /**
   * What a line taken from the inbox changes for the prompts from it on, the caller's to say: it
   * is handed each line before the line is sent, with the options the line would go with, and
   * answers the ones it goes with instead (the sentence after it, say, when the line gives the session
   * a new level). An `attached` text in its answer goes with that one line alone (where the repos
   * the line gives the session were copied). Absent, every line goes with this prompt's options.
   */
  onInboxLine?: (line: PromptLine, sent: DriverPromptOptions) => Promise<DriverPromptOptions>
  /**
   * A sentence the caller adds after the prompt, and after every inbox line this prompt goes on
   * to send unless {@link onInboxLine} answers otherwise: the agent reads the two as one message, the sentence after an empty line. The `start`
   * event names it apart from the prompt, so a reader can show who said what.
   */
  added?: string
  /**
   * What the caller hands the agent with this one prompt, part by part: the agent reads them after the prompt
   * and before the added sentence, each after an empty line. No inbox line this prompt goes on to
   * send carries them. The `start` event names them apart from the prompt, like the added sentence, as one
   * text and who told each part of it ({@link joinParts}).
   */
  attached?: ToldPart[]
  /**
   * What the scheduler's check found that started the session, as {@link attached} begins with it: the
   * `start` event names it apart too, so a reader shows the scheduler's words without what the session's
   * modules hand every conversation after them. The agent reads it only in `attached`.
   */
  found?: string
  /**
   * The images the person's message goes with, by the names this computer keeps them under
   * (`@openagt/agent-driver`'s image store): the agent looks at them with this one prompt. No inbox
   * line this prompt goes on to send carries them; a line brings its own. The `start` event names them.
   */
  images?: string[]
  /**
   * The files the person's message goes with, of any kind, by the names this computer keeps them
   * under (`@openagt/agent-driver`'s file store, `<sha256>/<file name>`): the agent is told where each
   * is, after the prompt, and reads it from there as it needs it. Like {@link images}, this prompt's
   * alone; the `start` event names them.
   */
  files?: string[]
  /** Who the prompt is from. The `start` event names them; the agent is told only what the caller hands over. */
  by?: Sender
  /**
   * The model this prompt's turn runs on, by an id the agent takes ({@link DriverModel.id}, or the
   * full id it resolves to), when the agent can be told one; its own default when absent. Given
   * with each prompt, as a session can go on with another model (a message sent with another
   * pick): an inbox line goes with the one {@link onInboxLine} answers.
   */
  model?: string
  /**
   * How hard the model may think, by the names the agent itself takes ({@link DriverModel.efforts}):
   * `medium`, `high`, … Given with each prompt, as {@link model} is. A driver whose agent does not
   * take one ignores it.
   */
  effort?: string
  /**
   * The account this prompt's turn starts on, by its name on the agent provider's list, where the
   * session runs on accounts ({@link AccountRotation}): a message picked it (the session box's
   * Account). The session stays on it from then on, until a limit moves it on, as on any account.
   * Given only with the prompt that picks it.
   */
  account?: string
  /**
   * Whether a message read from the inbox while the turn runs needs a turn of its own: it changes
   * what a turn runs with, its {@link model}, its {@link effort} or its {@link account}, which a turn keeps to its end.
   * Such a message, sent to be read now, is not handed to the agent: the turn is ended where it is,
   * as the person's Stop ends it (the work it left in the background ends with it, and the
   * session's log says what that was), and the message is the next prompt, the line
   * {@link onInboxLine} is handed. One sent for later waits for the turn's end, as any does.
   */
  ownTurn?: (line: Extract<PromptLine, { kind: 'message' }>) => boolean
  /**
   * The most tokens of conversation the session holds from this prompt on: its agent compacts it
   * there, as its CLI allows (`AgentDriverOptions.context`). Absent: the model's full window. Given
   * with each prompt, as a session's pick can change between two (a message sent with another
   * Context): an inbox line goes with the one {@link onInboxLine} answers. A driver whose agent
   * has no such setting ignores it.
   */
  contextCap?: number
  /**
   * The question a turn's last message ends on, as the caller reads it (the block a skill taught
   * the agent), for a turn whose agent asked with no tool of its own; absent, a message asks
   * nothing. The turn reports it as it reports a question asked with the agent's own tool.
   */
  questionIn?: (text: string) => Question | undefined
}

/** The outcome of one {@link AgentProviderSession.prompt} turn. */
export interface DriverTurn {
  /** The agent's final assistant text for this prompt. */
  text: string
  /** The agent provider's session id for this turn, when it exposes one: the handle a UI links to. */
  agentProviderSessionId?: string
  /** Token + cost accounting for this turn, when the agent reports it (#322). */
  usage?: DriverUsage
  /**
   * The question the agent asked with a tool of its own, as Claude Code's AskUserQuestion: the
   * driver ended the turn on it, so the person answers it the same way as one written in the text.
   */
  question?: Question
  /** The turn was ended on purpose ({@link DriverStartOptions.stop}): over, not failed. */
  stopped?: true
  /**
   * What the agent was still running when a restart of the program that runs it ended its turn ({@link FOR_RESTART}):
   * the command it waited on and those in the background, as it wrote them, in the order they began.
   */
  cutOff?: string[]
  /**
   * Lines the turn took from the inbox while it ran but could not hand the agent then: a message
   * sent for after the turn, or one the turn ended before it took. The next prompts, in order.
   */
  held?: InboxLine[]
}

/**
 * Token and cost accounting for one turn, as reported by the wrapped agent (#322).
 * Claude Code emits this on its final `result` line; drivers that cannot report
 * it simply omit it. Costs are whatever the agent computed, in USD.
 *
 * Tokens are the part every agent reports; the price is the part only some do
 * (#540). So `costUsd` is optional and the tokens are not: Codex reports counts
 * and no price, and an agent that can't price a turn reports the tokens it does
 * know rather than nothing at all.
 */
export interface DriverUsage {
  /**
   * Cost of the turn in USD, when the agent prices its own turns. Omitted when it
   * doesn't — never `0`, which would read as free rather than as unknown.
   *
   * Note this is a notional price under a subscription: the user pays a flat fee,
   * and the agent reports what the turn would have cost on metered API pricing.
   * What counts toward a subscription's limits is its usage, which {@link DriverAccountUsage}
   * carries and a spending limit (#519) gates on.
   */
  costUsd?: number
  /**
   * `costUsd` is the conversation's whole cost so far, not this turn's: Claude Code says so of a session of its own it resumed,
   * which every turn after the first is. The turn's own is what it grew by since the last one said.
   */
  costSoFar?: true
  /** Non-cached input tokens. */
  inputTokens: number
  /** Output tokens. */
  outputTokens: number
  /** Tokens read from the prompt cache. */
  cacheReadTokens: number
  /** Tokens written to the prompt cache. */
  cacheCreationTokens: number
  /**
   * How much of the model's context the conversation filled when the turn ended: the last model
   * call's whole prompt (cached part included) plus what that call wrote. Not the turn's total —
   * a turn makes several calls over one growing conversation, and adding those up would say the
   * window is far fuller than it is. Absent when the agent reports no per-call reading.
   */
  contextTokens?: number
  /** How much the model's context holds, as the agent's CLI says it of the model that ran the turn; absent where it says nothing. */
  contextWindow?: number
}

/**
 * Where the account's usage stands, as reported by the wrapped
 * agent (#517). Claude Code emits one of these per turn on its `stream-json`
 * output; drivers that cannot report it simply omit it. This is the account
 * limit, not this agent's spend — {@link DriverUsage} covers the latter.
 */
export interface DriverRateLimit {
  /**
   * Whether the account may still spend against this window: `allowed`,
   * `allowed_warning`, or `rejected`. Left open rather than a union — only
   * `allowed` has been observed, and a status we don't know is the signal we're
   * capturing for, so it must surface rather than be dropped.
   */
  status: string
  /**
   * Which usage window this reports on (`five_hour`, `seven_day`,
   * `seven_day_opus`, `seven_day_sonnet`, `weekly`). Left open for the same
   * reason: the agent adds windows as plans change.
   */
  window: string
  /** When the window resets, epoch **milliseconds** (the agent reports seconds). */
  resetsAt: number
  /**
   * Every window the account has, each with how much of it is gone: the line carries them all,
   * whichever one `window` names. What an account that cannot read its own `/usage` is known by.
   */
  windows?: DriverRateWindow[]
}

/** One of the account's windows as a turn's rate-limit line says it: its name, how full, when it resets. */
export interface DriverRateWindow {
  /** The agent's name for it: `five_hour`, `seven_day`, `seven_day_opus`… */
  window: string
  /** How much of the window is gone, 0-100. */
  percentUsed: number
  /** When it resets, epoch milliseconds. */
  resetsAt: number
}

/**
 * One usage window and how much of it the account has burned (#521).
 *
 * The three concepts here are easy to confuse. {@link DriverUsage} is what *this
 * session* spent. {@link DriverRateLimit} is a per-turn traffic light (are we still
 * allowed to spend, and when does the window reset). This is the missing middle:
 * the *proportion* of a window consumed, which is the only one of the three that
 * can fill a progress bar.
 */
export interface DriverAccountUsageWindow {
  /** The window's name exactly as the agent phrased it, e.g. `"Current session"`. */
  label: string
  /**
   * Normalized window, so callers can gate without matching on prose.
   * `session` is Claude's 5-hour window, `week` its all-models week, and
   * `week-model` a single model's week (Opus/Sonnet get their own).
   *
   * Note there is deliberately no `day`: Claude measures a 5-hour session and a
   * week, and nothing per day.
   */
  kind: 'session' | 'week' | 'week-model' | 'unknown'
  /** How much of the window is gone, 0-100. */
  percentUsed: number
  /**
   * When the window resets, as the agent worded it (`"Jul 18 at 7am
   * (Asia/Jerusalem)"`, `"in 2h 53m"`): no year, and a time from the moment it
   * was said. {@link DriverRateLimit.resetsAt} carries the exact epoch for the
   * window it reports on.
   */
  resetsAtText?: string
  /** When the window resets, epoch milliseconds, where the reading knows it: a turn's rate-limit line does, and the agent's words for it when they parse, read at the moment they were said. */
  resetsAt?: number
}

/**
 * Why a usage read came back empty.
 *
 * The split that matters is transient vs authoritative. `fetch-failed`,
 * `timeout` and `unrecognized` describe *this attempt* (the agent's own usage
 * fetch can be refused upstream, with a penalty window), so a recent reading is
 * still worth showing and asking again may work. The remaining reasons describe
 * the account or the install and are a statement about the setup, so a retained
 * reading must not outlive them.
 */
export type DriverAccountUsageUnavailableReason =
  /** The agent's own usage fetch failed, e.g. refused upstream. Transient. */
  | 'fetch-failed'
  /** The agent did not answer in time. Transient. */
  | 'timeout'
  /** The agent binary isn't installed or isn't on `PATH`. */
  | 'agent-not-found'
  /** The account has no usage to report (e.g. API-key auth). */
  | 'no-subscription'
  /**
   * The agent answered, but not in a shape we recognize (it reworded the readout).
   *
   * Transient, because it describes one answer rather than the install: an
   * update notice printed ahead of the JSON, or empty stdout while the CLI
   * swaps itself under a long-lived process, both land here and both are gone by
   * the next read (#960).
   */
  | 'unrecognized'

/** Whether a {@link DriverAccountUsageUnavailableReason} describes this attempt rather than the setup. */
export function isTransientUsageReason(reason: DriverAccountUsageUnavailableReason): boolean {
  return reason === 'fetch-failed' || reason === 'timeout' || reason === 'unrecognized'
}

/**
 * Where the account's usage stands (#521), as a whole reading.
 *
 * Modelled as available-or-not rather than as an empty window list, so a caller
 * can't mistake "we couldn't ask" for "nothing is used".
 */
export type DriverAccountUsage =
  | { available: true; windows: DriverAccountUsageWindow[] }
  | { available: false; reason: DriverAccountUsageUnavailableReason }

/**
 * One piece of work the agent runs in the background, as its CLI names it: `id` is the CLI's own
 * for it, `description` the agent's few words for it, `command` the shell command when it is one,
 * and `since` when it began (ISO 8601).
 */
export interface BackgroundTask {
  id: string
  description?: string
  command?: string
  since: string
}

/**
 * One file a tool call changed, as the call's own CLI reports it: the path as the CLI names it,
 * how many lines the call added and how many it removed, and `created` when the call made the file.
 * A file it moved is said by its new path.
 */
export interface FileChange {
  path: string
  added: number
  removed: number
  created?: true
}

/**
 * An image a call gave back to the agent, as its driver read it off the call's answer: the bytes the
 * agent saw (a screenshot a tool took), or the file it viewed, by its path. The session's log keeps
 * each ({@link KeptImage}) and writes no bytes in the diary.
 */
export type SeenImage = { mediaType: string; data: string } | { path: string }

/**
 * An image of the session's kept on this computer, as it was when the agent read it, made it, or named it
 * in a message: `name` is the name the image store keeps it under (the one a message's images are
 * kept under), and `path` the file as the agent named it, when it was a file.
 */
export interface KeptImage {
  name: string
  path?: string
}

/**
 * A black-box progress event from the wrapped agent. A caller shows these for
 * visibility but never gates on them: the gate is the code and the outcome, not
 * which tool the agent reached for.
 */
export type DriverEvent =
  /**
   * A message the person sent while the agent worked reached it now, between two of its steps:
   * `id` is the one its inbox line carried. The agent read it with what it was doing, in the same
   * turn, so a reader shows it here, where it landed. `attached` and `added` are what the caller
   * handed over with it and put after it, as a `start` event names them, `attachedParts` who told
   * each part of `attached`, and `by` who sent it.
   */
  | { type: 'steered'; text: string; id?: string; images?: string[]; files?: string[]; attached?: string; attachedParts?: PartLength[]; added?: string; by?: Sender }
  /**
   * A message queued for after the turn (its inbox line's `later`) is held by the session now, as `id`,
   * its inbox line's: what the session's page shows waiting over its box, wherever it was queued
   * from.
   */
  | { type: 'queued'; id: string; text: string; images?: string[]; files?: string[] }
  /** The queued message `id` is no longer waiting for the turn's end: taken back, or sent at the agent's next step. */
  | { type: 'unqueued'; id: string }
  /** A prompt was sent; the agent's loop is starting. `attached` is the text the caller handed over with it ({@link DriverPromptOptions.attached}), `attachedParts` who told each part of it, `added` the sentence the caller put after it ({@link DriverPromptOptions.added}) `images` the images it went with ({@link DriverPromptOptions.images}) and `files` the files ({@link DriverPromptOptions.files}): the agent got all of it. `by` is who it is from ({@link DriverPromptOptions.by}), and `found` what the scheduler's check found that started the session, the start of `attached` ({@link DriverPromptOptions.found}). */
  | { type: 'start'; prompt: string; attached?: string; attachedParts?: PartLength[]; found?: string; added?: string; images?: string[]; files?: string[]; by?: Sender }
  /**
   * What the agent was given beside its prompt, as its own program says it loaded it for the conversation (#2820):
   * `given`, group by group (its files, its MCP servers, its skills), each under its `label`, with a `note` on all of the
   * group; and `system`, the caller's own words in its system prompt. Said by each process that keeps a log once its agent
   * is at work, and again as its turn ends, an MCP server having maybe connected between; the log keeps it when it changed.
   */
  | { type: 'loaded'; given: { label: string; note?: string; items: GivenItem[] }[]; system?: string }
  /**
   * The agent provider announced its session's id, at the start of the turn (#1322). `result` repeats it,
   * but a turn that never settles — a manual Stop, an error, a kill — used to take the id down
   * with it, and with it the agent's `claude --resume` handle. A caller records this one rather
   * than showing it: the id is plumbing, not conversation.
   */
  | { type: 'agent-provider-session'; agentProviderSessionId: string }
  /**
   * The model the turn runs on, as the agent's CLI names it once it has started: its full id
   * (`claude-opus-5-5` for `opus`, or for no model picked), so a session says which model ran even
   * after the alias moves on. A driver whose CLI does not say omits it. `effort` is how hard it
   * thinks, the one picked or else the one in force, when the driver can tell; a driver may say
   * the model again once it can.
   */
  | { type: 'model'; model: string; effort?: string }
  /**
   * The account of the agent's the turn runs on, by its name on this computer's list, where the
   * session runs on its accounts ({@link AccountRotation}), one too: said as each turn takes one, and
   * again when a limit moves the session on to another. Like the model, a fact of the session, kept on its record.
   */
  | { type: 'account'; account: string }
  /**
   * An assistant text chunk streamed out. `subagent`, here and on `action`, `output` and `thought`,
   * is the id of the {@link DriverEvent subagent} the CLI says wrote it, when it was not the agent
   * itself: a reader shows those events as that subagent's own, and never as the agent's. `images`
   * is no driver's to set: the session's log keeps the image files the message names (`![chart](chart.png)`)
   * as they were when it was written, each by its address as the message wrote it (`path`).
   */
  | { type: 'text'; text: string; subagent?: string; images?: KeptImage[] }
  /**
   * The message the agent is writing, as far as it has got: the whole text so far, not the newest
   * piece. Its `text` event follows once the message is whole. With `thought`, it is what the agent
   * is thinking, and its `thought` event follows once the thought is whole. Live only: a log keeps
   * it beside the diary for a watcher to read, and never in the diary. A driver whose CLI sends no
   * pieces sends none.
   */
  | { type: 'partial'; text: string; thought?: true }
  /**
   * The agent used a tool: its name, and `detail`, the one argument that says what it did (the
   * command, the file, the URL, the skill), on one line and cut short. A tool whose arguments hold
   * none of those has no `detail`. `whole` is that argument as it was given, lines kept, when `detail`
   * is not all of it (a command of several lines, or a long one); it is cut too, to the size limit
   * of an output. `id` is the call's own id in its CLI, the one its `output` event names.
   * `summary` is the agent provider's own few words for what the call does ("List project files"),
   * when it gave some beside the detail.
   */
  | { type: 'action'; label: string; detail?: string; whole?: string; summary?: string; id?: string; subagent?: string }
  /**
   * What a tool call gave back once it was over: `id` is its `action`'s, `text` is what it printed,
   * cut to a size limit (`cutOutput`). `failed` says the call failed; `exitCode` is the command's
   * exit code, for a CLI that reports one. `changed` is the files the call changed, as its CLI
   * reports them: an edit, a write, a patch. A call that gave nothing back and changed no file has
   * no `output`. `held` is no driver's to set: a reader that hands the event on without its `text`
   * (a page that asks for it when the call is opened) says so with it.
   *
   * `seen` is the images the call gave back to the agent, which its driver says; the session's log
   * keeps them and writes none of it in the diary. `images` is no driver's to set either: it is what
   * the log kept of the call, the images it gave back and the image files it made.
   */
  | { type: 'output'; id: string; text: string; failed?: true; exitCode?: number; changed?: FileChange[]; subagent?: string; held?: true; seen?: SeenImage[]; images?: KeptImage[] }
  /**
   * A **subagent the wrapped CLI started inside its own session**: a second agent in the same
   * process, on the same copy, which the parent handed a task of its own. Nothing to do with
   * this project's own subagents (separate sessions on separate branches) — this is the agent provider's
   * own tool, and a reader shows it as one row that is live and then is over.
   *
   * `id` is stable across the same subagent's updates, so a reader replaces its row rather than
   * appending a second one, and the events the subagent's own messages make carry it as their
   * `subagent`. `call` is the id of the `action` that started it, when that is not `id`: a driver
   * whose one call can start several subagents gives each an id of its own and the call's as
   * `call`. On Claude Code `id` is the `Agent` call's `tool_use` id — one call is one subagent. On
   * Codex it is the sub agent's own thread id, with no `call` (multi-agent v2's `subAgentActivity`:
   * its name off its path, `/root/review` is `review`, and the model it resolved; on an older
   * Codex, a `collabAgentToolCall` item's `receiverThreadIds`).
   *
   * `status` is the only part a reader may gate a row on: `working` while it runs, `ended` once it
   * is over, `failed` when it did not go through (Codex's `declined` reads as `failed` too). A
   * Claude Code subagent run in the background is over when the CLI says its task is, not when its
   * call answers: that answer only says it began.
   * Everything else is whatever the CLI happened to say and is **absent** when it said nothing,
   * never guessed or defaulted. Claude Code gives the name (the call's `description`), the `role`
   * (its `subagent_type`), the `prompt`, and a `model` only when the call overrode the parent's.
   * An older Codex gives the item's `model` and `prompt`, and no name.
   * `prompt` is cut to the size limit of an output (`cutOutput`).
   *
   * Emitted **beside** the `action` and `output` events of the same call, which both drivers go on
   * emitting unchanged: whoever renders this event renders one row for the subagent and skips
   * those two for the same call: the one `call` names, else the one of the same `id`.
   *
   * `task` is what the person's ■ stops it by ({@link InboxLine} `stop-task`), once its CLI named
   * one (Claude Code's task id, said a moment after the subagent began): absent where it cannot be
   * stopped alone. `stopped` is its end on that ■.
   */
  | { type: 'subagent'; id: string; call?: string; status: 'working' | 'ended' | 'failed' | 'stopped'; task?: string; name?: string; role?: string; model?: string; prompt?: string; tokens?: number; toolUses?: number }
  /** How many tokens the turn's model calls have written so far, its subagents' too, when its CLI says: not what they read. */
  | { type: 'tokens'; tokens: number }
  /**
   * How much of the model's context the agent's conversation fills now, its subagents' apart: said
   * after each of its model calls, while the turn goes on ({@link DriverUsage.contextTokens} is
   * the turn's last). Like the model, a fact of the session, kept on its record and not in its diary.
   */
  | { type: 'context'; tokens: number }
  /** The agent began to think: until what it thinks comes to a message or a call, it is thinking. */
  | { type: 'thinking' }
  /** What the agent thought before it acted, as its CLI summarizes it. */
  | { type: 'thought'; text: string; subagent?: string }
  /**
   * The agent is idle, waiting on work it runs in the background: its turn goes on once that work
   * ends and wakes it. `tasks` is the whole set it waits on, said each time the agent goes idle;
   * none means it is awake again, waiting no more. A driver whose CLI runs nothing in the
   * background sends none.
   */
  | { type: 'background'; tasks: BackgroundTask[] }
  /**
   * The turn settled with this final text. `agentProviderSessionLink` is the real URL of the agent provider session,
   * for a driver whose sessions have one of their own (#1317) — a cloud session, say — so a
   * caller can link there instead of the generic entry point; drivers without one omit it.
   * `anchorSha` is the hand-off anchor commit (#1601), for a driver whose session does its
   * work on a branch of its own naming that this computer can only recognize later by
   * ancestry; drivers whose work stays on the designated branch omit it.
   */
  | { type: 'result'; text: string; agentProviderSessionId?: string; agentProviderSessionLink?: string; anchorSha?: string; usage?: DriverUsage }
  /** Where the account's usage stands (#517). */
  | { type: 'rate-limit'; limit: DriverRateLimit }
  /** The agent (or its transport) errored. */
  | { type: 'error'; message: string }
  /** Something the driver worked around, worth telling the user about (#778). */
  | { type: 'notice'; message: string }
  /** The turn ended on a question the agent will not decide alone: its `await-choices` block, parsed (`question.ts`). */
  | { type: 'question'; question: Question }

// A question the agent stopped to ask: how a turn ends when the agent will not decide alone, which
// every driver reports the same way (`DriverTurn.question`, a `question` event).

/** One option of a question: what the user picks between. */
export interface QuestionOption {
  /** Stable id an answer is posted back against; synthesized from position when the agent names none. */
  id: string
  /** The option as shown to the user. */
  label: string
  /** An optional one-liner under the label. */
  detail?: string
  /** Starts checked. Only meaningful on a {@link Question.multi} question. */
  default?: boolean
  /** Picking this ends the session rather than resuming the agent with it: the user takes over. */
  stop?: boolean
}

/** A question the agent stopped to ask. */
export interface Question {
  /** The question shown above the options. */
  title: string
  /** A word or two naming the question ("Background"): what it is called once it is passed by. */
  header?: string
  /** The options to pick between: at least one, or it is no question. */
  options: QuestionOption[]
  /** The option to default to when nobody is there to answer, when the agent named one. */
  recommended?: string
  /** Any number of options may be picked rather than exactly one. */
  multi?: boolean
  /** A markdown file the question is about (a plan under approval). */
  file?: string
  /**
   * The questions the agent asked at once with this one, after it, as Claude Code's
   * AskUserQuestion asks up to four: the card asks them one after the other, and the agent is
   * told every answer together (`answersPrompt`).
   */
  next?: Question[]
}

// The inbox: what reaches a running agent from outside, one line per message or answer.

/** One line of the inbox. */
export type InboxLine =
  /**
   * The user's own words to the agent. `publish` is how far the session takes its work from this
   * message on, in the words of the tool that runs it, which reads it (`agent-runner`'s levels, or
   * `nothing`): a driver sends the words alone. `id` names the message for the lines that act on
   * it and for the `steered` event that says it landed. `later` keeps it for after the turn, as
   * Claude Code's ⌘Enter does, rather than handing it to the agent while it works. `images` are the
   * images it goes with, by the names this computer keeps them under ({@link DriverPromptOptions.images}),
   * and `files` the files ({@link DriverPromptOptions.files}); with either, `text` may be empty.
   * `options` are the caller's own, what changes with this message for it and the ones after it (a
   * repo given to the session, say): a driver reads none of them, and hands them back with the line
   * ({@link DriverPromptOptions.onInboxLine}), for the caller to act on before it is sent. `by` is
   * who sent it, in the caller's own words; the
   * `start` or `steered` event it becomes says so.
   */
  | { kind: 'message'; text: string; publish?: string; id?: string; later?: true; images?: string[]; files?: string[]; options?: object; by?: Sender }
  /** The user's answer to the question the agent stopped on: the question's title and the chosen label or labels. `by` as on a message. */
  | { kind: 'answer'; question: string; answer: string; by?: Sender }
  /** Take back the message `id`, which has not reached the agent yet: the person edits it instead. */
  | { kind: 'cancel'; id: string }
  /**
   * With `id`, promote that queued message to delivery at the agent's next step. Without an id,
   * hurry messages already handed over by moving the agent's current work into the background.
   */
  | { kind: 'now'; id?: string }
  /**
   * Stop one task the agent runs while it goes on: a command it left in the background, or a
   * subagent, by the id its driver said it by (a {@link BackgroundTask}'s `id`, a subagent's
   * `task`), as the ■ on its row in Claude Code does. The agent is told, and goes on.
   */
  | { kind: 'stop-task'; task: string }

/** A line that is a prompt of its own once the turn is over: a message or an answer. */
export type PromptLine = Extract<InboxLine, { kind: 'message' | 'answer' }>

// The session's log: two files in the shape of a session record, written as the agent works.

/** How the session ended: finished, stopped, failed, waiting on an answer to the question its last turn asked, or paused while the program that runs it starts again. */
export type LogEndStatus = 'done' | 'stopped' | 'failed' | 'waiting' | 'paused'

/**
 * The reason a session's stop ({@link DriverStartOptions.stop}) and its steps' signal are aborted with
 * when the program that runs it stops to start again (#2452): the session pauses where it can go on,
 * rather than stopping, and that program resumes it.
 */
export const FOR_RESTART = 'restart'

/** What the card holds; every field but `id` is optional and the caller's to give or patch. */
export interface LogCard {
  id: string
  startedAt?: string
  /** When the agent was last prompted (ISO 8601), whoever or whatever sent it: the last `start` or `steered` event. */
  promptedAt?: string
  intent?: string
  /** The session's short name, two to five words, as a list shows it; absent until something names it. */
  title?: string
  driver?: string
  model?: string
  /** How hard the model thinks, by its agent's names: the one picked, or the one in force when the driver can tell. */
  effort?: string
  /** The account of the agent's the session runs on, where it runs on its accounts (the `account` event). */
  account?: string
  branch?: string
  pr?: { number: number; url: string }
  /** How much of the model's context the conversation fills, as of its agent's newest model call (a `context` event, else {@link DriverUsage.contextTokens}). */
  contextTokens?: number
  /** How much the model's context holds, as its CLI said at the last turn ({@link DriverUsage.contextWindow}). */
  contextWindow?: number
  /**
   * Since when the agent's turn is over and it waits, idle, on commands it runs in the background
   * (ISO 8601): the first `background` event of that wait. Absent while it works, waits on its
   * subagents alone, or once the session ended.
   */
  backgroundSince?: string
  caller?: Record<string, unknown>
}

/** Where the log goes, and the card it starts with. */
export interface SessionLogOptions {
  dir: string
  card: LogCard
  /**
   * The files are there already, from an earlier agent provider session of the same session: the diary is kept and
   * appended to, and the card is rewritten `running`. Without it the diary starts empty.
   */
  continue?: boolean
}

/** A card as written. */
export interface WrittenCard extends LogCard {
  startedAt: string
  status: 'running' | LogEndStatus
  endedAt?: string
  cost?: number
}

/**
 * A session's log, as its caller uses it ({@link AgentProviderSession.log}): the card it keeps, patched as
 * the session goes and ended once it is over. agent-driver keeps it in two files at the directory
 * {@link SessionLogOptions.dir} names, in the shape of a session record.
 */
export interface SessionLog {
  readonly card: WrittenCard
  /** The card's path. */
  readonly cardPath: string
  /** The diary's path: one JSON line per thing that happened. */
  readonly diaryPath: string
  /** The live file's path: the message or the thought the agent is writing, while it writes it. */
  readonly livePath: string
  /** Write one event to the diary, as the session does with each it sees. */
  record(event: DriverEvent): Promise<void>
  /** Change fields of the card: one given as `undefined` is removed. */
  patch(fields: { [K in keyof Omit<LogCard, 'id'>]?: LogCard[K] | undefined }): Promise<void>
  /** Name the session: its title on the card, and a line in the diary. */
  title(text: string): Promise<void>
  /** End the log: the card's status and end time, and an `ended` line, saying who ended it when that was not its agent (the program that runs it, pausing it for a restart). */
  end(status: LogEndStatus, detail?: string, by?: Sender): Promise<void>
  /** Open an ended log again, for more turns of the same session. */
  reopen(): Promise<void>
  /** Resolves once every write so far has landed. */
  settled(): Promise<void>
}

// Whether an agent provider can start a session here, asked before a session spends a copy on it.

/** What stands in the way of a session: problems stop it, warnings are said and do not. Each line names its own fix. */
export interface DriverReadiness {
  problems: string[]
  warnings: string[]
  /** What a press does about the problem, when the adapter has a command for it: install the CLI, or log it in. */
  fix?: DriverFix
  /** The CLI's own login is out, and an added account is what sessions use: its own login is no account to show. */
  ownSignedOut?: true
}

/** The command a press runs about a problem: one the adapter declared, never one from a page. */
export interface DriverFix {
  kind: 'install' | 'sign-in'
  /** A shell command line, shown under the button as it is run. */
  command: string
  /** The line of `problems` this answers: a page that says it in its own words, beside its press, leaves that line out. */
  problem: string
}

// What a driver sees of a person's several accounts: one account, the rotation it is handed, and
// what it answers a turn on an account with. Which account takes a turn is the rotation's; what an
// added account's login is, and how a turn runs on it, is the driver's.

/** One account as the list keeps it. */
export interface AgentAccount {
  /** Its name, as the person gave it; unique. The person's own login has none until they give one. */
  name: string
  /** An added account's login, as its agent keeps it. None for the person's own: the agent has that one. */
  login?: string
  /** Who the login is at its agent's service, when the computer that made it knew: an agent told it lists what that account may use. */
  accountId?: string
  /** When it was added, ISO 8601. */
  added?: string
  /** When a limit it hit frees, epoch milliseconds: until then no session picks it, unless its agent says it has room again. */
  limitedUntil?: number
  /** When that limit was hit, epoch milliseconds: a reading of how full it is from before then says nothing of it. */
  limitedAt?: number
  /** Its agent refused it rather than a limit keeping it out, as it said why ("Claude Code can't use your Claude subscription…"): kept out the same, until `limitedUntil`, and no reading of how full it is frees it sooner. */
  refused?: string
  /** Its windows as the last turn on it said them. */
  windows?: DriverRateWindow[]
  /** When those were said, epoch milliseconds. */
  windowsAt?: number
  /** When its week resets, its month for a plan with no week, epoch milliseconds, as its agent last said: sessions take the account that resets first. */
  resetsAt?: number
  /** Its plan, by its service's own word ("free", "pro"), as its agent last said. */
  plan?: string
  /** On a computer shared by a team, who added it, by GitHub username; none: from before, every owner's. */
  owner?: string
  /** Shared with the team by its owner: everyone's sessions may use it. */
  shared?: true
  /** What keeps it out at one provider, by the provider's id, for an agent whose account holds a login at each of several ({@link AgentLogins.providers}): its other logins go on. */
  limits?: Record<string, AccountLimit>
}

/** What keeps an account out, and until when: see the same fields of {@link AgentAccount}. */
export type AccountLimit = Pick<AgentAccount, 'limitedUntil' | 'limitedAt' | 'refused'>

/** What a turn's own output said of the account it ran on, read once the turn is over. */
export interface AccountReading {
  /** Whether the account's limit is what stopped the turn. */
  limited: boolean
  /** The agent refused the account itself, no limit (its plan ended, a payment is past due, its sign-in was refused): what it said. */
  refused?: string
  /** When that limit frees, epoch ms, when the agent said. */
  resetsAt?: number
  /** The account's windows as the turn said them. */
  windows?: DriverRateWindow[]
  /** The conversation, so far as the turn got: what the next account continues. */
  agentProviderSessionId?: string
  /** The model it ran on, for an agent whose accounts do not all have the same: the next account has it too. */
  model?: string
}

/** What one turn on one account came to, as its agent read it. */
export interface AccountTurn extends AccountReading {
  /** The turn, when it ended with one. */
  turn?: DriverTurn
  /** What it threw, when it did. */
  failure?: unknown
}

/** What a driver gives a rotation to run one turn with. */
export interface RotatedTurn {
  /** The account the session is on, kept across its turns until a limit moves it on, or a message picks another ({@link DriverPromptOptions.account}). */
  current: { account?: string }
  text: string
  opts: DriverPromptOptions
  emit: (event: DriverEvent) => void
  /** Whether the session or the turn was stopped: a stop is never a limit to switch over. */
  stopped: () => boolean
  /** The conversation the next account continues. */
  continueFrom: (agentProviderSessionId: string) => void
  /** One turn on `account`: the person's own login, as the agent keeps it, when the account has none. */
  run: (account: AgentAccount, said: string, sent: DriverPromptOptions) => Promise<AccountTurn>
}

/** The accounts a driver's sessions run on. */
export interface AccountRotation {
  /** The account a session takes first in this environment, when any is free. */
  first(env: NodeJS.ProcessEnv): AgentAccount | undefined
  /** A turn on the accounts of this environment, handing over at a limit. */
  turn(env: NodeJS.ProcessEnv, on: RotatedTurn): Promise<DriverTurn>
}

// What only an agent provider knows of its accounts, given with it (`AgentProvider.accounts`, #2394): its
// own login, how a new one is signed in, its logout, how full an account is now, and what it keeps
// of an added account beside the list. The list, its order and the next free account taking over
// at a limit are the sessions package's, the same for every agent.

/** One window of an account as a reading says it: its name, how full, and when it resets where that is known. */
export interface UsageWindow {
  /** `five_hour`, `seven_day`, `thirty_day`; `seven_day_opus`, one model's own week, for an agent that has those. */
  window: string
  /** How much of the window is gone, 0-100. */
  percentUsed: number
  /** When it resets, epoch milliseconds, when the reading said. */
  resetsAt?: number
}

/** How the person is told where to sign in to an account being added: each agent's sign-in calls the ones it has a use for. Unsaid, this computer's browser opens and that is all. */
export interface SignInSaid {
  /** A page that gives a code to bring back, opened in a private window or on another device: the code goes back through `paste`, which says whether the sign-in took it to check. */
  onLink?: (url: string, paste: (code: string) => boolean) => void
  /** The code brought back was not taken: the sign-in waits for another. */
  onRefused?: () => void
  /** The page, as this computer's browser opens on it: what a person copies into a private window. */
  onUrl?: (url: string) => void
  /** A code the person types at `url`, on a computer with no browser. */
  onCode?: (code: string, url: string) => void
  /** Stop it: nothing is kept. */
  signal?: AbortSignal
}

/** Who a login is at its agent's service, what the agent keeps of it (#2529): each part where it is known. */
export interface LoginWho {
  /** The person's name there. */
  name?: string
  email?: string
  /** The plan the account is on, as the service names it: `Max`, `pro`. */
  plan?: string
  /** Each login the account holds, for an agent whose account holds several ({@link AgentLogins.providers}). */
  logins?: ProviderLogin[]
}

/** One login of an account that holds several: where it is, and whose, as far as the agent keeps that. */
export interface ProviderLogin {
  /** The provider's id ({@link LoginProvider.id}). */
  provider: string
  /** The provider, in a person's words: `ChatGPT`, `GitHub Copilot`. */
  name: string
  email?: string
  plan?: string
  /** It is an API key, paid by use. */
  key?: true
}

/** A provider an account can be signed in to, for an agent that runs the models of several. */
export interface LoginProvider {
  id: string
  /** What a person knows it by: `ChatGPT`, `OpenRouter`. */
  name: string
  /** It is signed in to on a page, with a plan or an account there. */
  page?: true
  /** It takes an API key. */
  key?: true
  /** Among the few offered before the rest. */
  common?: true
}

/** The providers of an agent whose account holds a login at each of several, and whose models come from those. */
export interface AccountProviders {
  /** Every provider an account can be signed in to, the common ones first. */
  list(env: NodeJS.ProcessEnv): Promise<LoginProvider[]>
  /** The providers `account` is signed in to, from what the agent keeps: quick enough to ask at each read. */
  signedInAt(account: AgentAccount, env: NodeJS.ProcessEnv): string[]
  /** Sign in to `provider`, with the API `key` where one is given, else on its page, where `said` is told. To `account`, where its earlier login at the provider goes; to a new one where it is unsaid, whose login is answered. */
  signIn(account: AgentAccount | undefined, provider: string, key: string | undefined, said: SignInSaid, env: NodeJS.ProcessEnv): Promise<SignedIn>
  /** Take the login at `provider` off `account`. */
  signOut(account: AgentAccount, provider: string, env: NodeJS.ProcessEnv): Promise<void>
  /** The provider whose limit `model` counts on. */
  of(model: string): string
  /** Whether `account` can run `model`, as the agent says now. */
  hasModel(account: AgentAccount, model: string, env: NodeJS.ProcessEnv): Promise<boolean>
}

/** What a sign-in came to: the login an added account keeps, the account given to it that the person signed in to once more (`listed`), or why there is none. */
export type SignedIn = { ok: true; login: string } | { ok: false; listed: AgentAccount } | { ok: false; error: string }

/** An agent provider's accounts on this computer, as only the agent knows them. */
export interface AgentLogins {
  /** The list, by the name its file and a profile's pick go by: `claude`, `codex`, `opencode`. */
  readonly list: string
  /** The service an account is at, as a person reads it in a sentence: `Claude`, `Codex`. */
  readonly service: string
  /** The logins the agent takes from its environment before its own: one given there is not signed out here. */
  readonly envLogins: readonly string[]
  /** Whether the agent's program is on this computer: an account of it cannot be added before. */
  installed(): Promise<boolean>
  /** Whether the agent has a login of the person's own in `env`, from what it keeps: quick enough to ask before each turn, as asking the agent is not. */
  ownLoginThere(env: NodeJS.ProcessEnv): boolean
  /** Who a login is at the agent's service, as the agent keeps it: the person's own (an account with no `login`) or an added one's. Empty where it keeps nothing of it: no login there. */
  whoIs(account: AgentAccount, env: NodeJS.ProcessEnv): Promise<LoginWho>
  /** Sign the person's own login out, with the agent's own logout: their terminal is signed out with it. */
  signOut(env: NodeJS.ProcessEnv): Promise<void>
  /** Sign a new account in, the person told where as `said` lets: its login, or why not. One of `accounts` is not kept a second time: which one is answered (`listed`), where the agent can tell who an account is. The person's own is one only while its login is there ({@link ownLoginThere}). */
  signIn(accounts: readonly AgentAccount[], said: SignInSaid, env: NodeJS.ProcessEnv): Promise<SignedIn>
  /** Whether `code` is the kind of code its sign-in page gives to bring back ({@link SignInSaid.onLink}). */
  isSignInCode(code: string): boolean
  /** Take what the agent keeps of an added account beside the list (a home folder of its own) off this computer, with the account. */
  forget(account: AgentAccount, env: NodeJS.ProcessEnv): Promise<void>
  /**
   * How full the account is now, where the agent can read it now; none where it cannot: what its
   * last turn said stands. `since`, epoch milliseconds: a reading the agent kept from before then
   * does not answer, it is read again (whether a limit hit then is still there).
   */
  usage(account: AgentAccount, env: NodeJS.ProcessEnv, since?: number): Promise<UsageWindow[] | undefined>
  /**
   * Whether an added account still has its login on this computer, for an agent whose added logins
   * can end (signed out at the service): none signed out is said, and sessions skip it, until it is
   * signed in to again under its name. Unsaid: an added login never ends here.
   */
  addedLoginThere?(account: AgentAccount, env: NodeJS.ProcessEnv): boolean
  /**
   * Why the account can run nothing although it is signed in, in words for the person: its plan
   * ended or a payment is past due, as far as the agent keeps that. Asked only once {@link usage}
   * had no reading: one with a reading has a plan. Unsaid: only a turn's refusal says so.
   */
  planEnded?(account: AgentAccount, env: NodeJS.ProcessEnv): string | undefined
  /** For an agent whose account holds a login at each of several providers: an account is a person there, and its models are those of its logins. Unsaid: an account is one login, and {@link signIn} makes it. */
  readonly providers?: AccountProviders
}
