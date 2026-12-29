// `@openagt/ui/plugin`: what a plugin gives the dashboard and the `openagent` command (#3194). Types only,
// so a plugin's module loads nothing of ui.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PackagePlugins, ProjectRef, Settings } from '@openagt/plugins'
import type { ProjectCleanup, ProjectRemoval } from '@openagt/projects'
import type { PullRequestRead } from '@openagt/github'
import type { LocalSessions, RunOptions, RunQuestion, RunSummary } from '@openagt/sessions'

/**
 * What a plugin gives ui (#3220): `defineModule<UiPlugin>({ ..., ui: { attention } })`. The dashboard calls
 * it where the plugin is on, but for a project's removal, which every module is asked about and told of. The
 * `openagent` command takes `commands` and `uninstall` from every plugin, on or off: what one put on the
 * computer is there either way.
 */
export interface UiPlugin {
  ui: {
    /** Its part in the app's life. */
    lifecycle?: AppLifecycle
    /** What it says needs the person. */
    attention?: AppAttention
    /** The addresses it answers for callers that are no page of the app's. */
    routes?: readonly AppRoute[]
    /** The words it adds to the `openagent` command. */
    commands?: readonly CliCommand[]
    /** Its part in `openagent --uninstall`. */
    uninstall?: AppUninstall
  }
}

/** What a module's life in the app is given. */
export interface AppContext {
  /**
   * The registered projects the module is on in: every one for a core module, or for a plugin kept
   * on per person or per computer; the ones whose Enabled row is on for a plugin kept per project.
   * Ask again each time: a person may switch it meanwhile.
   */
  projects(): Promise<ProjectRef[]>
  readonly settings: Settings
  /** Aborted when the app stops, or a plugin kept per person or per computer is switched off: a module's own timers end with it. */
  readonly signal: AbortSignal
  /** Where the app answers on this computer, for a module's own process to call it at; none before the app started. */
  readonly url?: string
  /** The modules on, for a package to call the functions they give it. */
  readonly plugins: PackagePlugins
  /** This computer's sessions, those of every project: started, steered and read through these. */
  readonly sessions: LocalSessions
  /**
   * The runs of `project`, or with none the sessions with no project's: a working run as it stands
   * now. Throws where they cannot be listed, so "no runs" is never a guess.
   */
  runs(project?: ProjectRef): Promise<RunSummary[]>
}

/** A project, and whether it was added to the list just now. */
export interface GivenFolder {
  project: ProjectRef
  added: boolean
}

/** How the app stops. */
export interface AppStopping {
  /** What works pauses where it can go on, and goes on once the app is back (#2452): its service stops, maybe with the computer. */
  pause: boolean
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
   * the last started first. Without `pause`, what works outside the app's process goes on
   * without it, also while the app starts again into an update (#3244).
   */
  stopping?(how: AppStopping, app: AppContext): void | Promise<void>
  /**
   * The plugin `name` came on, in `project`, else in every project or for everyone: it was switched on, or `project`
   * was added where it is on already (after `projectAdded`). Called for the modules on there, so one it works through
   * takes it up at once (its scheduled rows switched on, its scheduler started).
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
 * An address the app answers on its computer, beside the calls of a module's server part: what its
 * own pages load by address or follow (an image, a stream), or what a caller that is no page of its
 * own asks (`callers`). Every path at `path` and below it is the route's.
 */
export interface AppRoute {
  /** Where it answers: `/_` and a name (`/_bridge`), and every path below that. */
  path: string
  /** Answer a request at the path or below it. */
  handle(req: IncomingMessage, res: ServerResponse, app: AppContext): void | Promise<void>
  /**
   * Absent, the route is for the app's own pages, as the dashboard's own calls are: what a page of
   * another site asks for is refused before the route is asked, and so is, in Team mode, a caller
   * that is not signed in. `'own'`: for a caller that is no page of the app's, a browser extension
   * or a module's own process. Every caller reaches it, and it checks each itself, by a token it
   * gave out.
   */
  callers?: 'own'
}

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
   * An item about the run to start that says, with its press, a line of the launcher's check
   * (`DriverReadiness.problems`) in its own words: that line, which the box then leaves out.
   */
  problem?: string
  /**
   * An item about the run to start that is a step of this computer's too: the id of the module's
   * `setup` item about this computer that says it (GitHub's "Connect GitHub" before a run is
   * the card's "Connect GitHub"). Where the onboarding card shows that step, the box under it leaves this out.
   */
  step?: string
  /**
   * A `note` about this computer that is an update of something on it (a coding agent's newer
   * version): the shell says it on the Settings gear, as OpenAgent's own, a dot while it is out and
   * a badge while it installs (`updating`), and counts it on Settings' Updates row. Its press is in
   * the module's part of Settings › Updates (`settings.section` in `updates`), which its `fix` opens.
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
  /** The options picked in a launcher. */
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

/** A word a module adds to the `openagent` command: `openagent <name> …`. */
export interface CliCommand {
  /** The word typed after `openagent`: `vm`. */
  name: string
  /** One line for `openagent --help`: what it does. */
  about: string
  /** Run it with the words typed after its name: its exit code. */
  run(argv: string[]): Promise<number>
}

/** A module's part in `openagent --uninstall`, which takes OpenAgent off this computer. */
export interface AppUninstall {
  /**
   * Why OpenAgent may not be taken off yet, in words for a terminal that say what to do first; none
   * when it may. Every module is asked before anything is touched.
   */
  check?(): Promise<string | undefined>
  /**
   * Take off what the module put on this computer, once every module said OpenAgent may go, before
   * the install takes off OpenAgent itself. Throwing stops the uninstall there, with OpenAgent still
   * on the computer, so that it can run again: what was taken off stays off.
   */
  remove?(): Promise<void>
}
