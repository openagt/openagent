// The UI hooks (#2394): what a module's UI part fills, each at one of the shell's places. A
// module's UI part is an entry of its package of its own (`./dashboard`), which the shell loads
// in the browser; its Node part's hooks are `./module`'s, so a run's process never loads React.
// Four hooks, each taking a place: a component at a place (`ui.view`), something to do at one
// (`ui.action`), something to pick in a shared menu (`ui.option`), and how a kind of content looks
// (`ui.render`). Each place's props are typed here, so a new place needs no new hook.
import type { ComponentType, RefObject } from 'react'
import type { PullRequest, PullRequestCheck, PullRequestDiff, PullRequestState, RunOptions, WorksIn } from './run.js'

/** An icon, drawn at the size its `className` gives. */
export type UiIcon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/** A registered project that has the module, as a place is given it. */
export interface UiProject {
  id: string
  /** Its name as the dashboard shows it: the one the person gave it, else its repository's, after its owner where another project has that name (`openagt/skills`). */
  name: string
  /**
   * Its repository's address, origin's, as `ProjectRef.remote` names it (`github.com/me/shop`):
   * where a module tells whether the project is on its git host. None for a project with no
   * remote, whose work stays on this computer.
   */
  remote?: string
}

/** What the shell does for an entry's functions, as a view gets it from the shell's `useModuleHost`: the module's own package's commands, run in a project, and what an action opens or starts. */
export interface UiHost {
  /** The module's package. */
  readonly package: string
  /** Run one of the package's commands in the project, its answer read as JSON; `command` names which, when the package has several. */
  runCommand(projectId: string, args: string[], command?: string): Promise<UiCommandResult>
  /** Run one of the package's commands in the project to change something, its answer read as JSON; what was read of the package's data is read again after it. */
  act(projectId: string, args: string[], command?: string): Promise<UiCommandResult>
  /** Call one function of the package's server part in the project (`@openagt/hooks/rpc`), its answer read as JSON. */
  call(projectId: string, name: string, input: object): Promise<UiCommandResult>
  /** Open an entry of Settings, by its id; with `item`, at that page inside it (a project's entry: the project's id). */
  openSettings(entry: string, item?: string): void
  /** Start a run in the project with this prompt, with the person's own picks, and land on it: the run's id, or in words why there is none. */
  startRun(projectId: string, prompt: string): Promise<{ ok: true; agentId: string } | { ok: false; error: string }>
  /** Call one function of the package's server part in no project, for a package of the computer's (`for: 'computer'`), its answer read as JSON. */
  callComputer(name: string, input: object): Promise<UiCommandResult>
}

/** What a command or a call answered: its output read as JSON, or in words why there is none. */
export type UiCommandResult = { ok: true; output: unknown } | { ok: false; error: string }

/** How wide a card stands on the Overview: a share of its width. */
export type UiCardWidth = '1/4' | '1/3' | '1/2' | '2/3' | '3/4' | '1'

/** What a page is given: the projects that have the module, the project its address names, and the rest of its address. */
export interface UiPageProps {
  /** The registered projects that have the module, in the registry's order: only the picked one when one is. */
  projects: UiProject[]
  /** The project the address starts with (`/<project>/<segment>`), picked in the sidebar; null when every project shows. */
  projectId: string | null
  /** The address's segments after the page's own, decoded: `/logs/a` gives `['a']`. */
  path: string[]
}

/** What a path into a project's files is called, as the page that opens it says. */
export interface UiFileName {
  /** The name a person reads: a ticket's title. */
  title: string
  /** The path that is opened for it, when it is not the path asked about: a plan still to be written opens its ticket. */
  href?: string
  /**
   * The ask for what the path names, word for word, once it is there already: an entry saying just
   * this is left over (`Create tickets/<stem>.plan.md`, a plan already written), and is called
   * `title` ("Plan: Login page · already written"). Any other entry naming the path is still work.
   */
  done?: { ask: string; title: string }
}

/**
 * What a banner is given. The shell keeps the room at the top a banner takes (`--top-banner`), so it
 * is told when there is one: `shown(true)` while it draws one, `shown(false)` when it draws none.
 */
export interface UiBannerProps {
  shown: (shown: boolean) => void
  /** On a page that scrolls as a page, the banner is fixed to the window's top (`TopStrip`'s `pinned`). */
  pinned: boolean
}

/** An Overview card. */
export interface UiCardEntry {
  notice?: undefined
  /** Which card this is, for the shell's key and its error line; never shown as a title. */
  id: string
  /** Its name where the person arranges the Overview's cards. */
  label: string
  /** How wide it stands until the person picks: half the Overview when unsaid. */
  width?: UiCardWidth
  /** The narrowest it fits: a third of the Overview when unsaid. */
  minWidth?: UiCardWidth
  /** Its place among every module's cards, lower first; 50 when unsaid, ties by package name. */
  order?: number
  /**
   * It is the card of what needs the person: the Overview's notices stand right under it,
   * wherever the layout puts it, and no card after it is drawn until what waits on the person
   * was first read. The first module's card that says so.
   */
  needsYou?: true
  /**
   * On the Overview of every project, it is given every project shown, whether its package is
   * on there or not: a card of what the dashboard knows of each project (its runs), not only
   * of what its package keeps. With a project picked, it is drawn as any card.
   */
  everyProject?: true
}

/** A notice on the Overview, which the person does not arrange: news of this computer, such as a disk almost full. Nothing drawn when there is none. */
export interface UiNoticeEntry {
  notice: true
  /** Which notice this is, for the shell's key and its error line. */
  id: string
  /** Its place among every module's notices, lower first; 50 when unsaid, ties by package name. */
  order?: number
}

/** What an Overview card, or a notice there, is given. */
export interface UiCardProps {
  /** The registered projects that have the module (every one, for a card of every project on the Overview of all), in the registry's order; with a project picked, that one alone. */
  projects: UiProject[]
}

/** The Context as a pane sees it: the files the next run is pointed at. */
export interface UiContext {
  /** The Context's files, as repo-relative paths. */
  files: ReadonlySet<string>
  /** Add the path to the Context, or take it out when it is in. */
  toggle(path: string): void
}

/** What a pane beside the chat is given: the project on screen, the run selected in it, the Context. */
export interface UiPaneProps {
  projectId: string
  /** The run whose page this is; absent on the project's own page. */
  agentId?: string
  /** How many events the run's feed has shown: it grows each time the agent does something. Absent on the project's own page. */
  activity?: number
  /** On a pane that lists what a run changed (`changes`): the changed file a click in the chat asked to see, by its path in the checkout or whole. `at` tells one ask from the next. */
  reveal?: { path: string; at: number }
  /** On a pane that shows a run's files (`files`): the file a click in the chat asked to see, by its path as the agent named it. `at` tells one ask from the next. */
  show?: { path: string; at: number }
  /** The run's copied repo the pane is opened on, in a tab of its own: its name in the session's folder. Absent: the project. */
  repo?: string
  /** The session has no project: only its copies of repositories have files and changes. */
  copiesOnly?: true
  context: UiContext
}

/** What a part of a run's page is given: the run, and whether its agent is working. */
export interface UiRunProps {
  projectId: string
  agentId: string
  /** The run's agent is still working: a run that ended, or stopped on a question, is not. */
  working: boolean
}

/** Which part of a run's page a module draws. */
export type UiChatPartAt =
  /** A strip above the chat, with a word on the run: a host's, on a run it runs, say where the run is and when its news comes. */
  | 'notice'
  /**
   * The rows of the panel of a session's work above its message box: one per pull
   * request of the project the session opened before its last, the oldest first (github's, each
   * with its own next steps: `chat.handoff` with its number), the project's
   * (git-branches': its branch, what the branch holds, its pull request and its next steps), then
   * one per repo the session holds work in beside its project (git-branches' copies of repos), each
   * with its next steps (`chat.handoff`, with the repo for a copy). A row with nothing to say draws
   * nothing, and a panel with no row is not drawn.
   */
  | 'work'
  /**
   * A few words in the project's row of that panel, while the run works and until what its work
   * holds is read (ui-pane-changes': what the run has changed so far). The module that draws the
   * project's row draws them in it.
   */
  | 'summary'
  /** Labels at the right of the row under a session's message box: github's pull request labels. With a step waiting, the pointer on them opens its card on the box. */
  | 'labels'
  /**
   * Rows of the Environment of a session's Activity panel, after where it runs and its project:
   * git-branches' copies of repos, each by the repository it is a copy of. Drawn with the shell's
   * `EnvironmentRow`.
   */
  | 'environment'
  /**
   * Parts of a session's Activity panel, after its background tasks and before its changes:
   * github-auto-reply's comments the run owes on GitHub. Each draws its own name over its rows,
   * with the shell's `ActivityPart` and `EnvironmentRow`, and nothing when it has nothing to say.
   */
  | 'activity'

/** What a module's part of a run's page is given, wherever on the page it is: the run, where it stands as its page knows it, and what the shell knows of it. */
export interface UiChatPartProps extends UiRunProps {
  /**
   * The run works, or is about to (a message was just sent to it): what its work holds is still
   * being written. Neither this nor {@link ended}: not known yet.
   */
  working: boolean
  /** The run has ended: what its work holds is read, and its next steps are offered (`chat.handoff`). */
  ended: boolean
  /** It ended, and its clean-up is still going: its record being saved, its checkout cleaned up. */
  saving: boolean
  /** The host the run runs on, by its id (`RunHost.id`): this computer's when absent. */
  host?: string
  /** The session's project, by its name: the project's row is named by it. */
  projectName?: string
  /** The pull request the run's record names, and how it stands as its git host module last read it, with its own lines added and taken out, and its checks. */
  pr?: PullRequest & { state?: PullRequestState; title?: string; diff?: PullRequestDiff; checks?: PullRequestCheck[]; conflictsWith?: string }
  /**
   * The pull requests of the project it opened before that one, the oldest first, each as its git
   * host module last read it: how it stands, its branch, its own lines added and taken out, and its
   * checks. Each has a row of its own, before the project's, with its own next step while it is open.
   */
  earlierPrs?: (PullRequest & { state?: PullRequestState; branch?: string; diff?: PullRequestDiff; checks?: PullRequestCheck[]; conflictsWith?: string })[]
  /** The pull requests of its copies of other repositories, by the copy's name, as its record keeps them (a copy may have several, each from its own branch), how each stands and its checks. */
  copyPrs?: (PullRequest & { repo: string; branch?: string; state?: PullRequestState; diff?: PullRequestDiff; checks?: PullRequestCheck[]; conflictsWith?: string })[]
}

/**
 * What the mark of a pull request's checks is given, beside the request's number (`pr.checks`): the
 * run whose request it is, whether its agent works, and the request, with its checks as its git host
 * module last read them.
 */
export interface UiPrChecksProps extends UiRunProps {
  pr: PullRequest & { state?: PullRequestState | undefined; checks?: readonly PullRequestCheck[] | undefined; conflictsWith?: string | undefined }
}

/**
 * What a card under a row of a run's steps is given (`chat.call`): the run, when each step of the
 * row ran, and whether the row is of the turn going on. A finished turn folded behind its line has
 * its card under its answer, given all its steps.
 */
export interface UiCallProps extends UiRunProps {
  /** Each step of the row that gave back, in the order made: when it was made, and when it gave back (ISO 8601). */
  calls: readonly { at: string; ended: string }[]
  /** The row is of the turn the agent works on now, not of one before: what it made is new to the person, to show beside the chat (`ModuleHost.openPane`). */
  live?: true
  /** Drawn under a folded turn's answer, for every step behind its line, rather than under one row of them: what the whole turn made or changed. */
  answer?: true
}

/** What a module's own drawing of a message of a run's chat is given (`chat.message`): the run, the message as it was sent, and when. */
export interface UiMessageProps extends UiRunProps {
  /** The message's text, as the agent read it. */
  text: string
  /** When it was sent. */
  at?: string
}

/** An entry of the message box's `/` menu and its Commands menu: a pick puts its text in the box. */
export interface UiMenuEntry {
  /** Which entry this is among the module's own: what deleting it names. */
  id: string
  /** Its name, as the menus list it and as it is typed to find it: a command's with its slash ("/deploy"). */
  label: string
  /** What a pick puts in the box, word for word: a command's ends in a space, for what is typed after it. */
  text: string
  /** What the Commands menu lists it under: "Your saved prompts"; its commands when unsaid. */
  group?: string
  /** What it does, in a sentence: said in its hover. */
  description?: string
  /**
   * The branch it has yet to reach, by name, when a run started now would not have it: the `/`
   * menu leaves it out, and the Commands menu says it waits.
   */
  waiting?: string
}

/** What the panel that saves a prompt is given: the box's project, what the box holds, and how it says it is done. */
export interface UiPromptSaveProps {
  /** The project the box is in: where a prompt saved as the project's is kept. */
  projectId: string
  /** What the box holds as the panel opens: what is saved, unless the person changes it. */
  text: string
  /** The panel is done, `saved` when it saved a prompt: the box reads its prompts again. */
  onDone(saved: boolean): void
}

/**
 * The Settings entry about one project, the projects module's: its name, its logo and its repos.
 * A link to a project's settings opens it for that project (`openSettings(PROJECT_SETTINGS, projectId)`).
 */
export const PROJECT_SETTINGS = 'project'

/** The Settings entry of every account OpenAgent's work goes as, the dashboard's own, with the modules' parts (`settings.section` in it): `openSettings(ACCOUNTS_SETTINGS)`. */
export const ACCOUNTS_SETTINGS = 'accounts'

/** The Settings entry of Team mode, the dashboard's own: `openSettings(TEAM_SETTINGS)`. */
export const TEAM_SETTINGS = 'team'

/**
 * The Settings entry of every plugin's switch, the dashboard's own: `openSettings(PLUGINS_SETTINGS)`.
 * A project's own Plugins tab has the same id, opened with the project: `openSettings(PLUGINS_SETTINGS, projectId)`.
 */
export const PLUGINS_SETTINGS = 'plugins'

/** The Settings entry of every update of what is on this computer, the dashboard's own, with the modules' parts (`settings.section` in it): `openSettings(UPDATES_SETTINGS)`. */
export const UPDATES_SETTINGS = 'updates'

/** What both an entry of Settings and a part of one say of themselves. */
interface UiSettingsNamed {
  /** Which this is among the module's own: the shell's key, and an entry's name in the address (`/settings/<id>`). */
  id: string
  /** Its name: an entry's in the list, a part's in the line one that failed says. */
  title: string
  /**
   * Its place among the entries of its group, or the parts of its entry, lower first; 50 when
   * unsaid, ties by package name. Among the person's and this computer's entries, the dashboard's
   * own stand at 20 to 80.
   */
  order?: number
}

/** An entry in Settings: the module's own settings. */
export interface UiSettingsEntry extends UiSettingsNamed {
  in?: undefined
  icon: UiIcon
  /**
   * A module of the computer's entry about each project (projects' General): a tab of every
   * project's page, drawn for that project.
   */
  project?: true
  /**
   * The entry is no project's, though its package is a project's: the person's (github's users
   * and organizations, kept in the person's own folder) or this computer's (skills' installed
   * skills): listed among the person's and this computer's entries, drawn for every project
   * that has the package.
   */
  person?: true
}

/** A part of one of the dashboard's own entries, which `in` names by its id. */
export type UiSettingsPart = UiSettingsNamed &
  (
    | {
        /** Accounts, which lists every account OpenAgent's work goes as: the accounts the module adds, and what they reach. */
        in: typeof ACCOUNTS_SETTINGS
      }
    | {
        /**
         * Updates, under OpenAgent's own card: what the module keeps up to date on this computer (the
         * coding agents), each with its version and, behind, its press. The ones behind are counted on
         * Settings' Updates row by the module's notes that are an `update` (`app.attention`). A module
         * of this computer's alone.
         */
        in: typeof UPDATES_SETTINGS
        /**
         * Whether everything it lists is known to be at its newest version: the Updates row says all
         * is up to date only once every part does. Asked in the background as the page loads, every
         * ten minutes, and as an update comes or goes: keep the answer where finding it out is slow.
         */
        upToDate(host: UiHost): Promise<boolean>
      }
  )

/** What an entry of Settings, or a part of one, is given: the projects whose settings it shows and saves. */
export interface UiSettingsProps {
  /** The project the entry is drawn for, a project's page's tab: its one project; for an entry of the person's or the computer's, and for a part, the projects that have its package. */
  projects: UiProject[]
  /** A page inside the entry to open, by what the entry knows it as. */
  item?: string
}

/**
 * How far either side of the quota boundary the usage bar's handle reaches, in percentage points
 * (#960): the bound of the line a module puts on the bar, which the bar holds a drag to.
 */
export const MAX_SPEND_OFFSET = 50

/** What the usage bar's line is given: the bar it is drawn on, for the projects that have the module. */
export interface UiUsageLineProps {
  projects: UiProject[]
  /**
   * The week's usage bar, with the line at `offset` (percentage points from the quota boundary,
   * negative before it, within {@link MAX_SPEND_OFFSET}). Its handle moves the line as it is
   * dragged, and saves where it rests through `onChangeOffset`, saying under the bar why a save
   * failed: the view draws it, with what it reads of the line.
   */
  Bar: ComponentType<{ offset?: number; onChangeOffset?: (points: number) => Promise<UiActionResult> }>
}

/** What the rail's "Add a project" press is given: what to do with the project it added. */
export interface UiSidebarProjectProps {
  /** A repo was made a project: show it, by its id. */
  onAdded: (projectId: string) => void
}

/**
 * What a module's press on the projects' rail opens is given (`rail.press`): whether it is open, how
 * it closes, and the press: what a popover is drawn beside, and what the view gives the focus back
 * to as it closes. Mounted as long as the rail is, open or not, so what it holds outlasts a close:
 * a draft, a recording under way.
 */
export interface UiRailPressProps {
  /** The press was pressed, and not pressed again nor closed since: show what it opens. */
  open: boolean
  /** Close it: the press is no longer lit. */
  onClose: () => void
  /** The press. */
  opener: RefObject<HTMLElement | null>
}

/** Which box a control under the message box is drawn in. */
export type UiComposerIn =
  /** The launcher's: the picks of the next run, which go with its Start. */
  | 'launcher'
  /** A session's: the picks it started with, as its record keeps them; said, and not offered, unless the control can change them for its next message. */
  | 'session'
  /** A profile's editor: the profile's options, which a run on it gets where it picks none. */
  | 'profile'

/**
 * One entry of what a control says on the box's menu button: its few words, and the one icon drawn
 * before them, quiet as the project's mark is: a package's `logo` (SVG markup, drawn in the text's
 * colour: the coding agent's mark before its model), or an `icon`. Both kept the same from render to
 * render: a module's own icon, or a logo's text. With a `share`, a ring filled that far stands in
 * the icon's place: how full the account a run takes is (#2674).
 */
export interface UiSaidEntry {
  words: string
  logo?: string
  icon?: UiIcon
  /** How much of what the entry names is used, 0-100: drawn as a ring instead of the icon. */
  share?: number
}

/** What a control says of its pick with the box's menu shut, in the menu button's hover; and whether a run needs a press of it first. */
export interface UiControlSaid {
  /** A few words: "3 skills", "@octocat". */
  words: string
  /**
   * Fewer words, said on the menu button itself, after the project: one entry each, its icon before
   * it (#2501): the model and its effort ("Opus 5.5 Low") after the coding agent's mark, the account
   * after a person's.
   */
  short?: readonly UiSaidEntry[]
  /** It needs a press before a run can do its work (no account to push as): the menu button's gear is in the warning's colour. */
  warn?: boolean
}

/** What a control under the message box is given: the box it is in, the run options picked there, and how it changes them. */
export interface UiComposerControlProps {
  in: UiComposerIn
  /** The project the box is in; none for a session with no project, and in a profile's editor, which is for any project. */
  projectId?: string
  /** The session whose box it is, in a session's box. */
  agentId?: string
  /** The coding account recorded for that session. */
  codingAccount?: string
  /**
   * The options picked: the next run's in the launcher, for that run alone, the session's as its
   * next message goes with them, the profile's in its editor.
   */
  options: RunOptions
  /**
   * What holds where `options` says nothing, so what the control shows as picked: in the launcher
   * and in a session the options of the profile it is on, in a profile's editor Default's (none in
   * Default's own). Absent until they are read.
   */
  defaults?: RunOptions
  /** In a session's box: its options as its record keeps them, which its next message can add to and not take back. */
  recorded?: RunOptions
  /** In the launcher: where the run these picks start would work, once read (its "When it finishes" decides it); none where it is not known (no project, another host). */
  worksIn?: WorksIn
  /** Change the options picked, whole: the next run's, the next message's in a session's box, the profile's in its editor. */
  onChange(options: RunOptions): void
  /** A start or a send is under way: the control takes no pick. */
  busy: boolean
  /** In the launcher: move it to another project, or to no project (`undefined`), what is typed in the box taken along. */
  pickProject?(projectId: string | undefined): void
  /** Say what the control picks, for the menu button with its menu shut; nothing to say when it is not drawn. A control in the box's menu stays mounted while the menu is shut. */
  say(said: UiControlSaid | undefined): void
}

/**
 * The view places, by name: what an entry says of itself there (`entry`), and what its
 * component is given (`props`).
 */
export interface ViewPlaces {
  /** A page, with its row in the sidebar: `/<id>`, and `/<project>/<id>` with a project picked. */
  'app.page': {
    entry: {
      /** The page's address word: a lowercase letter, then lowercase letters and digits, never `overview` or `settings`. */
      id: string
      /** The sidebar row's label. */
      label: string
      /** The sidebar row's icon; a generic one when absent. */
      icon?: UiIcon
      /**
       * What the paths into a project's files whose first segment is this page's are called, as
       * other pages that show such a path ask (a queue entry naming `tickets/2026-01-01_x.md`):
       * the ones it can name, by path.
       */
      names?(host: UiHost, projectId: string, paths: string[]): Promise<Record<string, UiFileName>>
      /** No row in the sidebar: a page about OpenAgent, opened by a link of the module's own (Discover's card), its address `/<id>` whichever project is picked. */
      unlisted?: true
      /** Its row's place among the modules' pages, lower first; 50 when unsaid, ties in the order the modules are loaded. */
      order?: number
    }
    props: UiPageProps
  }
  /** A part of the sidebar, under its pages: where the module is on in the project picked, or, with none picked, in any or in the sessions with no project. The parts stand in the order the modules are loaded. */
  'app.sidebar': { entry: { id: string }; props: Record<string, never> }
  /** Drawn over every page, for as long as the dashboard is open: a module of the computer's, such as the browser's notifier. */
  'app.overlay': { entry: { id: string }; props: Record<string, never> }
  /**
   * A line across the window's top, over every page, while the module says one shows: a module of
   * the computer's, such as secure's red bar. Drawn only while the dashboard reaches OpenAgent (its
   * own banner says when it does not), the first that shows alone.
   */
  'app.banner': { entry: { id: string }; props: UiBannerProps }
  /** A card on the Overview, or, with `notice`, a notice under the card of what needs the person. */
  'overview.card': { entry: UiCardEntry | UiNoticeEntry; props: UiCardProps }
  /** A pane beside the chat, on every project's page and every run's page: a tab of the side panel, which the panel's "+" and its list open. */
  'chat.pane': {
    entry: {
      /** Which pane this is among the module's own, for its key and for remembering that it is open. */
      id: string
      /** Its name: on its tab, and in the panel's "+" and list. */
      label: string
      icon: UiIcon
      /** It lists what a run changed: the count of changes in a session's Activity panel opens it, and an edit's "Open diff" in the chat, handing it the file as `reveal`. */
      changes?: true
      /** It shows a run's files: a file named in the chat opens it, handing it the file as `show`. */
      files?: true
      /** It shows a run's live screen: the chat's row of a live screen opens it. */
      screen?: true
    }
    props: UiPaneProps
  }
  /** A part of a run's page, where `at` says, among the module parts there by `order`. */
  'chat.part': { entry: { id: string; at: UiChatPartAt; order?: number }; props: UiChatPartProps }
  /**
   * A card in a run's chat, under a row of the agent's steps: what the steps made, as the module's
   * own server part knows it (designs': a card of each design the agent put while they ran). A
   * command's text says too little for it: a long one comes cut. Drawn under every row with a
   * step that gave back; a module with nothing to show there draws nothing.
   */
  'chat.call': { entry: { id: string }; props: UiCallProps }
  /**
   * A person's message in a run's chat, drawn the module's way in place of the message as sent:
   * one the module itself sent for them, which says more than they wrote (designs': a comment on a
   * design, as one short row that opens to the person's words and the agent's answer). Drawn only
   * for a message `sent` says is the module's; any other is drawn as every message is.
   */
  'chat.message': {
    entry: {
      id: string
      /** Whether a message is one the module sent, by its text as the agent read it. */
      sent(text: string): boolean
      /**
       * Whether the agent answered a message of the module's somewhere else than the chat, by the
       * command lines it ran since: designs', in the comment's thread (`designs answer`), which
       * the message's own row shows. What the agent says last in the chat then says it a second
       * time: the chat keeps those words behind the turn's line, with its steps, one click away,
       * and not under it as its answer.
       */
      answered?(text: string, calls: readonly { command: string; failed?: true }[]): boolean
    }
    props: UiMessageProps
  }
  /**
   * The mark of a pull request's checks, right after its number, in the session's Changes rows (the
   * shell's `WorkRow`) and the labels under its message box: github's, a ring that fills as they end,
   * then passed or failed, with each check in its hover. None while the request has no checks.
   */
  'pr.checks': { entry: { id: string }; props: UiPrChecksProps }
  /**
   * A control of the message box, writing its module's run options, in the one menu the button
   * under the box opens: its left column (`project`: where the session works, the launcher's
   * only), or a part of its right column: its head, a band over the parts (`head`: the agent
   * profile, which every pick under it starts from), "Agent" (`agent`: the coding agent, its model
   * and effort), then "This session", the session's setup (`setup`) and, after the shell's own
   * lines there, what the run works with and starts from (`context`: its repos, its branch). Drawn
   * in the launcher, in a session's box, and in a profile's editor (all but `project` and `head`),
   * each as a row of a form (`SetupRows`).
   */
  'composer.control': { entry: { id: string; at: 'project' | 'head' | 'agent' | 'setup' | 'context'; order?: number }; props: UiComposerControlProps }
  /** A part of Settings: an entry of its own, or, with `in`, a part of one of the dashboard's own entries. */
  'settings.section': { entry: UiSettingsEntry | UiSettingsPart; props: UiSettingsProps }
  /** The line on the usage bar where the module's unattended work stops; the first module's that has one. */
  'usage.line': { entry: { id: string }; props: UiUsageLineProps }
  /**
   * The projects' rail's "Add a project" press, at the top of its projects: the repos that could
   * be one, as the launcher offers them, made a project on a pick (the projects module's). The
   * first module's that has one.
   */
  'sidebar.project': { entry: { id: string }; props: UiSidebarProjectProps }
  /**
   * A press at the projects' rail's foot, over Search and Settings, on every page: an icon, its
   * label in its tooltip, drawn by the shell as the rail's own; pressed, it opens the module's
   * view, and pressed again closes it (a report of a bug: its text box). A module of this
   * computer's alone: a project's package does not put things on every page.
   */
  'rail.press': {
    entry: {
      /** Which press this is among the module's own. */
      id: string
      /** What it does, in a word or a few: its tooltip, and its name to a screen reader ("Report a bug"). */
      label: string
      icon: UiIcon
      /** Its place among the rail's module presses, lower higher up; 50 when unsaid, ties by package name. */
      order?: number
    }
    props: UiRailPressProps
  }
}

export type ViewPlace = keyof ViewPlaces

/** A component at a place. */
export type UiView = { [P in ViewPlace]: { place: P; View: ComponentType<ViewPlaces[P]['props']> } & ViewPlaces[P]['entry'] }[ViewPlace]

/** A link a page shows: the name of some work and where it points. */
export interface UiLink {
  /** The link's text: the name of the work. */
  text: string
  /** Where it points: a path in the project's repository (`tickets/2026-01-01_x.md`) or an absolute URL; absent for text that points nowhere. */
  href?: string
  /** How urgent the page says the work is, 0 (only if capacity) to 10 (critical); absent when it does not say. */
  priority?: number
}

/** What an action did: done, with what it did in a few words when the place says it ("Opened PR #12."), or stopped, with the reason. */
export type UiActionResult = { ok: true; said?: string } | { ok: false; error: string }

/** What is asked before an action runs. */
export interface UiConfirm {
  title: string
  description?: string
  /** The press that runs it: "Remove". */
  confirmLabel: string
  /** It loses something: the press is in the danger colour. */
  danger?: true
}

/**
 * What an action offers now, at a place whose actions come and go with what they act on (a
 * branch's next step, a project's menu): asked each time the place is drawn or what it is about
 * changes, and after any of its actions ran. None: it is not offered now.
 */
export interface UiOffer {
  /** Its label now, in place of the action's: "Update PR". */
  label?: string
  /** What its hover says. */
  title?: string
  /** A few words said beside it: in the bar under a run, "not in the PR yet"; at a menu item's right, "1.2 GB". */
  note?: string
  /** Only the note is said: there is nothing to press now ("Merged into main."). */
  noteOnly?: true
  /** It opens this address in a new tab, in place of running. */
  href?: string
  /** Asked before it runs. */
  confirm?: UiConfirm
  /** It loses something: drawn in the danger colour. */
  danger?: true
  /** It cannot be pressed now: drawn greyed, its `title` says why ("Can't merge: conflicts with main"). */
  disabled?: true
  /** Its place among the place's offers, lower first; the action's `order`, else 50, when unsaid. In the bar under a run the first is its press, the others are under its arrow. */
  rank?: number
}

/** The action places, by name: what an action there is done on. */
export interface ActionPlaces {
  /** Beside a link a page shows, of a project that has the module: the queue's "Add to queue". */
  'link.menu': { projectId: string; links: UiLink[] }
  /**
   * The bar above an ended run's message box: its work's next step (Commit, Open PR, Merge…),
   * for the run's own checkout, or for one of its copies of repos (`repo`, by its name).
   */
  'chat.handoff': {
    projectId: string
    agentId: string
    repo?: string
    /** One of the run's earlier pull requests of the project, by its number: the steps of that request alone (its merge), never the branch's. */
    pr?: number
  }
  /** The menu of a session, under its name. */
  'chat.menu': { projectId: string; agentId: string }
  /** The menu of a project, on its pages' bars. */
  'project.menu': { projectId: string }
  /**
   * What fixes an item the module said needs the person (`AttentionFix.action` names the action by
   * its id), wherever the item is shown: the project it is about, and the item's id.
   */
  'attention.fix': { projectId?: string; item?: string }
}

export type ActionPlace = keyof ActionPlaces

/** Something to do at the place `P`. */
export interface UiActionAt<P extends ActionPlace> {
  place: P
  /** Which action this is among the module's own. */
  id: string
  /** Its label, a short verb phrase: "Add to queue". */
  label: string
  /** What it says while it runs: "Adding…". The label with a spinner otherwise. */
  busyLabel?: string
  /** What it says once done: "Queued". The label with a check mark otherwise. */
  doneLabel?: string
  icon?: UiIcon
  /** Its place among the place's actions, lower first; 50 when unsaid, ties by package name. */
  order?: number
  /** Do it, through the module's own commands or server; a batch stops at its first failure and says why. None for one that only opens a link or a dialog. */
  run?(host: UiHost, on: ActionPlaces[P]): Promise<UiActionResult>
  /** What of the place it is done on already: an action whose targets all are rests on its done label. */
  done?(host: UiHost, on: Omit<ActionPlaces[P], 'links'>): Promise<(link: UiLink) => boolean>
  /** Whether it is offered now, and how: offered as it is declared when unsaid. */
  offer?(host: UiHost, on: ActionPlaces[P]): UiOffer | undefined | Promise<UiOffer | undefined>
  /** What it opens when pressed, in place of running: a dialog of the module's own, told when it is done. */
  Dialog?: ComponentType<{ on: ActionPlaces[P]; onDone(result?: UiActionResult): void }>
}

/** Something to do at a place. */
export type UiAction = { [P in ActionPlace]: UiActionAt<P> }[ActionPlace]

/** What images a module keeps for a message (`composer.attachments`). A box draws an image past these bounds, or past `maxBytes`, smaller, as a PNG or else a JPEG: keep both. */
export interface UiImageBounds {
  /** The kinds it keeps, by media type. */
  types: readonly string[]
  /** Those kinds in words, for a file of another kind: "PNG, JPEG, GIF or WebP". */
  kinds: string
  /** The longest edge an image is kept at, in pixels. */
  maxEdge: number
}

/** The option places, by name: what an option there is. */
export interface OptionPlaces {
  /**
   * The Auto menu's levels: how far a run takes its work (the sentence each adds to the prompt is
   * agent-driver's, `PUBLISH_LINES`). The option's id is the level it picks (`RunOptions.publish`); a project is offered
   * it where `offered` says so (a pull request where the project is on the module's git host), and a session with no project
   * (`project` none) where its copies of repos may be.
   */
  'composer.auto': {
    label: string
    /** What the menu says under the label: what the agent does when it finishes. */
    description?: string
    offered?(project: UiProject | undefined): boolean
  }
  /**
   * The project picker's entries beside the registered projects: the repos on this computer that
   * are not projects yet, and the repos a module's accounts reach, which a pick adds as a project,
   * cloned as the account that reaches it (`account.access`). The picker leaves out a repo at an
   * address that is on this computer already.
   */
  'composer.where': {
    /** The heading the repos are listed under: "On GitHub". */
    label: string
    description?: string
    /** What the picker says while some of its repos are still being read: "Asking GitHub for repos…". */
    loadingWords?: string
    /**
     * The repos it offers now; `loading` while some are still being read, `unreached` in words when
     * an account could not be read, `hint` in words when the person can have more listed (an account to add).
     */
    repos(host: UiHost): Promise<{ repos: UiWhereRepo[]; loading?: boolean; unreached?: string; hint?: string }>
  }
  /**
   * The panel that makes a repository a project as it opens, with no question first: cloned to this
   * computer from its address, or taken as it is from its folder here, and added (the projects module's). The
   * Repos menu under a message box opens it for a repo only at an address, then copies the project's
   * folder into the session; the jump (⌘K) for a repo that is no project, then opens it. The first
   * module's.
   */
  'project.add': {
    Panel: ComponentType<UiAddProjectProps>
  }
  /**
   * Where the images, or the files of any other kind (a PDF, a Zip), a message goes with are kept:
   * what the message box's attach button, a drop and a paste take, a tile each in the box and in the
   * chat, and a run is handed by the names they are kept under (`RunInput.images`, `RunInput.files`:
   * a file's is `<sha256>/<file name>`). The first module's that keeps images (`images`), and the
   * first's that keeps files; with none of a kind, a box takes none of it.
   */
  'composer.attachments': {
    /** It keeps images, and these alone; unsaid, files of any kind. */
    images?: UiImageBounds
    /** The most bytes one is kept at. */
    maxBytes: number
    /** The most of them one message goes with. */
    perMessage: number
    /** Keep `file`, its bytes and its media type as `data` has them: the name a message names it by, or why it was not kept, in words. */
    keep(host: UiHost, file: { name: string; data: Blob }): Promise<{ ok: true; name: string } | { ok: false; error: string }>
    /** Where the page loads the one kept under `name`. */
    src(name: string): string
  }
  /**
   * Entries of the message box's `/` menu and its Commands menu, each putting its text in the box:
   * a project's commands (skills'), the prompts a person saved (saved-prompts').
   */
  'composer.menu': {
    /** The entries it offers now in the project `projectId`, or in a session with no project where the module is on there, in the order the menus list them. */
    list(host: UiHost, projectId: string): Promise<UiMenuEntry[]>
    /** Delete one of them, by its id: each of the module's entries then has the press. */
    remove?(host: UiHost, projectId: string, id: string): Promise<UiActionResult>
    /** The panel that saves what the box holds as an entry: the first module's that has one, which the menus' "Save prompt…" opens. */
    Save?: ComponentType<UiPromptSaveProps>
  }
  /**
   * Where a reference in a session's chat leads: `#12`, the issue or pull request of that number at
   * the project's git host, which the project's address says (`project.remote`). The first module's
   * that links it; with none, `#12` stays text.
   */
  'chat.references': {
    /** The page of issue or pull request `number` of `project`; none for a project the module does not answer for. */
    issue(project: UiProject, number: number): string | undefined
  }
  /**
   * What the jump (⌘K, the rail's magnifier) finds of a module's, besides the pages, the projects
   * and the repos: a project's tickets, say. Listed under the module's heading, only for something
   * typed, unless they are `recent` too.
   */
  'jump.places': {
    /** The heading its results are listed under: "Tickets". */
    label: string
    /**
     * Its first five are listed before anything is typed too, under "Recent" and the heading ("Recent
     * sessions"), each with a short key, the sessions the person opened last ahead of the others; and
     * the details of a project list its newest there, by their `date`.
     */
    recent?: true
    /**
     * Its results in the projects `projectIds`: every one the module is on in, and, where it is on in
     * the sessions with no project, `session` for these. Asked as the page comes up and at each opening
     * of the jump, which shows those of the project picked, in this order where what is typed finds
     * them equally well.
     */
    list(host: UiHost, projectIds: readonly string[]): Promise<UiJumpResult[]>
  }
  /**
   * The cards a prompt shows as in the chat, the message the agent was sent: one card for each thing the prompt brought,
   * a comment or an entry of a list. Each module says which prompts are its own, and what each card says; the first
   * module's cards are shown, and with none the prompt shows as text. The chat asks for the prompts of automations: the
   * message that starts a session, goes on with one, or is handed to one at work.
   */
  'chat.promptCards': {
    /** `prompt` as cards; none when it is not a prompt the module shows as cards, or reads as none of them. */
    cards(prompt: UiPrompt): UiPromptCards | undefined
  }
}

/** A prompt, the message the agent was sent, which a module may show as cards (`chat.promptCards`). */
export interface UiPrompt {
  /** What the agent was sent: for an automation's, what its shell line printed, without the scheduler's opening sentence. */
  text: string
  /** The automation that sent it, when one did: its name, and the word after it when it has one (`triage quick`). */
  automation?: string
  /** It was longer than the prompt holds: `text` ends after a whole line, and misses the rest. */
  shortened?: true
}

/** A prompt as cards, as its module reads it ({@link OptionPlaces}' `chat.promptCards`). */
export interface UiPromptCards {
  /** Its cards, in the prompt's order. None is a prompt that shows nothing in the chat but the line under it, which says `did`. */
  cards: UiPromptCard[]
  /**
   * What the prompt's sender did, for a prompt with no card: the line under it says this after the sender's name, in place
   * of the command it ran (`reminded about a comment still owed`, read as "Scheduler reminded about a comment still owed").
   */
  did?: string
}

/** Where a card points, by a short name (`PR #12`, `a.ts:3`): its address, and what hovering it says (a file's whole path). */
export interface UiPromptCardPlace {
  label: string
  url?: string
  hint?: string
}

/** A line of a card, in Markdown, its links in it, with a mark before it: `danger` red, `warning` yellow; none without. */
export interface UiPromptCardLine {
  mark?: 'danger' | 'warning'
  text: string
}

/** One card of a prompt, as the chat draws it: every word of it the module's. */
export interface UiPromptCard {
  /** The mark before its heading: the module's own, or that of where the card comes from. */
  icon?: UiIcon
  /** A picture before its heading, by its address, drawn round in the mark's place: who the card is from. */
  image?: string
  /** Its small first line, as written: who did what (`@rom commented on`), or what the card is (`From the queue`). */
  heading: string
  /** Where it points, said after its heading: a link when it has an address. */
  place?: UiPromptCardPlace
  /** Its words, in Markdown: a comment's text, a title. A long one is cut short, with "Show more" under it. */
  body?: string
  /** Its marked lines, under its words: each thing it says is wrong, one a line (a check that failed, a conflict). */
  lines?: UiPromptCardLine[]
  /**
   * Its entries, each a text as a queue's entry is written, shown by what it names: a Markdown link at its start by the
   * link's text, a path into the project's files (`tickets/x.md`) by what the page that shows the file calls it, a link
   * to it; anything else as written.
   */
  entries?: string[]
  /** Its small last lines, as written, one a line: what there is besides (`2 more wait in the queue`). */
  note?: string
}

/**
 * One result of the jump ({@link OptionPlaces}' `jump.places`), every word of it the module's: its
 * row, and what the jump's details say of it while it is highlighted. Two results that open the same
 * place are listed once.
 */
export interface UiJumpResult {
  /** What it is called, and what is typed to find it first. */
  name: string
  /** What else finds it: a file's name, a branch, the whole of a prompt. */
  also?: string[]
  /** The project it is in, named on its row while no project is picked; `session` for a session with no project. */
  projectId: string
  /** The other projects it is listed in while one of them is picked, by id. */
  under?: string[]
  /** Where a press goes: a page of the module's in its project, by its segment and the segments after it (`tickets`, `[<file>]`), or a session's page, by the session's id. */
  opens: { page: string; path?: string[] } | { session: string }
  /** Its icon, where it has no `state`: its module's page's when unsaid. */
  icon?: UiIcon
  /** How the work it is stands: drawn as its mark, and said in its details. One that opens a session which waits on the person is drawn as it waits. */
  state?: UiJumpState
  /** A few words at its row's right: "#12". */
  note?: string
  /** A date of it, after what happened then: "Started", and when (ISO 8601). */
  date?: { label: string; at: string }
  /** What the details say of it, a line each: "Branch" and its name; `code` for one drawn as code is. */
  facts?: { label: string; text: string; code?: true }[]
  /** Its own words, under a heading, at the details' end: "Asked", and the prompt. */
  text?: { heading: string; body: string }
}

/** How a piece of work stands: its mark, as every list draws it, and its word ("done"). */
export interface UiJumpState {
  mark: UiWorkState
  word: string
}

/**
 * Where a piece of work stands, as the dashboard's one mark for it draws it (`StateCell`). `waiting`
 * waits on the person's answer; `unlanded` on their commit, push or merge; `landed` is done with a
 * pull request of it merged.
 */
export type UiWorkState = 'working' | 'waiting' | 'unlanded' | 'queued' | 'done' | 'landed' | 'failed' | 'stopped' | 'idle'

/** What the panel that makes a repository a project is given (`project.add`). */
export interface UiAddProjectProps {
  /** The repository's address, as `UiWhereRepo.address` names it, cloned and added as the panel opens; or, with `folder`, none. */
  address?: string
  /** The repository's folder on this computer, as `UiWhereRepo.folder` names it: added as it is. */
  folder?: string
  /** The control that opened it, given focus back when it closes. */
  opener: RefObject<HTMLElement | null>
  /** It is a project now: its folder on this computer. The dashboard's list may not have it yet. */
  onAdded: (path: string) => void
  /** The person closed it, or the dashboard's list has the project added. */
  onClose: () => void
}

/** A repository the project picker offers to add as a project: a folder on this computer, or an address it is cloned from. */
export interface UiWhereRepo {
  /** Its address, as `ProjectRef.remote` names a repository (`github.com/me/shop`): what a pick clones, with no `folder`. None for a folder whose repository has no remote. */
  address?: string
  /** Its folder on this computer, absolute: a pick adds it as it is, and nothing is cloned. */
  folder?: string
  /** Its name in the list: `me/shop`. */
  label: string
  /** Its description: what a search finds it by too. */
  detail?: string
  /** Only some can see it. */
  private?: true
  /** Why it is listed, said after its name: the account it is one of, or the owner the person named. */
  why?: string
  /** When it was last pushed to, ISO: the list shows the newest first. */
  pushedAt?: string
}

export type OptionPlace = keyof OptionPlaces

/** Something to pick in a shared menu. */
export type UiOption = { [P in OptionPlace]: { place: P; id: string; order?: number } & OptionPlaces[P] }[OptionPlace]

/** A question as its card asks it: what it asks, its options, and the id its answer names it by. */
export interface UiQuestion {
  id: string
  title: string
  options: readonly { id: string; label: string; detail?: string; default?: boolean }[]
  /** The option picked as the card opens, for a question with one pick. */
  recommended?: string
  /** Any number of options may be picked, those `default` checked as it opens. */
  multi?: boolean
  /** The questions the agent asked with this one, after it: the card asks them one after the other. */
  next?: readonly Omit<UiQuestion, 'id' | 'next'>[]
}

/** What a question's card is given: the question, the run that asks it, and how the chat it is in takes the answer. */
export interface UiQuestionProps {
  /** The project the run is in: where the card's answer is called. */
  projectId: string
  agentId: string
  question: UiQuestion
  /** The one question the keys answer: the number keys pick, ⌘ or Ctrl + Enter submits. */
  active?: boolean
  /** The question the page opened on: its pick takes the focus as it shows, where the screen is no phone's. */
  focused?: boolean
  /** Told what the answer said to the agent, so the chat can show it at once. */
  onSaid?: ((text: string) => void) | undefined
  /** Given the focus once the answer is taken, when it was in the card and the screen is no phone's: the message box. */
  focusNext?: (() => void) | undefined
  /**
   * Where the pick goes instead of the module's own answer: the picked option, or the checked
   * ones. With it the card offers the options alone: a session elsewhere takes no words of the
   * person's, nor a skip.
   */
  send?: ((pick: string | string[]) => Promise<unknown>) | undefined
}

/**
 * How a text in markdown is set (an agent's reply, a ticket, a file read as a page), as the
 * dashboard asks for it wherever it shows one.
 */
export interface UiMarkdownProps {
  text: string
  /**
   * `chat`, the default: a reply in the chat, each line of it its own. `compact`: a notch smaller,
   * at the density of a log. `document`: a file read as a page. `page`: a document inside a
   * dashboard page (a ticket, its plan), in the page's own type. `inline`: one line's marks only
   * (code, links), for a sentence in a box of its own.
   */
  look?: 'chat' | 'compact' | 'document' | 'page' | 'inline'
  /** The message is being written: each block of it comes in out of nothing as it starts. */
  fade?: boolean
  /**
   * The images the text names that this computer kept (an agent's `![chart](chart.png)`), each by its
   * address as the text wrote it, at the address the page loads it from: drawn as the images they are.
   */
  images?: Readonly<Record<string, string>>
  /** The text is what a person typed: an image in it reads as they wrote it, not drawn. */
  typed?: boolean
}

/** The kinds of content drawn from props of their own rather than from a text, by kind: what each one's `Render` is given. */
export interface RenderKinds {
  /** A question a run stopped on, asked in the chat under what the agent said. */
  question: UiQuestionProps
  /** A text in markdown, wherever the dashboard shows one: drawn as written where no module draws it. */
  markdown: UiMarkdownProps
}

export type RenderKind = keyof RenderKinds

/** The kinds {@link RenderKinds} names: a fenced block of one of these languages is code, and none of them. */
export const RENDER_KINDS: readonly RenderKind[] = ['question', 'markdown']

/** How a fenced block of one language looks (`mermaid`), its content the block's. */
export interface UiTextRender {
  kind: string
  /**
   * Its look; none for content the module shows elsewhere: the chat leaves a block of it out of a
   * message whose question it asks, the card under the message asking it (ask's question block),
   * and draws it as written anywhere else, so a block nothing came of is seen as it is.
   */
  Render?: ComponentType<{ content: string }>
}

/** How a kind of content looks: markdown, a mermaid block, a tool call, a question, a screen. */
export type UiRender = { [K in RenderKind]: { kind: K; Render: ComponentType<RenderKinds[K]> } }[RenderKind] | UiTextRender

/** The hooks a module's UI part fills, by name. */
export interface UiHooks {
  'ui.view'?: readonly UiView[]
  'ui.action'?: readonly UiAction[]
  'ui.option'?: readonly UiOption[]
  'ui.render'?: readonly UiRender[]
}

/** A module's UI part: what its package's `./dashboard` entry default-exports. */
export interface UiModuleDefinition {
  /** Its name, as its Node part's (`tickets`). */
  name: string
  hooks: UiHooks
}

/** Type a module's UI part: `export default defineUiModule({ ... })`. */
export function defineUiModule(definition: UiModuleDefinition): UiModuleDefinition {
  return definition
}
