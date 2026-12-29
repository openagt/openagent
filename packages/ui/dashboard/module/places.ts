// The UI hooks (#2394): what a module's UI part fills, each at one of the dashboard's places, as
// `@openagt/ui/module` (`./index.ts`) offers them. A module's UI part is an entry of its package of
// its own (`./dashboard`), which the dashboard loads in the browser; its Node part's hooks are
// `./module`'s, so a session's process never loads React.
// Four hooks, each taking a place: a component at a place (`ui.view`), something to do at one
// (`ui.action`), something to pick in a shared menu (`ui.option`), and how a kind of content looks
// (`ui.render`). Each place's props are typed here, so a new place needs no new hook. A fifth has no
// place: the pages of sessions (`ui.sessions`), which one module has.
// A package whose own UI has places for the others declares them itself, in the lists of places here
// (`ViewPlaces`, `ActionPlaces`, `OptionPlaces`): `declare module '@openagt/ui/module' { interface ViewPlaces { … } }`,
// as `@openagt/sessions-ui/parts` does, and draws them with `useViewsAt`, `useOffers` and `useOptionsAt`.
import type { ComponentType, RefObject } from 'react'
import type { RunOptions } from '@openagt/sessions'
import type { WorksIn } from '@openagt/git-branches'
import type { ModuleHost } from './index.js'
import type { UiSessions } from './session-pages.js'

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
 * The Settings entry about one project, `projects-ui`'s: its name, its logo and its repos.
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
         * Settings' Updates row by the module's notes that are an `update` (`ui.attention`). A module
         * of this computer's alone.
         */
        in: typeof UPDATES_SETTINGS
        /**
         * Whether everything it lists is known to be at its newest version: the Updates row says all
         * is up to date only once every part does. Asked in the background as the page loads, every
         * ten minutes, and as an update comes or goes: keep the answer where finding it out is slow.
         */
        upToDate(host: ModuleHost): Promise<boolean>
      }
  )

/** What an entry of Settings, or a part of one, is given: the projects whose settings it shows and saves. */
export interface UiSettingsProps {
  /** The project the entry is drawn for, a project's page's tab: its one project; for an entry of the person's or the computer's, and for a part, the projects that have its package. */
  projects: UiProject[]
  /** A page inside the entry to open, by what the entry knows it as. */
  item?: string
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
 * render: a module's own icon, or a logo's text. With a `share`, a ring stands in the icon's place,
 * filled as far as what is left: of the account a run takes (#2674).
 */
export interface UiSaidEntry {
  words: string
  logo?: string
  icon?: UiIcon
  /** How much of what the entry names is used, 0-100: what is left is drawn as a ring instead of the icon. */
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
  /** In the launcher: where the run these picks start would work, once read (its "When it finishes" decides it); none where it is not known (no project). */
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
      names?(host: ModuleHost, projectId: string, paths: string[]): Promise<Record<string, UiFileName>>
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
  /**
   * The projects' rail's "Add a project" press, at the top of its projects: the repos that could
   * be one, as the launcher offers them, made a project on a pick (`projects-ui`'s). The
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
  /** Its label, a short verb phrase: "Publish branch". */
  label: string
  /** What it says while it runs: "Publishing…". The label with a spinner otherwise. */
  busyLabel?: string
  icon?: UiIcon
  /** Its place among the place's actions, lower first; 50 when unsaid, ties by package name. */
  order?: number
  /** Do it, through the module's own commands or server. None for one that only opens a link or a dialog. */
  run?(host: ModuleHost, on: ActionPlaces[P]): Promise<UiActionResult>
  /** Whether it is offered now, and how: offered as it is declared when unsaid. */
  offer?(host: ModuleHost, on: ActionPlaces[P]): UiOffer | undefined | Promise<UiOffer | undefined>
  /** What it opens when pressed, in place of running: a dialog of the module's own, told when it is done. */
  Dialog?: ComponentType<{ on: ActionPlaces[P]; onDone(result?: UiActionResult): void }>
}

/** Something to do at a place. */
export type UiAction = { [P in ActionPlace]: UiActionAt<P> }[ActionPlace]

/** The option places, by name: what an option there is. */
export interface OptionPlaces {
  /**
   * The Auto menu's levels: how far a run takes its work (the sentence each adds to the prompt is
   * sessions', `PUBLISH_LINES`). The option's id is the level it picks (`RunOptions.publish`); a project is offered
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
   * cloned as the account that reaches it. The picker leaves out a repo at an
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
    repos(host: ModuleHost): Promise<{ repos: UiWhereRepo[]; loading?: boolean; unreached?: string; hint?: string }>
  }
  /**
   * The panel that makes a repository a project as it opens, with no question first: cloned to this
   * computer from its address, or taken as it is from its folder here, and added (`projects-ui`'s). The
   * Repos menu under a message box opens it for a repo only at an address, then copies the project's
   * folder into the session; the jump (⌘K) for a repo that is no project, then opens it. The first
   * module's.
   */
  'project.add': {
    Panel: ComponentType<UiAddProjectProps>
  }
  /**
   * Entries of the message box's `/` menu and its Commands menu, each putting its text in the box:
   * a project's commands (skills'), the prompts a person saved (saved-prompts').
   */
  'composer.menu': {
    /** The entries it offers now in the project `projectId`, or in a session with no project where the module is on there, in the order the menus list them. */
    list(host: ModuleHost, projectId: string): Promise<UiMenuEntry[]>
    /** Delete one of them, by its id: each of the module's entries then has the press. */
    remove?(host: ModuleHost, projectId: string, id: string): Promise<UiActionResult>
    /** The panel that saves what the box holds as an entry: the first module's that has one, which the menus' "Save prompt…" opens. */
    Save?: ComponentType<UiPromptSaveProps>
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
    list(host: ModuleHost, projectIds: readonly string[]): Promise<UiJumpResult[]>
  }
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
   * person's.
   */
  send?: ((pick: string | string[]) => Promise<unknown>) | undefined
  /**
   * The question is answered: its card stays in the chat as it was, to read only. What the agent was
   * told of each question, in their order, none for one left unanswered; or `message`, where the
   * person sent a message instead of an answer.
   */
  answered?: readonly (string | undefined)[] | 'message' | undefined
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
  /** The pages of sessions: `@openagt/sessions-ui` has them. */
  'ui.sessions'?: UiSessions
}

/** A module's UI part: what its package's `./dashboard` entry default-exports. */
export interface UiModuleDefinition {
  /** Its name, as its Node part's (`tickets`). */
  name: string
  hooks: UiHooks
}

/** Types a module's UI part: `export default defineUiModule({ name, hooks: { … } })`. */
export function defineUiModule(definition: UiModuleDefinition): UiModuleDefinition {
  return definition
}
