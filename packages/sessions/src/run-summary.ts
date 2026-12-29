import type { Question } from '@openagt/agent-driver'
import type { GitBranchesFacts } from '@openagt/git-branches'
import type { CopyPullRequest, PullRequest } from './pull-request.js'
import type { GitHostFacts } from './on-git-host.js'
import type { ProjectsFacts } from '@openagt/projects'
import type { RunOptions } from './run-options.js'

/**
 * What each package found out about a run, by its module's name: one hands the next what it found
 * (github reads the branch git-branches read back), and the run's record keeps it,
 * so a resume starts from it. Each package says what its own facts are.
 */
export interface RunFacts {
  'git-branches'?: GitBranchesFacts
  github?: GitHostFacts
  projects?: ProjectsFacts
}

/** Where a run stands: working, or how it ended. */
export type RunStatus = 'working' | 'done' | 'stopped' | 'paused' | 'waiting' | 'failed'

/** A question a run stopped on, as its record holds it: the agent's question, with the id an answer names it by. */
export interface RunQuestion extends Question {
  /** Its id in the run: the time it was asked, so a run's second question is not its first. */
  id: string
}

/** A run, as a list and a page show it: what it was asked, how it stands, and what its record keeps. */
export interface RunSummary {
  id: string
  /** The project it is in, by its id; none for a session with no project. */
  project?: string
  status: RunStatus
  startedAt: string
  /** When its agent was last prompted, whoever or whatever sent it (a person, the scheduler, a module), a message it got while it worked too; its start, where none is said. */
  promptedAt?: string
  endedAt?: string
  /** Its short name, once something named it. */
  title?: string
  /** Set while that name is being asked for: a list holds the run's place for it then. */
  naming?: true
  prompt: string
  /** Whose run it is, by the email its record is kept under. */
  person?: string
  /** The scheduler's command that started it on its own, nobody asking (`update-tickets`): the run is the scheduler's, whoever's computer it is. */
  scheduled?: string
  /** The agent's account that started it, no person asking (an issue the account opened), by its username: a list puts a clock on its person's picture and names it. */
  startedBy?: string
  /** What it cost so far, in US dollars. */
  cost?: number
  /** How much of the model's context the conversation fills, as of its agent's newest model call, while a turn goes on too. */
  contextTokens?: number
  /** How much the model's context holds, as its coding agent said at the run's last turn. */
  contextWindow?: number
  /**
   * Working, since when its agent's turn is over and it waits, idle, on commands it runs in the
   * background: no question of the person's, nor work of the agent's. Absent while the agent
   * works, and on a run that ended.
   */
  backgroundSince?: string
  /** The most tokens of conversation its session holds before its agent compacts it; none for the model's full window. */
  contextCap?: number
  /** The coding agent, its model and effort, and its latest recorded account. */
  agent?: { id: string; model?: string; effort?: string; account?: string }
  /** Its options, one slice per module, as its record keeps them: what its box's controls say. */
  options?: RunOptions
  /** The branch its work is on, as its record last said: the one its checkout was made on, then the one the agent left it on. None for a run on no branch. */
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
  facts?: RunFacts
  /** The computer it runs or ran on, by its name. */
  computer?: string
  /** The ticket it works on, by its id. */
  ticket?: string
  /** The folder its agent works or worked in: what the paths of its tool calls are relative to. */
  workspace?: string
  /** The folder its work is in while that is there, on this computer, an absolute path: its own checkout, or the project's own folder, the person's too, for a run that works there ({@link worksInFolder}). */
  checkout?: string
  /** Its coding agent's own session, once it reported one, with the command that picks it back up in a terminal (`RunAgent.resumeCommand`). */
  session?: { id: string; resume?: string }
  /** It ended, and the process that ran it is still saving its record and cleaning up its checkout. */
  saving?: true
  /** Its record says it works, and the process that ran it is gone: nothing works on it, and the sweep ends it. */
  gone?: true
}

/** Which runs a list asks for, when not all of them; given both, a run must be both. */
export interface RunsWanted {
  /** These runs only, by id. */
  ids?: string[]
  /** The runs started at this time or later, ISO 8601. */
  since?: string
}
