import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { folderName, nodeGitRunner, type GitBranchesFacts, type SessionProject } from '@openagt/git-branches'
import { PROJECTS } from './record.js'
import type { ProjectRef, Settings } from '@openagt/plugins'
import { projectNameOf, repositoryAddress, type GitRunner } from '@openagt/git'
import { projectLabels } from './project-labels.js'

// projects' part of a run, which sessions calls: the project's repository is there before anything is
// made of it, the agent is told where the copies of the run's repos are, and a session with no project may
// bring in the ones on this computer's list. The repos the project adds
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

/** The projects on this computer's list (`projects.list`), by the names the dashboard shows, which no two share, and their folders: the ones whose folder is here. */
export async function listedProjects(settings: Pick<Settings, 'get'>): Promise<SessionProject[]> {
  const records = await settings.get(PROJECTS).catch(() => [])
  const listed = await Promise.all(
    records.map(async ({ id, path, label }) => ({
      id,
      path,
      label,
      name: await projectNameOf(path).catch(() => folderName(path)),
      remote: await repositoryAddress(path).catch(() => undefined),
      here: await stat(path).then(s => s.isDirectory(), () => false),
    })),
  )
  // Of the whole list, as the dashboard works them out: a project whose folder is gone still has its name there.
  const labels = projectLabels(listed)
  return listed.flatMap(({ id, path, here }) => (here ? [{ name: labels.get(id)!, dir: path }] : []))
}
