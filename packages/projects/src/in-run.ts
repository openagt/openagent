import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { type GitBranchesFacts, PROJECTS, type ProjectRef, type Settings } from '@openagt/hooks'
import type { GitRunner } from '@openagt/git'

// projects' part of a run, which sessions calls: the project's repository is there before anything is
// made of it, and the agent is told where the copies of the run's repos are. The repos the project adds
// beside its own are `beside.ts`'s.

/**
 * The project's folder holds its repository: a run makes its checkout of it next. A project added
 * by its address is cloned when it is added, behind the answer (`server.ts`): until the clone has
 * landed its folder is no repository, and the run says so rather than failing on a checkout.
 */
export async function repositoryHere({ dir, name }: Pick<ProjectRef, 'dir' | 'name'>, settings: Pick<Settings, 'get'>, git: GitRunner = nodeGitRunner()): Promise<void> {
  const top = (await git(['rev-parse', '--show-toplevel'], dir).catch(() => '')).trim()
  if (top) return
  const listed = (await settings.get(PROJECTS)).some(project => project.path === dir)
  throw new Error(listed ? `${name} is not cloned on this computer yet: start the run once its clone has landed in ${dir}.` : `${dir} holds no repository.`)
}

/**
 * What the agent is told of the repos the task is about, beside the project: the copies of the
 * run's repos made for this start (git-branches' facts), where each is and where it came from.
 */
export function copiesLine({ folder, branch, made }: NonNullable<GitBranchesFacts['copies']>): string {
  const copies = made.map(repo => `${join(folder, repo.name)} (copied from ${repo.from})`).join(', ')
  return `Context: this session has its own ${made.length === 1 ? 'copy of a repo' : 'copies of repos'}, on the branch ${branch}: ${copies}. Read and change ${made.length === 1 ? 'it' : 'them'} there, not in the folder${made.length === 1 ? '' : 's'} copied from.`
}
