import type { CopyPullRequest, PullRequest } from './pull-request.js'

// A session's work on a git host: how far it takes it, which account it works as, and the pull requests it opened. The
// module of the git host reads the options and says the facts, through its part of a session (`SessionPlugin`).

/** How far a session takes its work when its agent finishes: a commit, its branch pushed, its pull request, or the request set to merge once its checks pass. */
export const PUBLISH_LEVELS = ['commit', 'branch', 'pr', 'merge'] as const
export type Publish = (typeof PUBLISH_LEVELS)[number]

export function isPublish(value: unknown): value is Publish {
  return (PUBLISH_LEVELS as readonly unknown[]).includes(value)
}

/** The git host's slice: the account the session works as, and the branch its pull request goes into. */
export interface GitHostOptions {
  /** One of OpenAgent's own accounts there, by its login; the first OpenAgent has when absent. */
  account?: string
  /**
   * The thread there whose call started the session, by its address: its `account` is the one that
   * call works as, which may be another teammate's (Rom's `@suleimansh-agent` works as
   * suleimansh-agent), as no pick of the person's may.
   */
  calledOn?: string
  /** The branch the session's pull request goes into; the repository's default branch when absent. */
  prBase?: string
}

/** The git host's facts: the session's pull request, and the ones it opened before it. */
export interface GitHostFacts {
  /** The login of the account the session works as, kept on its record: a resume goes on as it. */
  account?: string
  /** The pull request the session's branch has. */
  pr?: PullRequest
  /** The requests the session opened before that one, once it has had any. */
  earlierPrs?: PullRequest[]
  /** The requests of its copies of other repositories: every one it opened, each copy's oldest first (#2577). */
  copyPrs?: CopyPullRequest[]
}
