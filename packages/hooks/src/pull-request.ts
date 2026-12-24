import type { ProjectRef } from './project.js'

// A pull request merged (#3003): the module of its git host tells the others, so a module that
// keeps work a pull request closes closes it the moment it merges (Tickets: its tickets), knowing
// nothing of the git host, and the git host nothing of it.

/** A pull request that merged, as its git host says it: its number, its address, and its body. */
export interface MergedPullRequest {
  number: number
  url: string
  body?: string
}

/** What a module is told as a pull request of `project` merged. */
export interface PullRequestMergedArgs {
  project: ProjectRef
  pullRequest: MergedPullRequest
  /** Whether run `run` opened it, where the run's own record does not say it yet: its git host knows it from what the run noted. */
  openedBy(run: string): Promise<boolean>
}

/** What a module does as a pull request merged: closes what it closes. Answers what it closed, each by its name (a ticket by its file). */
export type PullRequestMerged = (args: PullRequestMergedArgs) => Promise<readonly string[]>
