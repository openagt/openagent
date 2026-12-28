// `@openagt/github/plugin`: the hooks a plugin hears of pull requests with, and says who works on an
// issue with (#3194). It imports nothing of github's own, so a plugin's module stays quick to load.
import { defineHook, type Hooks, type ProjectRef } from '@openagt/hooks'

/** A pull request that merged, as GitHub says it: its number, its address, and its body. */
export interface MergedPullRequest {
  number: number
  url: string
  body?: string
}

/** What a plugin is told as a pull request of `project` merged. */
export interface PullRequestMergedArgs {
  project: ProjectRef
  pullRequest: MergedPullRequest
  /** Whether run `run` opened it, where the run's own record does not say it yet: github knows it from what the run noted. */
  openedBy(run: string): Promise<boolean>
}

/** What a plugin does as a pull request merged: closes what it closes. Answers what it closed, each by its name (a ticket by its file). */
export type PullRequestMerged = (args: PullRequestMergedArgs) => Promise<readonly string[]>

/**
 * What the plugin does as a pull request merged (#3003), an entry of its module's `adds`: a plugin that
 * keeps work a pull request closes closes it the moment it merges (Tickets: its tickets).
 */
export const pullRequestMerged = defineHook<PullRequestMerged>('pull request merged')

/** An issue, by its address on its tracker, and the agents assigned to it: each a run's id or a branch, the one working on it now first. */
export interface AssignedAgents {
  issue: string
  agents: string[]
}

/** The agents assigned to the issues of `project`, as the plugin keeps them: an issue with none is left out. */
export type IssueAssignedAgents = (args: { project: ProjectRef }) => Promise<readonly AssignedAgents[]>

/**
 * The agents the plugin assigns to issues (#3003), an entry of its module's `adds`: a plugin that keeps
 * work by the issue it is for names the agents that do it, so what a maintainer writes there is handed
 * to the session that works on it ({@link agentsAssigned}).
 */
export const issueAssignedAgents = defineHook<IssueAssignedAgents>('issue assigned agents')

/**
 * The agents assigned to each issue of `project`, as every plugin on there (`issueAssignedAgents`) answers:
 * an issue once, by its address in any case, its agents each once, in the distribution's order. One that
 * throws names nobody.
 */
export async function agentsAssigned(hooks: Hooks, project: ProjectRef): Promise<AssignedAgents[]> {
  const byIssue = new Map<string, AssignedAgents>()
  for (const { module, value: assigned } of await hooks.added(issueAssignedAgents, { project })) {
    try {
      for (const { issue, agents } of await assigned({ project })) {
        const kept = byIssue.get(issue.toLowerCase()) ?? { issue, agents: [] }
        byIssue.set(issue.toLowerCase(), { issue: kept.issue, agents: [...new Set([...kept.agents, ...agents])] })
      }
    } catch (error) {
      hooks.report(module, 'issue assigned agents', error)
    }
  }
  return [...byIssue.values()].filter(({ agents }) => agents.length > 0)
}
