import { isDesignFolder } from '../../src/design.js'

// The Designs page's addresses: `/designs`, the list; `/<project>/designs/<folder>`, a design of
// the project's.

export type DesignsRoute = { view: 'list' } | { view: 'design'; projectId: string; folder: string } | { view: 'unknown' }

/** The page the address names. */
export function routeOf(projectId: string | null, path: readonly string[]): DesignsRoute {
  if (path.length === 0) return { view: 'list' }
  if (projectId === null) return { view: 'unknown' }
  if (path.length === 1 && isDesignFolder(path[0]!)) return { view: 'design', projectId, folder: path[0]! }
  return { view: 'unknown' }
}

/** The path of a design's page, after `designs`. */
export function designPath(folder: string): string[] {
  return [folder]
}
