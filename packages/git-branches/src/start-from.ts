import { defineSetting } from '@openagt/plugins'
import { isBranchName } from '@openagt/git'

/**
 * Where a project's sessions start their own branch, when it is not origin's default branch: the
 * branch the project's folder is on, whatever that is by then, one of origin's branches, by name,
 * or one of the folder's own branches, as committed there (never pushed, perhaps), by name.
 */
export type StartFrom = { kind: 'local' } | { kind: 'published'; branch: string } | { kind: 'branch'; branch: string }

/** The cap on the projects {@link START_FROM} keeps, so a hand-edited file cannot bloat. */
const START_FROM_LIMIT = 200

/**
 * git-branches': where every next session of a project started on this computer starts from, picked in
 * the row above the launcher's box, by the project's id; a project with none starts from origin's
 * default branch. A session whose options name a branch to start from (`GitBranchesOptions.base`)
 * starts there instead. A pick that is not one reads as none.
 */
export const START_FROM = defineSetting<Record<string, StartFrom>>({
  key: 'git-branches.startFrom',
  scope: 'computer',
  perPerson: true,
  default: {},
  parse: value => {
    if (!isMap(value)) return undefined
    const picks = Object.entries(value).flatMap(([id, pick]): [string, StartFrom][] => {
      if (id === '' || !isMap(pick)) return []
      if (pick['kind'] === 'local') return [[id, { kind: 'local' }]]
      if ((pick['kind'] === 'published' || pick['kind'] === 'branch') && isBranchName(pick['branch'])) return [[id, { kind: pick['kind'], branch: pick['branch'] }]]
      return []
    })
    return Object.fromEntries(picks.slice(0, START_FROM_LIMIT))
  },
})

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
