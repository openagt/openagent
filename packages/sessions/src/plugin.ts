// `@openagt/sessions/plugin`: what a plugin takes part in a session with (#3194). Types only, so a
// plugin's module loads nothing of sessions.
import type { AccountRotation, AgentAccount, AgentLogins, Question, RunAgent, ToldPart } from '@openagt/agent-driver'
import type { TeamCaller } from '@openagt/team'
import type { GitBranchesFacts, SessionProject, SessionRepo } from './folder/branches-options.js'
import type { By } from './by.js'
import type { LocalSessions } from './engine/host.js'
import type { Plugins, ProjectRef, Settings } from '@openagt/plugins'
import type { Publish } from './on-git-host.js'
import type { OwnedRequest } from './pull-request.js'
import type { RunFacts } from './run-summary.js'
import type { RunOptions } from './run-options.js'

/**
 * What a plugin gives sessions, and what it does in every one it is on for (#3220): `defineModule<SessionPlugin>({ ..., sessions: { beforeAgent } })`.
 * The plugins' functions of one name run in the distribution's order. One that throws before the agent
 * starts fails the session.
 */
export interface SessionPlugin {
  sessions: {
    /**
     * Coding agents a session can be on, beside Claude Code and Codex, which sessions brings itself. A session
     * that names none is on the distribution's first; a second agent of an id is left out.
     */
    agents?: readonly RunAgent[]
    /**
     * The accounts beside each coding agent's own login, and which of them takes each turn: account-rotation's
     * (#2930). The first module that gives them counts. Without one, every session is on its coding agent's own
     * login, and a teammate's, on a machine shared by a team, is refused: that login is the owners'.
     */
    accounts?: SessionAccounts
    /** How this computer's sessions are opened (`sessionsOf`), said by sessions' own module where a demo scripts their processes: the first module that says it counts. */
    open?(plugins: Plugins): LocalSessions
    /**
     * What gives a session a checkout of its own and copies of repos: git-branches does, and the first module that
     * says it counts. Without one, a session works in the project's own folder.
     */
    folder?: SessionFolder
    /** The pull requests a git host's module reads: the lists of sessions mark each session's by them. Kept in memory: a list asks each time it is read. */
    requests?: {
      /** Every one read since the app started. */
      read(): OwnedRequest[]
      /** Call `listener` each time one is read for the first time, stands otherwise than before, or is found to be a session's, until the answer is called. */
      onMoved(listener: () => void): () => void
    }
    /** Why no session starts on these options, in words for the person; none where one can. Asked of every module before anything of the session is made or spent. */
    refuse?(options: RunOptions): string | undefined
    /** The session begins, and nothing of it is made yet: a git host's module has it work as its account there. */
    start?(ctx: RunContext): void | Promise<void>
    /**
     * The folder the session works in is made next, and it works as its account by now: what is copied into that
     * folder ({@link RunContext.repos}), and what may be later ({@link RunContext.projects}), is said here.
     */
    beforeFolder?(ctx: RunContext): void | Promise<void>
    /** The folder the session works in is made, or was kept from before: what the agent finds in it beside its files is put there now, such as its skills. */
    afterFolder?(ctx: RunContext): void | Promise<void>
    /** The agent starts next. The folder it works in is ready. */
    beforeAgent?(ctx: RunContext): void | Promise<void>
    /** The agent is done, however it ended, and the session's checkout is still there: what it finds out about the session (`facts`) goes on its record. */
    afterAgent?(ctx: RunContext): void | Promise<void>
    /** The session is over, however it ended. Its record is saved, and its checkout reclaimed. */
    end?(ctx: RunContext): void | Promise<void>
    /**
     * `project` was removed with what OpenAgent left in its folder, and its sessions' folders are gone: what
     * the module left in the project for them (`afterFolder`) goes too. Every module is asked, on there or not.
     */
    projectCleaned?(project: ProjectRef, plugins: Plugins): void | Promise<void>
  }
}

/** The accounts a plugin gives sessions beside each coding agent's own login ({@link SessionPlugin}'s `accounts`). */
export interface SessionAccounts {
  /**
   * The accounts of the coding agent's list `list` (`AgentLogins.list`) that sessions for `caller` may take, in the
   * order they try them, the own login among them where they may take it. Read from the list's file in `env`'s home.
   */
  of(list: string, caller: TeamCaller | undefined, env: NodeJS.ProcessEnv): AgentAccount[]
  /** What picks each turn's account among them, the next free one taking over at a usage limit: handed to a session's driver. */
  rotation(logins: AgentLogins, option: AccountsOption): AccountRotation
}

/** Which accounts a session takes, as sessions asks a rotation for them ({@link SessionAccounts.rotation}). */
export interface AccountsOption {
  /** The list's file. Default the list's own in the session's environment. */
  path?: string
  /** The account to start on, by name: the session's, its profile's or a scheduler's pick. Else the first free one. */
  prefer?: string
  /** The accounts this session may use, by name, in the file's order: its profile's few. All of them when unsaid, or when none of these is there any more. */
  only?: readonly string[]
  /** On a machine shared by a team, who the session is for: only their accounts and the shared ones are taken. */
  caller?: TeamCaller
  /** The clock, for tests. */
  now?: () => number
  /** Whether the agent has a login of the person's own here. Default what it keeps in the session's environment (`AgentLogins.ownLoginThere`). */
  ownLoginThere?: (env: NodeJS.ProcessEnv) => boolean
}

/** A session already going that has copies of repos, or may be given some. */
export interface SessionCopies {
  id: string
  /** The repos it has. */
  repos: readonly SessionRepo[]
}

/** A session of a project that is over, whose checkout may go ({@link SessionFolder.release}). */
export interface EndedSession {
  id: string
  project: Pick<ProjectRef, 'dir'>
  /** Its checkout; none for one that worked in the project's own folder. */
  checkout?: string
  /** The commit its own branch was made at; none where it is not known. */
  baseCommit?: string
  /** A checkout whose branch holds nothing of its own is kept too: its next message goes on there, with what it installed and built. */
  keepEmpty: boolean
  /** Whether the branch was merged at this last commit where git cannot tell: a pull request squashed at its git host. */
  merged?(branch: string, tip: string): Promise<boolean>
  /** Its copies of repos that hold no work go too: as it ends, not each time it is looked at after. */
  copies: boolean
}

/** What became of a session's checkout: gone, with the branches that went with it, or kept and why. */
export type ReleasedFolder = NonNullable<GitBranchesFacts['reclaimed']>

/** What gives a session a checkout of its own of its project, and copies of other repos ({@link SessionPlugin}'s `folder`). */
export interface SessionFolder {
  /**
   * Make where the session works, and the copies of its repos: its checkout goes in its own folder (`worktreePath`), the copies
   * in its session's folder (`sessionFolder`). What it finds out is on the context: `workspace`, as soon as
   * the checkout is made; the facts. For a session that works in the project's own folder, or has no project, it makes
   * the copies alone, and sessions says where it works.
   */
  make(ctx: RunContext): Promise<void>
  /** The repos in `folders`, each named beside the ones `session` has, none copied yet: the new ones alone. Throws for a folder that is no repository, saying which. */
  nameRepos(folders: readonly string[], session?: SessionCopies): Promise<SessionRepo[]>
  /** A message gives a session that goes on the repos in `folders`: each copied now. All it has by then, and what its agent is told of the new ones. */
  addRepos(session: SessionCopies, folders: readonly string[]): Promise<{ repos: SessionRepo[]; tell?: string }>
  /** The repos the session's agent copied itself since, which `session` does not name yet. */
  foundRepos(session: SessionCopies): Promise<SessionRepo[]>
  /** The session is over: its checkout goes once everything in it is safe. Never throws: what could not go is kept, with why. */
  release(session: EndedSession): Promise<ReleasedFolder>
  /** The session `id` of `project` is deleted: its checkout goes, whatever it holds. Its branch and commits stay. Throws for a folder that is no checkout, left alone. */
  remove(project: Pick<ProjectRef, 'dir'>, id: string): Promise<void>
}

/**
 * What a run's steps share, from the first to the last: what one step sets, the next reads (the
 * skills step links into the worktree the workspace step made).
 */
export interface RunContext {
  readonly id: string
  /** The project the run is in; none for a session with no project. */
  readonly project?: ProjectRef
  /** What the person asked: the run's first prompt, also on a resume, which brings its own (`resume`). */
  readonly prompt: string
  /** What the run was started for, as whoever started it named it (`run --for`): a thread on the git host, by its address. */
  readonly for?: string
  readonly options: RunOptions
  /** The coding agent it is on: its id, and whether it has a tool of its own to ask the person with. */
  readonly agent: { readonly id: string; readonly ownQuestionTool?: boolean }
  /** What a resume brings; none on the run's first start. */
  readonly resume?: RunInput
  /** The folder the agent works in, once the run's checkout is made. */
  workspace?: string
  /** Folders of repos copied into the session's folder beside the ones its options pick, such as the ones its project adds: said before the folder is made (`beforeFolder`). */
  readonly repos: string[]
  /** The person's projects the session may bring in by itself, when its options name none: said before the folder is made (`beforeFolder`). */
  readonly projects: SessionProject[]
  /** What the steps before the agent starts tell it: handed over with the first prompt the run's process sends, after an empty line each. A step gives the text; sessions says the plugin it is of. */
  readonly context: ToldPart[]
  /**
   * Variables the run works with, such as those of the account it works as at its git
   * host. Its agent's environment gets them, and so does the run's own git (its checkout's
   * fetch, its record's push).
   */
  readonly env: Record<string, string>
  /** What each module found out about the run (github's pull request, git-branches' branch): kept on its record. */
  readonly facts: RunFacts
  /**
   * How the run asks the person, set before the agent starts by the module that asks (ask): a turn
   * that ends on a question then ends the run `waiting`, its question waiting for the answer that
   * resumes it. Without it, a turn that asks just ends the run: the person replies with a message.
   */
  asking?: RunAsking
  /** When the agent started, in this process, ISO: what it opened at a git host was opened since. None when it never did. */
  agentStarted?: string
  /** How the run ended: set by the agent's turns, read by the finishing steps. */
  outcome?: RunOutcome
  /** Aborted when the run is asked to stop. */
  readonly signal: AbortSignal
  readonly settings: Settings
  /** The modules, for a package to call the functions they give it. */
  readonly plugins: Plugins
}

/** How a run asks the person: what the module that asks set on its context (`RunContext.asking`). */
export interface RunAsking {
  /**
   * The question a turn's last message ends on, written the module's way (ask's `await-choices`
   * block); none for a message that asks nothing. A question the agent asked with a tool of its
   * own is the turn's already.
   */
  questionIn(text: string): Question | undefined
}

/**
 * How a run ended, as its finishing steps read it: one that waits, waits on the question its last
 * turn asked; one paused, for an OpenAgent restart (#2452), goes on by itself once OpenAgent is back,
 * in the checkout it keeps.
 */
export type RunOutcome = { status: 'done' | 'stopped' | 'paused' } | { status: 'waiting'; question: string } | { status: 'failed'; error: string }

/** What a run resumes with: a message, or the answer to the question it stopped on. */
export interface RunInput {
  text?: string
  answer?: string
  /** Who said it: a person, or OpenAgent itself ({@link InboxLine}'s `by`). */
  by?: By
  /** With a message: how far the run takes its work from it on, when the person changed it: a level, or `nothing`. */
  publish?: Publish | 'nothing'
  /** With a message: the images it goes with, by the names this computer keeps them under ({@link DriverPromptOptions.images}). */
  images?: string[]
  /** With a message: the files it goes with, by the names this computer keeps them under ({@link DriverPromptOptions.files}). */
  files?: string[]
  /** With a message: the repos it gives the session, by their folders, each copied into the session's folder before the run goes on. */
  repos?: string[]
}
