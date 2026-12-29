import { stat } from 'node:fs/promises'
import type { SessionProject } from '@openagt/sessions/folder'
import { basename } from 'node:path'
import { projectLabels, PROJECTS, type ProjectRef, type Settings } from '@openagt/plugins'
import { nodeGitRunner, projectNameOf, repositoryAddress, type GitRunner } from '@openagt/git'

// projects' part of a session, which its module does before the session's folder is made (`beforeFolder` of
// `@openagt/sessions/plugin`): the project's repository is there, and a session with no project may bring in
// the projects on this computer's list. The repos the project adds beside its own are `beside.ts`'s.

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

/** The projects on this computer's list (`projects.list`), by the names the dashboard shows, which no two share, and their folders: the ones whose folder is here. */
export async function listedProjects(settings: Pick<Settings, 'get'>): Promise<SessionProject[]> {
  const records = await settings.get(PROJECTS).catch(() => [])
  const listed = await Promise.all(
    records.map(async ({ id, path, label }) => ({
      id,
      path,
      label,
      name: await projectNameOf(path).catch(() => basename(path)),
      remote: await repositoryAddress(path).catch(() => undefined),
      here: await stat(path).then(s => s.isDirectory(), () => false),
    })),
  )
  // Of the whole list, as the dashboard works them out: a project whose folder is gone still has its name there.
  const labels = projectLabels(listed)
  return listed.flatMap(({ id, path, here }) => (here ? [{ name: labels.get(id)!, dir: path }] : []))
}
