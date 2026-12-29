// The places of a session's page, and of its usage card, that other modules fill, beside the dashboard's own
// (`@openagt/ui/module`): each is declared in the dashboard's lists of places, so a module fills it with the same
// hooks (`ui.view`, `ui.action`, `ui.option`).
import type { PullRequest, PullRequestCheck, PullRequestDiff, PullRequestState } from '@openagt/sessions'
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
    /**
     * A line on the bars of the Overview's usage card, with a handle that moves it: the same line on
     * every account, each on its own week, as many percentage points from the account's pace (how much
     * of its week is gone by now). The first module's.
     */
    'usage.line': {
      /** What the line marks, as the card says it before where it is: "Automations stop at" ("39% left on this account"). */
      label: string
      /** Where it is, in points from the pace, negative before it: read again every ten seconds. */
      read(host: ModuleHost): Promise<number>
      /** Move it: asked once the handle rests. */
      move(host: ModuleHost, points: number): Promise<UiActionResult>
      /** How many points either side of the pace the handle goes. */
      reach: number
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
