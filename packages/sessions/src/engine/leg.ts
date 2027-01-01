import { hostname } from 'node:os'
import { isPidAlive, type Driver, type InboxLine, type PromptLine, type SessionLog } from '@openagt/agent-driver'
import type { By } from '../by.js'
import type { AnyDiaryLine, SessionCard } from '../record.js'
import type { AgentPick } from './given.js'
import type { RecordDeps } from '../record-store.js'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import type { Plugins } from '@openagt/plugins'
import type { SessionContext } from '../plugin.js'
import type { RunnerMark } from './records.js'
import type { AskedName } from './title.js'

/**
 * What a session's process is handed beside what the session is asked, the same for a fresh session and a
 * continued one: the coding agent, and every dependency a test may stand in for, the real one when
 * absent.
 */
export interface SessionDeps {
  driver: Driver
  /** The modules of the session's distribution, and their settings: the skills they give it, and what they do in it (`SessionPlugin`). */
  plugins: Plugins
  host?: string
  pid?: number
  /** Whether a pid is a live process here: what the session's lock asks of its holder. */
  isAlive?: (pid: number) => boolean
  now?: () => Date
  /** The git the session's project is read with, and its checkout made. */
  git?: GitRunner
  logs?: RecordDeps
  log?: (line: string) => void
}

/** What a session's process works with: {@link SessionDeps} as given, else the real ones. */
export interface SessionProcess {
  host: string
  pid: number
  isAlive: (pid: number) => boolean
  git: GitRunner
  /** What {@link SessionDeps} stands in for, handed to the packages that do a part of the session: each works with its own when absent. */
  standIns: Pick<SessionDeps, 'git'>
  clock: () => string
  logs: RecordDeps
  log: (line: string) => void
}

export function sessionProcess(deps: SessionDeps): SessionProcess {
  const now = deps.now ?? (() => new Date())
  return {
    host: deps.host ?? hostname(),
    pid: deps.pid ?? process.pid,
    isAlive: deps.isAlive ?? isPidAlive,
    git: deps.git ?? nodeGitRunner(),
    standIns: deps,
    clock: () => now().toISOString(),
    logs: deps.logs ?? {},
    log: deps.log ?? (() => {}),
  }
}

/** The session a leg goes on from: its record as it was, and the conversation the record names. */
export interface EarlierLeg {
  diary: AnyDiaryLine[]
  codingAgentSessionId?: string
}

/**
 * One process's part of a session, a leg: a fresh session's whole life, or a continued session from its resume
 * to its next end. What its steps share beside the session's context (`steps.ts`): what the session was
 * asked, what this process works with, and the session's record as it goes. What the other packages
 * find out is in the context's facts.
 */
export interface Leg {
  readonly repo: string
  readonly id: string
  readonly here: SessionProcess
  readonly driver: Driver
  /** The model the session's turns run on, and how hard it thinks: the session's, until a message picks others (`session.ts`); each the coding agent's own default when absent. */
  model?: string | undefined
  effort?: string | undefined
  /** The model and the effort its first prompt picks (`run --resume --model`, a message that waited for it): taken as a message's pick is. */
  readonly pick?: AgentPick
  /** The coding agent's account its first prompt picks (a message that waited for it), by its name: taken as a message's is. */
  readonly account?: string
  /** What the agent is sent first: the session's prompt, or what continues it. */
  readonly prompt: string
  /** What waited for the session after that prompt, sent after it in order (`run --resume --inbox`). */
  readonly queued?: readonly PromptLine[]
  /** A text handed to the agent with that prompt alone (`run --attach`). */
  readonly attached?: string
  /** The one task a fresh session's bare command is started for (`run --task`): it is named after it. */
  readonly task?: string
  /** What a fresh session's bare command works on (`run --item`): it is named after the command and them. */
  readonly items?: readonly string[]
  /** Who that prompt is from: the person the session was started for, or who said what continues it. */
  readonly by?: By
  /** The images that prompt goes with, by their names in the image store (`run --image`). */
  readonly images?: string[]
  /** The files that prompt goes with, by their names in the file store (`run --file`). */
  readonly files?: string[]
  /** The record this leg goes on from, for a continued session; none for a fresh one. */
  readonly earlier?: EarlierLeg
  /** Another tool marked the fresh session before it was spawned: the record keeps that tool's fields. */
  readonly marked?: true
  /** The session's own marker being written, when it writes one, from once the session works as its accounts: the record waits on it, so it lands after. */
  marking?: Promise<void>
  /** Puts this process's environment back as it was before the session's (`SessionContext.env`) went into it, once the leg ends. */
  leaveEnvironment?: () => void
  /** The session's name, asked for as the session began; stopped when the session is. */
  readonly named?: AskedName
  /** Aborted by the second signal: the agent's process tree is ended at once. */
  readonly killed: AbortSignal
  /** Paused for a restart: what reached the session that its agent never read, kept to wait for it (`restart.ts`). */
  unread?: InboxLine[]
  /** Paused for a restart: what its agent was still running then, cut off (`DriverTurn.cutOff`), for the line that resumes it to say. */
  cutOff?: string[]
  /** The session's mark: its lasting fields, this process's host and pid, and the commit its own work begins at once its checkout says. */
  mark: RunnerMark
  /**
   * The session's card: the marker's for a fresh session, the record's for a continued one, until the
   * agent's turns open the session's live record from it.
   */
  card: SessionCard
  /** The live record the agent's session keeps; none until its agent has started. */
  live?: SessionLog
  /** The record as this leg wrote it. */
  recorded?: { card: SessionCard; diary: AnyDiaryLine[] }
}
