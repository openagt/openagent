// `@openagt/github/plugin`: what a plugin hears of pull requests with, and says who works on an
// issue with (#3194). It imports nothing of github's own, so a plugin's module stays quick to load.
import type { Plugins, ProjectRef } from '@openagt/plugins'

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
  /** Whether session `session` opened it, where the session's own record does not say it yet: github knows it from what the session noted. */
  openedBy(session: string): Promise<boolean>
}

/** What a plugin does as a pull request merged: closes what it closes. Answers what it closed, each by its name (a ticket by its file). */
export type PullRequestMerged = (args: PullRequestMergedArgs) => Promise<readonly string[]>

/** An issue, by its address on its tracker, and the agents assigned to it: each a session's id or a branch, the one working on it now first. */
export interface AssignedSessions {
  issue: string
  agents: string[]
}

/** The agents assigned to the issues of `project`, as the plugin keeps them: an issue with none is left out. */
export type IssueAssignedSessions = (args: { project: ProjectRef }) => Promise<readonly AssignedSessions[]>

/** The functions a plugin gives github (#3220): `defineModule<GithubPlugin>({ ..., github: { pullRequestMerged } })`. */
export interface GithubPlugin {
  github: {
    /** What it does as a pull request merged (#3003): a plugin that keeps work a pull request closes closes it the moment it merges (Tickets: its tickets). */
    pullRequestMerged?: PullRequestMerged
    /**
     * The agents it assigns to issues (#3003): a plugin that keeps work by the issue it is for names the
     * agents that do it, so what a maintainer writes there is handed to the session that works on it
     * ({@link sessionsAssigned}).
     */
    issueAssignedSessions?: IssueAssignedSessions
  }
}

/**
 * The agents assigned to each issue of `project`, as every plugin on there (`issueAssignedSessions`) answers:
 * an issue once, by its address in any case, its agents each once, in the distribution's order. One that
 * throws names nobody.
 */
export async function sessionsAssigned(plugins: Plugins, project: ProjectRef): Promise<AssignedSessions[]> {
  const byIssue = new Map<string, AssignedSessions>()
  for (const module of await plugins.on<GithubPlugin>(project)) {
    try {
      for (const { issue, agents } of (await module.github?.issueAssignedSessions?.({ project })) ?? []) {
        const kept = byIssue.get(issue.toLowerCase()) ?? { issue, agents: [] }
        byIssue.set(issue.toLowerCase(), { issue: kept.issue, agents: [...new Set([...kept.agents, ...agents])] })
      }
    } catch (error) {
      plugins.report(module.name, 'github.issueAssignedSessions', error)
    }
  }
  return [...byIssue.values()].filter(({ agents }) => agents.length > 0)
}
