/** A pull request, as a run's facts name it. */
export interface PullRequest {
  number: number
  url: string
}

/** How a pull request stands: a draft is open, and not asking for review yet. */
export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed'

/** The lines a pull request adds and takes out, as its git host counts its diff: its own `+N −N`. */
export interface PullRequestDiff {
  additions: number
  deletions: number
}

/**
 * How one check of a pull request's last commit stands: still to start, going, or ended, passed,
 * failed (a cancelled or timed-out one too: it is no word that the work is good) or skipped (a
 * skipped or neutral one, which GitHub's merge box counts as passing).
 */
export type PullRequestCheckState = 'waiting' | 'running' | 'passed' | 'failed' | 'skipped'

/** One check of a pull request's last commit, as its git host lists it: its name, how it stands, when it started and ended, and its page. */
export interface PullRequestCheck {
  name: string
  state: PullRequestCheckState
  startedAt?: string
  endedAt?: string
  /** Its page at the git host: a job's log, for a GitHub Actions check. */
  url?: string
}

/** What a module read of a pull request at its git host: the lists mark a run's request by it. */
export interface PullRequestRead {
  url: string
  state: PullRequestState
  /** Its title, which the jump finds the run by. */
  title?: string
  /** The branch it is from: a branch with an open request is published, and waits on no push. */
  branch?: string
  /** Its number, as its git host names it. */
  number?: number
  /** The lines it adds and takes out, as its git host counts its diff. */
  additions?: number
  deletions?: number
  /** The checks of its last commit, as its git host last listed them: none listed, none run. Read for open requests only. */
  checks?: PullRequestCheck[]
  /** The branch it goes into, when it conflicts with it: GitHub cannot merge it. Said with its checks, in the same read; unsaid with them, it does not conflict. */
  conflictsWith?: string
  /**
   * The run whose work it is, by its id, where the module that read it knows: a request a working
   * run opened, which its record names only once the run ends. The lists of runs mark it on the
   * run's row from then on: its page, its Changes and its row in the sidebar show it at once.
   */
  run?: string
  /** The run's copy of another repository it is from, by the copy's name, for a request of the run's that is a copy's (`run`): one of its `copyPrs`, not the project's. */
  repo?: string
}

/** A session, as far as its pull requests are read: how it stands, the branch its work is on, and the requests its record names. */
export interface SessionWithRequests {
  id: string
  status: string
  endedAt?: string
  branch?: string
  pr?: PullRequest
  /** The ones it opened before that one, oldest first. */
  earlierPrs?: PullRequest[]
  /** Its copies' of other repositories. */
  copyPrs?: CopyPullRequest[]
}

/** A pull request of one of a run's copies of other repositories, by the copy's name in the session's folder, and the copy's branch it is from where that was read. */
export interface CopyPullRequest extends PullRequest {
  repo: string
  branch?: string
}
