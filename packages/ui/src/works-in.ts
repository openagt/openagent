import { PICKED_PROFILE, PROFILES, profileOf, type RunOptions, type Settings, type WorksIn } from '@openagt/hooks'
import { takesBranch, type PublishPick } from './publish-levels.js'
import { currentCaller } from './team/caller.js'

/** Where the run a launcher's picks start would work. */
export interface WorkPlace {
  place: WorksIn
  /** Why the run gets a branch of its own whatever is picked, in words for the person: the project's folder is not offered then. */
  why?: string
  /** How many other sessions are at work in the project's folder now; absent for none. */
  others?: number
}

/**
 * Where a session a person starts from the dashboard on this computer works (#2963): in the
 * project's own folder, as a coding agent they start there themselves would, unless "When it
 * finishes" is at Commit or further (`publish`, the pick saved), which takes a branch of its own,
 * or the session takes one. A Start that names the place (`GitBranchesOptions.worksIn`) has it. The one answer behind the launcher's picks and the Start. What starts
 * elsewhere (the scheduler, a call on the git host, a command line) names no place, and gets a
 * branch: it runs unattended, several at once.
 *
 * Nothing to say, and a branch, for a session several people's machine runs (Team mode): the
 * project's folder there is nobody's own.
 */
export async function worksInOf(options: RunOptions, publish: PublishPick | undefined, settings: Pick<Settings, 'get'>): Promise<WorkPlace | undefined> {
  if (currentCaller() !== undefined) return undefined
  const branches = options['git-branches'] ?? {}
  if (branches.base !== undefined || branches.branch !== undefined) return { place: 'branch', why: 'Starting from a branch you picked takes a branch of its own.' }
  if (await leavesSkillsOut(options, settings)) return { place: 'branch', why: 'Leaving out some of the project’s skills takes a branch of its own.' }
  return { place: branches.worksIn ?? (takesBranch(publish) ? 'branch' : 'folder') }
}

/** Whether the session goes without some of the project's own skills, by its own pick or its profile's: they are taken out of a checkout, never out of the person's folder. */
async function leavesSkillsOut(options: RunOptions, settings: Pick<Settings, 'get'>): Promise<boolean> {
  const own = options.skills?.project
  if (own !== undefined) return own !== 'all'
  const [profiles, picked] = await Promise.all([settings.get(PROFILES).catch(() => []), options.profiles?.profile ?? settings.get(PICKED_PROFILE).catch(() => undefined)])
  const kept = profileOf(profiles, picked).options.skills?.project
  return kept !== undefined && kept !== 'all'
}
