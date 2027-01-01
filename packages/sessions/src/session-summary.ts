import type { Question } from '@openagt/agent-driver'
import type { GitBranchesFacts } from './folder/branches-options.js'
import type { CopyPullRequest, PullRequest } from './pull-request.js'
import type { GitHostFacts } from './on-git-host.js'
import type { SessionOptions } from './session-options.js'

/**
 * What each package found out about a session, by its module's name: one hands the next what it found
 * (github reads the branch git-branches read back), and the session's record keeps it,
 * so a resume starts from it. Each package says what its own facts are.
 */
export interface SessionFacts {
  'git-branches'?: GitBranchesFacts
  github?: GitHostFacts
}

/** Where a session stands: working, or how it ended. */
export type SessionStatus = 'working' | 'done' | 'stopped' | 'paused' | 'waiting' | 'failed'

/** A question a session stopped on, as its record holds it: the agent's question, with the id an answer names it by. */
export interface SessionQuestion extends Question {
  /** Its id in the session: the time it was asked, so a session's second question is not its first. */
  id: string
}

/** A session, as a list and a page show it: what it was asked, how it stands, and what its record keeps. */
export interface SessionSummary {
  id: string
  /** The project it is in, by its id; none for a session with no project. */
  project?: string
  status: SessionStatus
  startedAt: string
  /** When its agent was last prompted, whoever or whatever sent it (a person, the scheduler, a module), a message it got while it worked too; its start, where none is said. */
  promptedAt?: string
  endedAt?: string
  /** Its short name, once something named it. */
  title?: string
  /** Set while that name is being asked for: a list holds the session's place for it then. */
  naming?: true
  prompt: string
  /** Whose session it is, by the email its record is kept under. */
  person?: string
  /** The scheduler's command that started it on its own, nobody asking (`update-tickets`): the session is the scheduler's, whoever's computer it is. */
  scheduled?: string
  /** The agent's account that started it, no person asking (an issue the account opened), by its username: a list puts a clock on its person's picture and names it. */
  startedBy?: string
  /** What it cost so far, in US dollars. */
  cost?: number
  /** How much of the model's context the conversation fills, as of its agent's newest model call, while a turn goes on too. */
  contextTokens?: number
  /** How much the model's context holds, as its coding agent said at the session's last turn. */
  contextWindow?: number
  /**
   * Working, since when its agent's turn is over and it waits, idle, on commands it runs in the
   * background: no question of the person's, nor work of the agent's. Absent while the agent
   * works, and on a session that ended.
   */
  backgroundSince?: string
  /** The most tokens of conversation its session holds before its agent compacts it; none for the model's full window. */
  contextCap?: number
  /** The coding agent, its model and effort, and its latest recorded account. */
  agent?: { id: string; model?: string; effort?: string; account?: string }
  /** Its options, one slice per module, as its record keeps them: what its box's controls say. */
  options?: SessionOptions
  /** The branch its work is on, as its record last said: the one its checkout was made on, then the one the agent left it on. None for a session on no branch. */
  branch?: string
  /** The branch it was told to start from, by its name, when not the project's main one: a person's own branch (`my/work`), or one of origin's (`origin/develop`). */
  base?: string
  /** The pull request its branch has, as its record keeps it. */
  pr?: PullRequest
  /** The pull requests it opened before that one, oldest first. */
  earlierPrs?: PullRequest[]
  /** The pull requests of its copies of other repositories, as its record keeps them. */
  copyPrs?: CopyPullRequest[]
  /** What each module found out about it beside that, as its record keeps it. */
  facts?: SessionFacts
  /** The computer it runs or ran on, by its name. */
  computer?: string
  /** The ticket it works on, by its id. */
  ticket?: string
  /** The folder its agent works or worked in: what the paths of its tool calls are relative to. */
  workspace?: string
  /** The folder its work is in while that is there, on this computer, an absolute path: its own checkout, or the project's own folder, the person's too, for a session that works there ({@link worksInFolder}). */
  checkout?: string
  /** Its coding agent's own session, once it reported one, with the command that picks it back up in a terminal (`CodingAgent.resumeCommand`). */
  codingAgentSession?: { id: string; resume?: string }
  /** It ended, and the process that ran it is still saving its record and cleaning up its checkout. */
  saving?: true
  /** Its record says it works, and the process that ran it is gone: nothing works on it, and the sweep ends it. */
  gone?: true
}

/** Which sessions a list asks for, when not all of them; given both, a session must be both. */
export interface SessionsWanted {
  /** These sessions only, by id. */
  ids?: string[]
  /** The sessions started at this time or later, ISO 8601. */
  since?: string
}
