import { resolve } from 'node:path'
import type { ProjectRef } from '@openagt/plugins'
import type { SessionMeta } from './row.js'

/** A project a session with no project is listed under, by its id and name. */
export interface ProjectUnder {
  id: string
  name: string
}

/** Two folders, as a repo's copy and a project name them: the same once each is made absolute and loses a trailing separator. */
const sameFolder = (a: string, b: string): boolean => resolve(a) === resolve(b)

/**
 * The projects a session with no project is listed under: each one it has a copy of (a repo
 * ticked in Context, or a project its agent brought in itself), found by the folder the copy was
 * made from. Such a session shows in each one's lists as well as in its own; it opens on its own
 * page all the same.
 */
export function projectsUnder(session: Pick<SessionMeta, 'options'> | undefined, projects: readonly Pick<ProjectRef, 'id' | 'name' | 'dir'>[]): ProjectUnder[] {
  const repos = session?.options?.['git-branches']?.repos
  if (!repos || repos.length === 0) return []
  return projects.filter(project => repos.some(repo => sameFolder(repo.from, project.dir))).map(project => ({ id: project.id, name: project.name }))
}

/** The sessions with no project, each with the projects it is listed under ({@link projectsUnder}) on its row. */
export function withProjectsUnder(sessions: readonly SessionMeta[], projects: readonly Pick<ProjectRef, 'id' | 'name' | 'dir'>[]): SessionMeta[] {
  return sessions.map(session => {
    const under = projectsUnder(session, projects)
    return under.length > 0 ? { ...session, under } : session
  })
}
