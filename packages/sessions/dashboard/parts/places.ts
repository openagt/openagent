// The places of a session's page and of its message box that other modules fill, beside the dashboard's own
// (`@openagt/ui/module`): each is declared in the dashboard's lists of places, so a module fills it with the same
// hooks (`ui.view`, `ui.action`, `ui.option`).
import type { ComponentType } from 'react'
import type { WorksIn } from '@openagt/sessions/folder'
import type { PullRequest, PullRequestCheck, PullRequestDiff, PullRequestState } from '../../src/pull-request.js'
import type { RunOptions } from '../../src/run-options.js'
import type { ModuleHost, UiActionResult, UiIcon, UiProject } from '@openagt/ui/module'

declare module '@openagt/ui/module' {
  interface ViewPlaces {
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
    /** A part of a run's page, where `at` says, among the module parts there by `order`. */
    'chat.part': { entry: { id: string; at: UiChatPartAt; order?: number }; props: UiChatPartProps }
    /**
     * The mark of a pull request's checks, right after its number, in the session's Changes rows (`WorkRow`) and the labels under its message box: github's, a ring that fills as they end,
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
    /**
     * The coding agent accounts card's press that adds an account, beside its title, for a module that keeps accounts
     * beside each agent's own login (account-rotation's). With none, the card lists each agent's own login alone.
     */
    'accounts.add': { entry: { id: string }; props: UiAccountsAddProps }
    /**
     * The press that gives a coding agent an account: on the card's row of an agent with none, and in the window that
     * connects one (Connect a coding agent). With none, the row says the command a terminal logs the agent in with.
     */
    'accounts.connect': { entry: { id: string }; props: UiAccountConnectProps }
    /** What can be done with an account, in its open row on the card: its name (`name`), above the row's presses (`press`), beside the own login's Log out. */
    'accounts.account': { entry: { id: string; at: 'name' | 'press' }; props: UiAccountProps }
  }
  interface ActionPlaces {
    /** The menu of a session, under its name. */
    'chat.menu': { projectId: string; agentId: string }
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
  }
  interface OptionPlaces {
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
     * Where a reference in a session's chat leads: `#12`, the issue or pull request of that number at
     * the project's git host, which the project's address says (`project.remote`). The first module's
     * that links it; with none, `#12` stays text.
     */
    'chat.references': {
      /** The page of issue or pull request `number` of `project`; none for a project the module does not answer for. */
      issue(project: UiProject, number: number): string | undefined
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

/** Which part of a run's page a module draws. */
export type UiChatPartAt =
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
   * git-branches' copies of repos, each by the repository it is a copy of. Drawn with
   * `EnvironmentRow`.
   */
  | 'environment'
  /**
   * Parts of a session's Activity panel, after its background tasks and before its changes:
   * github-auto-reply's comments the run owes on GitHub. Each draws its own name over its rows,
   * with `ActivityPart` and `EnvironmentRow`, and nothing when it has nothing to say.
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

/** A prompt, the message the agent was sent, which a module may show as cards (`chat.promptCards`). */
export interface UiPrompt {
  /** What the agent was sent: for an automation's, what its shell line printed, without the scheduler's opening sentence. */
  text: string
  /** The automation that sent it, when one did: its name, and the word after it when it has one (`triage quick`). */
  automation?: string
  /** It was longer than the prompt holds: `text` ends after a whole line, and misses the rest. */
  shortened?: true
}

/** A prompt as cards, as its module reads it (`chat.promptCards`). */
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

/** What the press that adds an account is given (`accounts.add`): the card's agents, and what it tells the card. */
export interface UiAccountsAddProps {
  /** Each of the card's coding agents, by its list of accounts (`claude`, `codex`): whether its program is on this computer, and the names its accounts go by. */
  lists: readonly { list: string; installed: boolean; names: readonly string[] }[]
  /** The accounts may have changed: the card reads them again. */
  onChanged(): void
  /** What the card says under its accounts, such as why a sign-in nobody watched did not go through; none, nothing. */
  say(words: string | undefined): void
}

/** What the press that gives a coding agent an account is given (`accounts.connect`). */
export interface UiAccountConnectProps {
  /** The agent's list of accounts: `claude`, `codex`. */
  list: string
  /** It is the page's primary press. */
  primary?: boolean
  /** Its words, in place of the agent's mark and name: "Add account". */
  label?: string
  small?: boolean
  disabled?: boolean
  /** Its window is open from the start, with no press: what an item about the agent's login asks. */
  open?: true
  /** A sign-in ended: the agent's state may have changed. */
  onEnded(): void
  /** Its window closed with no sign-in ended (`open` only). */
  onClosed?(): void
}

/** An account on the card, as a module's presses in its open row see it (`accounts.account`). */
export interface UiCardAccount {
  /** What the commands know it by. */
  name: string
  /** What the card calls it. */
  shown: string
  /** The agent's own login, not one added beside it. */
  own: boolean
  /** An added one whose login is gone. */
  signedOut?: true
  /** On a machine shared by a team: whose it is, in words ("@brillout's"), whether it is the person's, and whether its owner shares it. */
  of?: string
  mine?: boolean
  shared?: true
}

/** What a module's part of an account's open row is given (`accounts.account`). */
export interface UiAccountProps {
  /** The agent's list of accounts: `claude`, `codex`. */
  list: string
  account: UiCardAccount
  /** A press of the card is under way. */
  busy: boolean
  /** A press of the part ended: the card reads the accounts again, and says `failed`, why it did not go through. */
  onChanged(failed?: string): void
}
