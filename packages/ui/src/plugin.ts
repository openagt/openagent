// `@openagt/ui/plugin`: what a plugin gives the dashboard and the `openagent` command (#3194). Types only,
// so a plugin's module loads nothing of ui.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugins, ProjectRef, SessionPlugins, Settings, ProjectCleanup, ProjectRemoval, ProjectsLifecycle, GivenFolder } from '@openagt/plugins'

/**
 * What a plugin gives ui (#3220): `defineModule<UiPlugin>({ ..., ui: { attention } })`. The dashboard calls
 * it where the plugin is on, but for a project's removal, and a teammate's, which every module is asked about and told of. The
 * `openagent` command takes `commands` and `uninstall` from every plugin, on or off: what one put on the
 * computer is there either way.
 */
export interface UiPlugin {
  ui: {
    /** Its part in the app's life. */
    lifecycle?: AppLifecycle
    /** What it says needs the person. */
    attention?: AppAttention
    /** What it says of the sessions items are about. */
    sessions?: AppSessions
    /** Where something of it works now. */
    working?: AppWorking
    /** What it watches while a page is open. */
    watching?: AppWatching
    /** When a project was last active, as it knows. */
    lastActive?: AppLastActive
    /** What it keeps of a team's people: the accounts each added. */
    teammates?: AppTeammates
    /** The addresses it answers. */
    routes?: readonly AppRoute[]
    /** The words it adds to the `openagent` command. */
    commands?: readonly CliCommand[]
    /** Makes the folder `openagent` was typed in a project. */
    folderGiven?: AppFolderGiven
    /** Its part in `openagent --uninstall`. */
    uninstall?: AppUninstall
  }
}

/** What a module's life in the app is given. */
export interface AppContext {
  /**
   * The registered projects the module is on in: every one for a module with no switch, or for a plugin kept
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
  readonly plugins: Plugins
  /** Say what changed: every page open reads it again at once, and no answer read before it stands in for a fresh one. */
  changed(change: AppChange): void
}

/**
 * What changed that pages show: the sessions of a project, by its id (`SESSIONS_ID` for those with none), or how a
 * pull request stands (opened, merged, closed), which the rows of the sessions and a session's own page show.
 */
export type AppChange = { kind: 'sessions'; projectId: string } | { kind: 'prs' }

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
   * Why `project` may not be removed now, in words that say what to do first; none when it may. Every module is
   * asked before anything is touched, on there or not. Throwing refuses it too: what cannot be checked is not removed.
   */
  removalRefused?(project: ProjectRef, app: AppContext): string | undefined | Promise<string | undefined>
  /**
   * A project was removed: called for every module, each cleaning up its own data, and, with
   * `removal.files`, what it left in the project's folder, answering what it removed and kept
   * there. One that may not clean up now (a session of its own is alive there) throws why, in words.
   */
  projectRemoved?(project: ProjectRef, app: AppContext, removal: ProjectRemoval): void | ProjectCleanup | Promise<void | ProjectCleanup>
}

/**
 * The accounts a module keeps that people of a team added on this computer (Team mode), each its adder's. Asked of every
 * module, on or off, as an owner is about to remove a teammate, and told once they did (#3467).
 */
export interface AppTeammates {
  /** The accounts `login`, a GitHub username, added. Throwing says why they cannot be told. */
  accounts(login: string, app: AppContext): readonly TeammateAccount[] | Promise<readonly TeammateAccount[]>
  /** `login` is off the team: delete the accounts they added from this computer, and stop a sign-in of theirs under way. Throwing says why one could not be, in words. */
  removed(login: string, app: AppContext): void | Promise<void>
}

/** An account a teammate added, as the team's page names it. */
export interface TeammateAccount {
  /** Where it signs in: "GitHub", "Claude". */
  service: string
  /** What it goes by there: "@brillout-agent", "work". */
  name: string
  /** Everyone's sessions may use it. */
  shared?: true
}

/**
 * The folder `openagent` was typed in, by its absolute path, made a project: the project, and whether it was added
 * just now, which `lifecycle` tells the modules of. None when there is no project to make of it, such as outside a
 * repository. The first module on that answers one is taken. Throwing says why, in words, in the terminal.
 */
export type AppFolderGiven = (folder: string, lifecycle: ProjectsLifecycle, app: AppContext) => GivenFolder | undefined | Promise<GivenFolder | undefined>

/**
 * An address the app answers on its computer, beside the calls of a module's server part: what its
 * own pages load by address or follow (an image, a stream). Every path at `path` and below it is the
 * route's. It is for the app's own pages, as the dashboard's own calls are: what a page of another
 * site asks for is refused before the route is asked, and so is, in Team mode, a caller that is not
 * signed in.
 */
export interface AppRoute {
  /** Where it answers: `/_` and a name (`/_bridge`), and every path below that. */
  path: string
  /** Only a page's own call is answered (`fetch`), not the address bar nor a link either: for what is no page or file to open, such as a stream with no end. */
  pageOnly?: true
  /** Answer a request at the path or below it. */
  handle(req: IncomingMessage, res: ServerResponse, app: AppContext): void | Promise<void>
}

/** What fixes an item: one of the module's own `ui.action`s, by its id, a page to open, or an entry of Settings to open, by its id (`/settings/<id>`). */
export type AttentionFix = { label: string; action: string } | { label: string; href: string } | { label: string; settings: string }

/** How a list marks an item at a glance: a question to answer, a pull request to merge, a branch never published, files never committed. */
export type AttentionMark = 'question' | 'pull-request' | 'branch' | 'changes'

/**
 * Something that needs the person: something to set up, or something waiting on them. A list
 * shows it as a row: what is needed, what it is about, then the rest; a row of an item about a
 * session opens the session, else what fixes it. A `note` needs nothing of them: it says how a project
 * stands where nothing is wrong with it ("Not set up: add its folder again"), and the shell draws the
 * project's notes under its name.
 */
export interface AttentionItem {
  kind: 'setup' | 'waiting' | 'note'
  /**
   * What it is about: this computer, the project asked about, or a session: one of its sessions (`session`),
   * or, with no `session`, the session the options asked with would start, which it stops. The shell draws
   * the `setup` items about this computer in its onboarding card, those about the project on the
   * project's pages, and those about the session to start above the message box that would start it;
   * the `note`s about this computer that are an `update`, on the Settings gear.
   */
  scope: 'computer' | 'project' | 'session'
  /** The session it is about, for an item about one of the project's sessions. */
  session?: string
  /**
   * Which of the module's items about the project this is: the same thing said again keeps its
   * id, so it is new only once (a notification of it is not said twice), and a list keys its row
   * on it. Its scope and session when unsaid.
   */
  id?: string
  /** What the person reads first, in a few words: "Needs answer", "Claude Code is signed out". */
  words: string
  /** What it is about, as every list names it: the session's name, a pull request's title. */
  title?: string
  /** What it adds after that: the question the session asks, "2 files", "#12". */
  detail?: string
  /** Since when it waits, ISO: a list shows the newest first. */
  since?: string
  /** A plain dot when unsaid. */
  mark?: AttentionMark
  fix?: AttentionFix
  /**
   * An item about the session to start that says, with its press, a line of the launcher's check
   * (`DriverReadiness.problems`) in its own words: that line, which the box then leaves out.
   */
  problem?: string
  /**
   * An item about the session to start that is a step of this computer's too: the id of the module's
   * `setup` item about this computer that says it (GitHub's "Connect GitHub" before a session is
   * the card's "Connect GitHub"). Where the onboarding card shows that step, the box under it leaves this out.
   */
  step?: string
  /**
   * A `note` about this computer that is an update of something on it (an agent provider's newer
   * version): the shell says it on the Settings gear, as OpenAgent's own, a dot while it is out and
   * a badge while it installs (`updating`), and counts it on Settings' Updates row. Its press is in
   * the module's part of Settings › Updates (`settings.section` in `updates`), which its `fix` opens.
   */
  update?: { updating?: true }
}

/**
 * What a module is asked what needs the person with: the project shown, and the session options picked
 * when there are some.
 */
export interface AttentionArgs {
  project?: ProjectRef
  /**
   * The options picked in a launcher, whole. The app reads of them which plugins the session has; a module reads
   * its own slice as the package that keeps the sessions types them (`SessionOptions` of `@openagt/sessions`).
   */
  options?: SessionPlugins
  /** The `waiting` items are listed: without it, a module may leave out the ones that take long to read. */
  waiting?: true
}

/**
 * What needs the person, as one module sees it, handed what its life in the app is (`app`): the
 * projects it is on in among them. Asked with no project, about this computer: a plugin kept per
 * project is asked where every project has it, and also where it is on in one of the projects,
 * and says what it says of them all.
 */
export type AppAttention = (args: AttentionArgs, app: AppContext) => AttentionItem[] | Promise<AttentionItem[]>

/** What the list of what waits on the person has to know of a session, to list the items about it. */
export interface AttentionSession {
  /** It works now, so nothing of it waits on the person yet: its items are left out until it stops. */
  working?: true
  /** Whose it is, on a computer shared by a team, where it is not the reader's: said before its items' words ("Rom · Needs merge"). */
  whose?: string
  /** A session with no project: the projects it is listed under too, by id. */
  under?: string[]
}

/**
 * The project's sessions the module knows, by id, or with none the ones with no project: those the list
 * of what waits on the person has something to know of ({@link AttentionSession}). Throws when they cannot be read.
 */
export type AppSessions = (project: ProjectRef | undefined, app: AppContext) => Promise<ReadonlyMap<string, AttentionSession>>

/**
 * The projects something of the module works in now, by id (`SESSIONS_ID` for work in none): the dashboard
 * marks each on the rail, and itself while there is one.
 */
export type AppWorking = (app: AppContext) => string[] | Promise<string[]>

/**
 * A page is open: watch what changes with nobody telling the module, and say it (`AppContext.changed`),
 * until stopped as the last page closes. A plugin switched on while a page is open watches from the next opening on.
 */
export type AppWatching = (app: AppContext) => AppWatch

export interface AppWatch {
  /** A call that may have changed something was just done in the project, by its id: look there now. */
  look(projectId: string): void
  stop(): void
}

/** When the project was last active, ISO; none where the module knows of nothing there. */
export type AppLastActive = (project: ProjectRef, app: AppContext) => Promise<string | undefined>

/** A word a module adds to the `openagent` command: `openagent <name> …`. */
export interface CliCommand {
  /** The word typed after `openagent`: `vm`. */
  name: string
  /** One line for `openagent --help`: what it does. */
  about: string
  /** Run it with the words typed after its name: its exit code. */
  run(argv: string[]): Promise<number>
}

/** A module's part in `openagent --uninstall`, which removes OpenAgent from this computer. */
export interface AppUninstall {
  /**
   * Why OpenAgent may not be removed yet, in words for a terminal that say what to do first; none
   * when it may. Every module is asked before anything is touched.
   */
  check?(): Promise<string | undefined>
  /**
   * Remove what the module put on this computer, once every module said OpenAgent may go, before
   * the install removes OpenAgent itself. Throwing stops the uninstall there, with OpenAgent still
   * on the computer, so that it can run again: what was removed stays off.
   */
  remove?(): Promise<void>
  /** What the module keeps of the person's on this computer. The uninstall names it, and deletes it only once the person says so (#3453). */
  keeps?(): readonly KeptData[]
}

/** A file or a folder of OpenAgent's on this computer that holds something of the person's. */
export interface KeptData {
  path: string
  /** What it holds, in words for a terminal: `pictures you sent`. */
  holds: string
}
