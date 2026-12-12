import { isDesignFolder } from '../../src/design.js'

// The Designs page's addresses: `/designs`, the list; `/<project>/designs/<folder>`, a design of
// the project's; `/<project>/designs/<folder>/<comment>`, the design open on one of its comments.

export type DesignsRoute = { view: 'list' } | { view: 'design'; projectId: string; folder: string; comment?: string } | { view: 'unknown' }

/** The page the address names. */
export function routeOf(projectId: string | null, path: readonly string[]): DesignsRoute {
  if (path.length === 0) return { view: 'list' }
  if (projectId === null) return { view: 'unknown' }
  if (path.length === 1 && isDesignFolder(path[0]!)) return { view: 'design', projectId, folder: path[0]! }
  if (path.length === 2 && isDesignFolder(path[0]!) && /^[\w-]+$/.test(path[1]!)) return { view: 'design', projectId, folder: path[0]!, comment: path[1]! }
  return { view: 'unknown' }
}

/** The path of a design's page, after `designs`. */
export function designPath(folder: string): string[] {
  return [folder]
}

/** The path of a design's page open on one of its comments. */
export function commentPath(folder: string, comment: string): string[] {
  return [folder, comment]
}
