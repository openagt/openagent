import type { ProjectRef } from './project.js'

// Who works on an issue (#3003): a module that keeps work by the issue it is for names who does it,
// so a module that hears from the issue's tracker can hand what a maintainer writes there to the
// session that works on it, knowing nothing of how that work is kept.

/** An issue, by its address on its tracker, and who works on it: each a run's id or a branch, the one working on it now first. */
export interface IssueWorkers {
  issue: string
  workers: string[]
}

/** Who works on the issues of `project`, as the module keeps it: an issue nobody works on is left out. */
export type IssueWork = (args: { project: ProjectRef }) => Promise<readonly IssueWorkers[]>
