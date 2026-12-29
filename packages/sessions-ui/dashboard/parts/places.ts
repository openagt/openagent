// The places of a session's page that other modules fill, beside the dashboard's own (`@openagt/ui/module`): each
// is declared in the dashboard's lists of places, so a module fills it with the same hooks (`ui.view`, `ui.action`).
import type { PullRequest, PullRequestCheck, PullRequestDiff, PullRequestState } from '@openagt/sessions'
import type { UiRunProps } from '@openagt/ui/module'

declare module '@openagt/ui/module' {
  interface ViewPlaces {
    /** A part of a run's page, where `at` says, among the module parts there by `order`. */
    'chat.part': { entry: { id: string; at: UiChatPartAt; order?: number }; props: UiChatPartProps }
    /**
     * The mark of a pull request's checks, right after its number, in the session's Changes rows (`WorkRow`) and the labels under its message box: github's, a ring that fills as they end,
     * then passed or failed, with each check in its hover. None while the request has no checks.
     */
    'pr.checks': { entry: { id: string }; props: UiPrChecksProps }
  }
  interface ActionPlaces {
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
