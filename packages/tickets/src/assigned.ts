import { projectRoot } from '@openagt/git-branches'
import { agentsAssigned, type AssignedAgents } from '@openagt/github/plugin'
import { createPlugins, loadHandedDown, type ProjectRef } from '@openagt/plugins'
import { projectNameOf, repositoryAddress, type GitRunner } from '@openagt/git'
import { dataScopeAt, dataDir } from '@openagt/local-data'
import { projectId } from '@openagt/projects'
import { holdingRun } from './holding-run.js'

/** How {@link assignedAtWork} learns who is assigned, and whether one is at work: a test gives its own. */
export interface AssignedDeps {
  /** The agents the project's plugins assign to its issues (`issueAssignedAgents`). */
  assigned?: (project: ProjectRef) => Promise<readonly AssignedAgents[]>
  /** Whether `agent` is a run of the project, its data at `dataDir`, still at work. */
  atWork?: (dataDir: string, agent: string) => Promise<boolean>
}

/**
 * The issues of the project whose clone `cwd` is in that an agent at work is assigned to, as the project's plugins say
 * (`issueAssignedAgents`): Tickets names who holds or held each issue's ticket, github-auto-reply the run started for the
 * issue, before it writes any ticket (#2610). Each issue keeps those of its agents that are runs of the project still at
 * work; one that ended, or a branch, is none. Whoever keeps work by issue leaves these to them: the update-tickets check.
 */
export async function assignedAtWork(cwd: string, git: GitRunner, deps: AssignedDeps = {}): Promise<AssignedAgents[]> {
  const dir = await projectRoot(cwd, git)
  const remote = await repositoryAddress(dir, git)
  const project: ProjectRef = { id: projectId(dir), name: await projectNameOf(dir, git), dir, ...(remote !== undefined ? { remote } : {}) }
  const assigned = await (deps.assigned ?? askedOfPlugins)(project)
  if (assigned.length === 0) return []
  const data = await dataDir(await dataScopeAt(dir, git))
  const atWork = deps.atWork ?? (async (at: string, agent: string) => (await holdingRun(at, agent))?.ended === false)
  const found = await Promise.all(assigned.map(async ({ issue, agents }) => ({ issue, agents: (await Promise.all(agents.map(async agent => ((await atWork(data, agent)) ? [agent] : [])))).flat() })))
  return found.filter(({ agents }) => agents.length > 0)
}

/** What the plugins on in `project` answer, through the distribution handed down to this process: none outside OpenAgent. */
async function askedOfPlugins(project: ProjectRef): Promise<readonly AssignedAgents[]> {
  const modules = await loadHandedDown()
  return modules !== undefined ? agentsAssigned(createPlugins(modules), project) : []
}
