import { isDesignFolder } from '../../src/design.js'

// The Designs page's addresses: `/designs`, the list; `/<project>/designs/<folder>`, a design of
// the project's folder; `/<project>/designs/session/<id>/<folder>`, one a session holds, in its
// checkout or on its branch, before it is merged.

export type DesignsRoute = { view: 'list' } | { view: 'design'; projectId: string; folder: string; session?: string } | { view: 'unknown' }

/** The page the address names. */
export function routeOf(projectId: string | null, path: readonly string[]): DesignsRoute {
  if (path.length === 0) return { view: 'list' }
  if (projectId === null) return { view: 'unknown' }
  if (path.length === 1 && isDesignFolder(path[0]!)) return { view: 'design', projectId, folder: path[0]! }
  if (path.length === 3 && path[0] === 'session' && /^[\w.-]+$/.test(path[1]!) && isDesignFolder(path[2]!)) return { view: 'design', projectId, folder: path[2]!, session: path[1]! }
  return { view: 'unknown' }
}

/** The path of a design's page, after `designs`. */
export function designPath(folder: string, session?: string): string[] {
  return session === undefined ? [folder] : ['session', session, folder]
}
