import type { ProjectRef } from './project.js'

// The agents assigned to an issue (#3003): a module that keeps work by the issue it is for names the
// agents that do it, so a module that hears from the issue's tracker can hand what a maintainer writes
// there to the session that works on it, knowing nothing of how that work is kept.

/** An issue, by its address on its tracker, and the agents assigned to it: each a run's id or a branch, the one working on it now first. */
export interface AssignedAgents {
  issue: string
  agents: string[]
}

/** The agents assigned to the issues of `project`, as the module keeps them: an issue with none is left out. */
export type IssueAssignedAgents = (args: { project: ProjectRef }) => Promise<readonly AssignedAgents[]>
