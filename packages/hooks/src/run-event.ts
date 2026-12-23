import type { DriverEvent } from './agent.js'
import type { By } from './by.js'

// A run's timeline, as its host streams it (`RunHost.events`): the events a page replays and
// follows, whatever wrote the run's diary.

/** One selectable option in an interactive {@link ChoiceRequest} (#304). */
export interface ChoiceOption {
  /** Stable id posted back when this option is picked. */
  id: string
  /** The option shown to the user. */
  label: string
  /** Optional one-line detail under the label (e.g. why an alternative lost). */
  detail?: string
  /** In a multi-select ({@link ChoiceRequest.multi}), whether this option starts checked. Ignored for single-select. */
  default?: boolean
}

/**
 * An interactive choice the agent pauses on until a pick arrives (#304). Emitted as
 * a `choice` {@link RunEvent}; the dashboard renders it in a panel and posts
 * the pick back. The recommended option is what an agent nobody is watching takes.
 */
export interface ChoiceRequest {
  /** Unique id for this pending choice; the pick is posted back against it. */
  id: string
  /** The question shown above the options (e.g. "Approve this plan?"). */
  title: string
  /** A word or two naming the question ("Background"), when the agent gave one: what the chat calls it once it was passed by. */
  header?: string
  /** The options to choose between (at least one). */
  options: readonly ChoiceOption[]
  /**
   * The option id pre-selected as the default (taken when nobody is watching). Required
   * for a single-select; omitted for a {@link multi} select, where each option's own
   * {@link ChoiceOption.default} drives the pre-checked set instead.
   */
  recommended?: string
  /**
   * Render as a multi-select checklist (#332): each option is a checkbox pre-checked
   * per its {@link ChoiceOption.default}, and the pick resolves to the selected
   * *subset* of ids rather than one. Absent = the single-select gate (#304).
   */
  multi?: boolean
  /** The markdown file under approval (e.g. `PLAN_<slug>.agent.md`); the doc sidebar renders it. */
  file?: string
  /** The questions the agent asked with this one, after it ({@link Question.next}): the card asks them one after the other. */
  next?: readonly Omit<ChoiceRequest, 'id' | 'next'>[]
}

/** Who resolved a {@link ChoiceRequest}: a human, or a headless auto-accept. */
export type ChoiceBy = 'user' | 'auto'

/**
 * The single type a run's timeline is read as. OpenAgent emits none of these itself (#1774):
 * a run's tool writes the run's diary, and every line of it is read as one of these so the
 * dashboard and the terminal render one timeline whatever wrote it.
 *
 * What a diary yields today is the agent's own progress (`driver`), the session id it reports
 * (`session-update`), the question a turn ended on (`choice`), what it cost (`usage`) and how it
 * ended (`end`). **The rest of this union is a reading vocabulary for runs recorded before the
 * daemon stopped running agents** — OpenAgent's own narration back then. They are kept
 * because that history is still recorded and still has to render.
 *
 * Every event read from a diary line that says when it was written carries that time as `at`
 * (ISO 8601), so the timeline shows the same times live, after a reload, and once the run has
 * ended. Lines written before the diary kept times have none, and show none.
 */
export type RunEvent = { at?: string } & (
  /**
   * Emitted once at start: which agent is wrapped, the workspace, and a link. `model` is the
   * model id the driver was started with (#1438), recorded per leg — a continuation (#762) emits
   * its own `session` event and may run a different model, so readers fold the latest rather
   * than pinning the first. Absent when the agent left the agent on its own default.
   */
  | { kind: 'session'; driver: string; workspace: string; fake: boolean; sessionLink?: string; model?: string }
  /**
   * Emitted once the wrapped agent reports its real session id (not known at
   * start). Carries the live id and, when a link template was supplied, the
   * resolved URL to jump into that session (#165). Re-emitted if the id changes
   * (each Claude Code prompt is a fresh session), keeping the link current.
   */
  | { kind: 'session-update'; sessionId: string; sessionLink?: string }
  /** What this session was asked for, emitted once as it opens (#211). */
  | { kind: 'intent'; text: string }
  /**
   * The short name the session was given, emitted once, soon after it opens: a small model's two
   * to five words for what the person asked, which is what every list of sessions shows instead of
   * the prompt's first line.
   */
  | { kind: 'title'; text: string }
  /** The wrapped agent's own progress, forwarded verbatim (never gated on). */
  | { kind: 'driver'; event: DriverEvent }
  /**
   * A live screen something the agent ran is showing: where it answers, on the loopback of the
   * computer the run is on, live while it is the newest open screen at that address. `label`
   * names what it showed then. The same address with `ended` says the screen has gone, and with
   * `until` that it outlives the run, up to that time: a screen is a browser the person looks at
   * and clicks in, which the run ending does not take from them. Both of those are rows a reader
   * shows nothing for. A diary line a command appends itself (agent-driver's `DIARY_ENV`);
   * OpenAgent passes a watcher's calls on to the address (dashboard/screen.ts) and knows nothing
   * of what the screen is.
   */
  | { kind: 'screen'; url: string; label: string; ended?: true; until?: string }
  /** An OpenAgent-level log line. */
  | { kind: 'log'; message: string }
  /**
   * Something done to the session from outside its agent, by `by` when that is known: its
   * words say what, as a reader shows them before "by" and who ({@link STOPPED_ACT}, "Pushed",
   * "Merged into main"). Written into the session's diary by whoever did it, never by its agent:
   * what a person's message or answer did is said by its own `start` or `steered`.
   */
  | { kind: 'act'; act: string; by?: By }
  /**
   * Something went wrong that only the user can fix (#1500), reported by the agent itself
   * through an `error` block rather than left in prose the reader has to notice. The headline
   * is the first line, the detail is the rest.
   *
   * An event, not a status: it says what happened at this point in the run and stays in the log
   * as history — nothing clears it, because nothing can un-happen it. What the modules find needs
   * setting up in a project between runs is the other half (project-state.ts): those are
   * conditions that are true *now*, and clear themselves when the condition is gone.
   */
  | { kind: 'error'; headline: string; detail?: string }
  /**
   * The pull request this session's work is on (E6), the moment one is opened for it.
   *
   * An event for the same reason `branch` is: only an event reaches the agent's meta,
   * and the meta is what every later surface reads. Before this, each of them re-resolved the PR
   * live from the branch — trying the recorded branch, then the session-name branch, then the
   * run-id branch, and filtering the results by whether the PR predated the session — which is a
   * three-way guess plus a timestamp heuristic standing in for one integer nobody had written down.
   */
  | { kind: 'pull-request'; number: number; url: string }
  /**
   * The branch the agent's work is on (#1277), observed off the checkout rather than guessed:
   * emitted at start with the branch the agent actually begins on, and again whenever a later
   * read finds it changed — the agent renames its branch itself, through `branches name`
   * (#1725). Folded to `AgentMeta.branch`, which every surface resolves first — before this event the
   * branch was stamped only at teardown (#799), so any read before that guessed between three
   * naming schemes.
   */
  | { kind: 'branch'; branch: string }
  /**
   * The work has settled and the agent is parked on the user (#785): it stays open as a
   * conversation (#714), so its process is still alive and it still takes messages, but
   * the agent is not doing anything until you say something.
   *
   * Emitted each time the agent parks, and undone by the next `driver` `start` — so "is it
   * working or waiting for me" is answerable from the event log rather than inferred from
   * a status that only changes when the agent ends.
   */
  | { kind: 'settled' }
  /**
   * The price of one turn in USD (#322): the run's record keeps a cost line per turn the
   * coding agent priced, and no token counts, so a turn without a price has no usage event
   * (#540). The dashboard adds them up into its spend readout. Nothing gates on it: an
   * agent already running is never cut short over spending, and the account's quota
   * decides what may *start* instead.
   */
  | { kind: 'usage'; costUsd: number }
  /**
   * The agent paused on an interactive choice (#304) and is awaiting a pick. The
   * dashboard renders the options with the recommended default pre-selected and
   * posts the pick back; a headless agent auto-accepts the recommended option.
   */
  | ({ kind: 'choice' } & ChoiceRequest)
  /** A pending {@link ChoiceRequest} was resolved — the agent continues on `picked` (one id, or the selected subset). */
  | { kind: 'choice-resolved'; id: string; picked: string | readonly string[]; by: ChoiceBy }
  /**
   * The agent finished. `ok` is false when it threw. `stopped` marks the common,
   * non-error case where the user interrupted it (the dashboard Stop button /
   * Ctrl+C), so a surface can show "stopped" rather than "failed"; `paused`, that OpenAgent paused
   * it to start again, and resumes it once it is back; `by`, who ended it, when its log says (OpenAgent, for an update).
   */
  | { kind: 'end'; ok: boolean; stopped?: boolean; waiting?: boolean; paused?: boolean; detail?: string; by?: By }
)

/** The words of the `act` a Stop writes: the run's `end`, stopped, follows once its agent heard it. */
export const STOPPED_ACT = 'Stopped'

/**
 * The end-of-replay marker (#1383): a host's stream of a run sends it once, after the events the
 * run already had, so a page that reconnects can tell "the replay is still coming" from "the run
 * is this short" and swap its feed at once instead of blanking it. What comes after it is live.
 */
export interface RunReplayed {
  kind: 'stream-sync'
}

/**
 * The message the agent is writing, as far as it has got; empty once there is none. With
 * `thought`, what the agent is thinking, as far as it has got. Never in the run's diary: a page
 * shows it until the whole message's, or the whole thought's, event arrives.
 */
export interface RunPartial {
  kind: 'partial'
  text: string
  thought?: true
}

/** What a host's stream of a run carries: its events, the end-of-replay marker, and the message being written. */
export type RunFeedEvent = RunEvent | RunReplayed | RunPartial

/**
 * What a run paused for an OpenAgent restart (#2452) is resumed with, before anything the person
 * said to it that its agent had not read: OpenAgent's words to the agent, never the person's. It
 * says the restart was an update only when one caused it: a machine started again, or the
 * service's stop, is a restart alone. A reader of the run's prompts (the chat) knows it by these
 * words and shows it as OpenAgent's note ({@link restartOf}).
 */
function restartedLine(updated: boolean): string {
  return `OpenAgent restarted${updated ? ' (it was updated)' : ''} and interrupted your last turn: go on where you were. Commands you ran in the background were ended with it; start again any you were waiting on.`
}

const CUT_OFF_OPENING = 'These were still running when it did, and were cut off before they finished:'

/**
 * The restart's line, and after it what the agent was still running when the restart ended its
 * turn ({@link DriverTurn.cutOff}), one per line: the agent learns which work never finished, a
 * test run's result it was waiting on too. `updated`: an update caused the restart.
 */
export function restartedPrompt(cutOff: readonly string[], updated = false): string {
  const line = restartedLine(updated)
  return cutOff.length === 0 ? line : `${line}\n\n${CUT_OFF_OPENING}\n${cutOff.map(what => `- ${what}`).join('\n')}`
}

/** The restart a {@link restartedPrompt} says: whether an update caused it, and what it cut off, nothing when nothing was; undefined when `prompt` is none. */
export function restartOf(prompt: string): { updated: boolean; cutOff: string[] } | undefined {
  for (const updated of [true, false]) {
    const line = restartedLine(updated)
    if (prompt === line) return { updated, cutOff: [] }
    const opening = `${line}\n\n${CUT_OFF_OPENING}\n`
    if (prompt.startsWith(opening)) return { updated, cutOff: prompt.slice(opening.length).split('\n').map(what => what.replace(/^- /, '')) }
  }
  return undefined
}

// A turn its coding agent's usage limit stopped goes on with OpenAgent's words to the agent, never
// the person's: on another account at once (`rotation.ts`), or on the same one once it has room
// again (`limit-stop.ts`). A reader of the run's prompts (the chat) knows them by these words and
// shows them as OpenAgent's note, as it does a {@link restartedPrompt}.

/** What the next account is told after a usage limit switched the session to it, or the agent refused the account it was on: the prompt is in the conversation already. */
export function switchedAccountPrompt(agent: string, refused = false): string {
  return `${refused ? `${agent} refused the account you ran on` : 'A usage limit stopped you'}. The work goes on now on another ${agent} account: continue where you stopped.`
}

/** What a run its usage limit stopped is told when it goes on once there is room again: the conversation is there, the turn is not finished. */
export const ROOM_AGAIN_PROMPT = 'A usage limit stopped your last turn before it was done. There is room again now: continue from where you stopped.'

/** A session's switch to another account after a usage limit stopped the one it was on, or its agent refused it: the accounts by name, and the agent's service as a person reads it ("Claude"). */
export interface AccountSwitch {
  from: string
  to: string
  agent: string
  /** When `from` is free again, in a few words ("2 h 18 min"); for a refused one, when it is tried again. */
  freesIn?: string
  /** The agent refused `from` (its plan, its payment, its sign-in): no limit. */
  refused?: true
}

/** The notice a session's record keeps of a {@link AccountSwitch}, the line the terminal prints. */
export function switchedNotice(change: AccountSwitch): string {
  if (change.refused) return `↻ Switched to ${change.to}'s ${change.agent}: ${change.agent} refused ${change.from}'s${change.freesIn !== undefined ? `, tried again in ${change.freesIn}` : ''}.`
  return `↻ Switched to ${change.to}'s ${change.agent}: ${change.from}'s hit its limit${change.freesIn !== undefined ? `, free again in ${change.freesIn}` : ''}.`
}

/** The switch a {@link switchedNotice} says; undefined when `message` is none. */
export function switchedOf(message: string): AccountSwitch | undefined {
  const limit = /^↻ Switched to (.+)'s (\S+): (.+)'s hit its limit(?:, free again in ([^.]+))?\.$/.exec(message)
  const refused = limit ? undefined : /^↻ Switched to (.+)'s (\S+): \S+ refused (.+)'s(?:, tried again in ([^.]+))?\.$/.exec(message)
  const said = limit ?? refused
  if (!said) return undefined
  const change: AccountSwitch = { to: said[1]!, agent: said[2]!, from: said[3]!, ...(said[4] !== undefined ? { freesIn: said[4] } : {}), ...(refused ? { refused: true as const } : {}) }
  return switchedNotice(change) === message ? change : undefined
}

/** A usage limit's window in a sentence, as in "its weekly limit": `five_hour` is "five-hour", `seven_day` "weekly". */
export function limitWindowWords(window: string): string {
  return LIMIT_WINDOWS[window] ?? window.replace(/_/g, '-')
}

const LIMIT_WINDOWS: Record<string, string> = { five_hour: 'five-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet', weekly: 'weekly' }

/** Which of OpenAgent's prompts after a usage limit or a refused account `prompt` is, with the agent a switch went on with; undefined when it is none. */
export function limitGoOn(prompt: string): { switched: { agent: string; refused?: true } } | { roomAgain: true } | undefined {
  if (prompt === ROOM_AGAIN_PROMPT) return { roomAgain: true }
  const agent = /^.+\. The work goes on now on another (.+) account: continue where you stopped\.$/.exec(prompt)?.[1]
  if (agent === undefined) return undefined
  if (prompt === switchedAccountPrompt(agent)) return { switched: { agent } }
  return prompt === switchedAccountPrompt(agent, true) ? { switched: { agent, refused: true } } : undefined
}

// The answer to a question a run stopped on goes back to its agent as one sentence, and a skip as
// another, the same for every module that answers and every host that resumes: a reader of the
// run's prompts (the chat) reads the question and its answer back off them ({@link answeredQuestion}).

/**
 * The prompt that resumes the agent after the person answered its question. One wording for every
 * caller: the agent knows what it is working on from its session, so nothing else is said, and no
 * "do not ask again" tail, since a capable agent does not re-ask a settled question.
 */
export function continuationPrompt(question: string, answer: string): string {
  return `You paused to ask: "${question}". The user chose: ${answer}. Continue with that decision.`
}

/** What a skip tells the agent: its question, and that it goes on without an answer. */
export function skipPrompt(question: string): string {
  return `You paused to ask: "${question}". The user skipped it. Continue without an answer.`
}

/** A question the person answered, and what they said to it: no answer, they skipped it. */
export interface QuestionAnswered {
  question: string
  answer?: string
}

/**
 * What resumes the agent once the person answered every question it asked at once (Claude Code's
 * AskUserQuestion asks up to four): one line per question, in the order asked. A single answer is
 * said as {@link continuationPrompt} or {@link skipPrompt} say it.
 */
export function answersPrompt(answers: readonly QuestionAnswered[]): string {
  if (answers.length === 1) {
    const [{ question, answer }] = answers as [QuestionAnswered]
    return answer === undefined ? skipPrompt(question) : continuationPrompt(question, answer)
  }
  const lines = answers.map(({ question, answer }) => `"${question}": ${answer === undefined ? 'the user skipped it' : `the user chose: ${answer}`}.`)
  return [`You paused to ask ${answers.length} questions.`, ...lines, 'Continue with those answers.'].join('\n')
}

/**
 * The question and the answer a prompt that answers one carries (no answer: it was skipped), or
 * undefined for any other prompt. A prompt that answers several at once carries the first, and
 * the others in `next`.
 */
export function answeredQuestion(prompt: string): (QuestionAnswered & { next?: QuestionAnswered[] }) | undefined {
  const chose = /^You paused to ask: "([\s\S]*)"\. The user chose: ([\s\S]*)\. Continue with that decision\.$/.exec(prompt)
  if (chose) return { question: chose[1]!, answer: chose[2]! }
  const skipped = /^You paused to ask: "([\s\S]*)"\. The user skipped it\. Continue without an answer\.$/.exec(prompt)
  if (skipped) return { question: skipped[1]! }
  const lines = prompt.split('\n')
  const count = /^You paused to ask (\d+) questions\.$/.exec(lines[0] ?? '')
  if (!count || lines.length !== Number(count[1]) + 2 || lines.at(-1) !== 'Continue with those answers.') return undefined
  const answers: QuestionAnswered[] = []
  for (const line of lines.slice(1, -1)) {
    const one = /^"([\s\S]*)": the user (?:chose: ([\s\S]*)|skipped it)\.$/.exec(line)
    if (!one) return undefined
    answers.push({ question: one[1]!, ...(one[2] !== undefined ? { answer: one[2] } : {}) })
  }
  const [first, ...next] = answers as [QuestionAnswered, ...QuestionAnswered[]]
  return { ...first, next }
}
