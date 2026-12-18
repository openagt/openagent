import type { IncomingMessage, ServerResponse } from 'node:http'
import type { UpdatedCommits } from './by.js'
import type { GitAccess } from './account.js'
import type { ProjectRef } from './project.js'
import type { GivenSkill } from './loader.js'
import type { PullRequestRead, RunOptions, RunQuestion, RunSummary, SkillArgs } from './run.js'
import type { Settings } from './settings.js'
import type { Store } from './store.js'

/** What a module's life in the app is given. */
export interface AppContext {
  /**
   * The registered projects the module is on in: every one for a core module, or for a plugin kept
   * on per person or per computer; the ones whose Enabled row is on for a plugin kept per project.
   * Ask again each time: a person may switch it meanwhile.
   */
  projects(): Promise<ProjectRef[]>
  readonly store: Store
  readonly settings: Settings
  /** Aborted when the app stops, or a plugin kept per person or per computer is switched off: a module's own timers end with it. */
  readonly signal: AbortSignal
  /** Where the app answers on this computer, for a module's own process to call it at; none before the app started. */
  readonly url?: string
  /** How git reaches `remote`, an https address, as one of the modules' accounts (`account.access`); none when no module has one for it. */
  gitAccess(remote: string): Promise<GitAccess | undefined>
  /** Tell the other modules the list of projects changed: what the module that keeps the list does. */
  readonly lifecycle: ProjectsLifecycle
  /** The skills the modules give a run, as the app's `skills` answers them: with `every`, every module's, the plugins that are off too. */
  skills(args: SkillArgs, opts?: { every?: boolean }): Promise<GivenSkill[]>
  /**
   * The runs of `project`, or with none the sessions with no project's, as every host the modules
   * give there lists them (`run.host`): a working run as it stands now. A host that cannot list
   * them throws, so "no runs" is never a guess.
   */
  runs(project?: ProjectRef): Promise<RunSummary[]>
}

/**
 * How the module that keeps the list of projects tells every module that it changed, through the
 * app: the others start their work in a project added, and clean up after one removed.
 */
export interface ProjectsLifecycle {
  /** `project` was added to the list: the modules on in it are told (`AppLifecycle.projectAdded`). */
  added(project: ProjectRef): Promise<void>
  /** Why `project` may not be taken off the list now, in words, as the first module that refuses it says (`AppLifecycle.refuseRemoval`: an agent at work in it); nothing when it may. */
  refusal(project: ProjectRef): Promise<string | undefined>
  /** `project` was taken off the list: every module is told, each cleaning up its own data (`AppLifecycle.projectRemoved`), and what they removed and kept is answered. */
  removed(project: ProjectRef, removal: ProjectRemoval): Promise<CleanupReport>
}

/** How a project is removed: off the list alone, or with what OpenAgent left in its folder (`files`), a person's box in the Remove dialog. */
export interface ProjectRemoval {
  files: boolean
}

/** What one module removed of what it left in a removed project's folder, and what it left there, each with why, by its path from the project's root. */
export interface ProjectCleanup {
  removed: string[]
  kept: { path: string; reason: string }[]
}

/** What every module removed and kept, and, in words, what could not be cleaned up: one line for each module that refused or failed. */
export interface CleanupReport extends ProjectCleanup {
  failed: string[]
}

/** A project, and whether it was added to the list just now. */
export interface GivenFolder {
  project: ProjectRef
  added: boolean
}

/** What the app says of itself as it starts its modules ({@link AppContext}). */
export interface AppStart {
  /** Aborted when the app stops. */
  signal: AbortSignal
  url: string
}

/** How the app stops: for good, or to start again (#2452). */
export interface AppStopping {
  restart: boolean
  /** It starts again because it was updated, from and to these commits, as far as it knows them: a restart said to the runs it pauses as an update. */
  updated?: UpdatedCommits
}

/** The app's life, for a module that does work of its own: its timers, its own process. */
export interface AppLifecycle {
  /**
   * The app started, or the plugin was switched on since (one kept per person or per computer):
   * start the module's own background work. A plugin kept per project starts
   * with the app wherever it is on, and its work asks where it is on now ({@link AppContext.projects}).
   */
  started?(app: AppContext): void | Promise<void>
  /**
   * The app is stopping, or the plugin was switched off: called for the modules that were started,
   * the last started first. With `restart`, the app stops to start again (an update, its service's
   * stop): what works pauses where it can go on, and goes on once the app is back (#2452).
   */
  stopping?(how?: AppStopping): void | Promise<void>
  /**
   * The plugin `name` was switched on, in `project`, else in every project or for everyone: called for the modules on
   * there after it, so one it works through takes it up at once (its scheduled rows switched on, its scheduler started).
   */
  pluginSwitchedOn?(name: string, project: ProjectRef | undefined, app: AppContext): void | Promise<void>
  /** A project was added: called for the modules that are on in it. */
  projectAdded?(project: ProjectRef, app: AppContext): void | Promise<void>
  /**
   * A project is to be taken off the list: why the module refuses it now, in words (a run of its
   * own at work there); nothing when it may go. Asked of every module, on in the project or not,
   * before any is told it was removed: the first that refuses keeps it on the list.
   */
  refuseRemoval?(project: ProjectRef, app: AppContext): string | undefined | Promise<string | undefined>
  /**
   * A project was removed: called for every module, each cleaning up its own data, and, with
   * `removal.files`, what it left in the project's folder, answering what it removed and kept
   * there. One that may not clean up now (a run of its own is alive there) throws why, in words.
   */
  projectRemoved?(project: ProjectRef, app: AppContext, removal: ProjectRemoval): void | ProjectCleanup | Promise<void | ProjectCleanup>
  /**
   * The folder `openagent` was typed in, handed over by the command: the project that holds it,
   * or the folder made one and added to the list (`added`); nothing when it is no project's to
   * be, a folder outside any repository. The first module that answers is the one.
   */
  folderGiven?(folder: string, app: AppContext): Promise<GivenFolder | undefined>
}

/**
 * An address the app answers on its computer for a caller that is no page of its own: a browser
 * extension, a module's own process. Every path at `path` and below it is the route's. Nothing
 * checks who calls before it: the page's own check (the same origin) cannot hold for a caller
 * from elsewhere, so the route checks its caller itself, as a token it gave out.
 */
export interface AppRoute {
  /** Where it answers: `/_` and a name (`/_bridge`), and every path below that. */
  path: string
  /** Answer a request at the path or below it. */
  handle(req: IncomingMessage, res: ServerResponse): void | Promise<void>
  /**
   * `'own'`: the route checks every caller itself (a token it gave out), so in Team mode a caller
   * that is not signed in reaches it too (a browser extension's). Absent, it answers in Team mode
   * only those signed in, as the dashboard's own calls do: a page's images, say.
   */
  callers?: 'own'
}

/** What a route's path may be: `/_`, then a name of lower-case words joined by dashes. */
export const ROUTE_PATH = /^\/_[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** What fixes an item: one of the module's own `ui.action`s, by its id, a page to open, or an entry of Settings to open, by its id (`/settings/<id>`). */
export type AttentionFix = { label: string; action: string } | { label: string; href: string } | { label: string; settings: string }

/** How a list marks an item at a glance: a question to answer, a pull request to merge, a branch never published, files never committed. */
export type AttentionMark = 'question' | 'pull-request' | 'branch' | 'changes'

/**
 * Something that needs the person: something to set up, or something waiting on them. A list
 * shows it as a row: what is needed, what it is about, then the rest; a row of an item about a
 * run opens the run, else what fixes it. A `note` needs nothing of them: it says how a project
 * stands where nothing is wrong with it ("Not activated"), and the shell draws the
 * project's notes under its name.
 */
export interface AttentionItem {
  kind: 'setup' | 'waiting' | 'note'
  /**
   * What it is about: this computer, the project asked about, or a run: one of its runs (`run`),
   * or, with no `run`, the run the options asked with would start, which it stops. The shell draws
   * the `setup` items about this computer in its onboarding card, those about the project on the
   * project's pages, and those about the run to start above the message box that would start it;
   * the `note`s about this computer that are an `update`, on the Settings gear.
   */
  scope: 'computer' | 'project' | 'run'
  /** The run it is about, for an item about one of the project's runs. */
  run?: string
  /**
   * Which of the module's items about the project this is: the same thing said again keeps its
   * id, so it is new only once (a notification of it is not said twice), and a list keys its row
   * on it. Its scope and run when unsaid.
   */
  id?: string
  /** What the person reads first, in a few words: "Needs answer", "Claude Code is logged out". */
  words: string
  /** What it is about, as every list names it: the run's name, a pull request's title. */
  title?: string
  /** What it adds after that: the question the run asks, "2 files", "#12". */
  detail?: string
  /** Since when it waits, ISO: a list shows the newest first. */
  since?: string
  /** A plain dot when unsaid. */
  mark?: AttentionMark
  fix?: AttentionFix
  /**
   * An item about the run to start that says, with its press, a line of that run's host's check
   * (`RunReadiness.problems`) in its own words: that line, which the box then leaves out.
   */
  problem?: string
  /**
   * A `note` about this computer that is an update of something on it (a coding agent's newer
   * version): the shell says it on the Settings gear, as OpenAgent's own, a dot while it is out and
   * a badge while it installs (`updating`). Its `fix` opens the Settings entry its press is in.
   */
  update?: { updating?: true }
}

/**
 * What a module is asked what needs the person with: the project shown, the run options picked
 * when there are some, and, with a project, its runs that wait on the person. Its runs themselves
 * are the app's to list (`AppContext.runs`).
 */
export interface AttentionArgs {
  project?: ProjectRef
  /** The options picked in a launcher whose run would start on this computer: a host beside it says what stops a run there in its own check. */
  options?: RunOptions
  /** The project's runs that ended waiting on the person, newest first, each with what it waits on. */
  waiting?: () => Promise<WaitingRun[]>
  /** Say how pull requests stand, as the module just read them at its git host: the lists of runs mark each run's requests by it. */
  pullRequestsRead?(prs: readonly PullRequestRead[]): void
}

/** A run that ended waiting on the person, as a module that says what needs them reads it. */
export interface WaitingRun {
  id: string
  /** What every list names it by: its short name, else what it was asked; none for a run that has neither yet. */
  name?: string
  /** When it ended, ISO. */
  endedAt?: string
  /** The questions it still waits on, in the order asked: the last is the one it asks now. */
  questions: RunQuestion[]
}

/**
 * What needs the person, as one module sees it, handed what its life in the app is (`app`): the
 * projects it is on in among them. Asked with no project, about this computer: a plugin kept per
 * project is asked where every project has it, and also where it is on in one of the projects,
 * and says what it says of them all.
 */
export type AppAttention = (args: AttentionArgs, app: AppContext) => AttentionItem[] | Promise<AttentionItem[]>

/** An item, with the module that said it: the one whose `ui.action` its fix names. */
export interface Attention extends AttentionItem {
  module: string
}

/**
 * What every module on said needs the person, in the distribution's order, and whether each one
 * answered: one that threw gave nothing, so its items are not known to be gone, and a reader that
 * tells new items from old ones takes none of them as gone.
 */
export interface AttentionRead {
  items: Attention[]
  whole: boolean
}

/**
 * Something of the person's that agents can reach on this computer, as the page `/secure` lists it:
 * a login of theirs, a repository an agent's account was given. Where an {@link AttentionItem} waits
 * on the person, a warning holds until what it says is no longer so: nothing dismisses it.
 */
export interface Warning {
  /** Which of the module's warnings this is: the same thing found again keeps its id. */
  id: string
  /** Agents reach an account of the person's own, or run where they reach their files: a red bar on every page, until it is fixed. */
  critical?: true
  /** What agents can reach, in a sentence's words: "@ann is signed in with `gh` on this computer". */
  words: string
  /** How to end it, or what it means: one of a few words, with a command in backticks where one does it. */
  detail?: string
  /** What it counts, by name: the repositories an account can read. */
  list?: readonly string[]
  fix?: AttentionFix
  /** What the red bar says, with the fix as its press, in place of how many critical warnings there are: markdown's bold alone. */
  bar?: string
}

/** What a module is asked for its warnings with. */
export interface WarningsArgs {
  /**
   * The person pressed "Check again", or just switched Secure Mode on: look now, rather than answer
   * what was found before, and look also where a look may ask them something (an SSH key held by a
   * password manager asks at each use).
   */
  again?: true
}

/** What agents can reach of the person's on this computer, as one module sees it. */
export type AppWarnings = (args: WarningsArgs, app: AppContext) => Warning[] | Promise<Warning[]>

/** A warning, with the module that said it: the one whose `ui.action` its fix names. */
export interface SaidWarning extends Warning {
  module: string
}

/** What every module on warns of, in the distribution's order, and whether each one could look: without it, "no warnings" is not said. */
export interface WarningsRead {
  items: SaidWarning[]
  whole: boolean
}
