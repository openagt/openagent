import { PROFILES } from '../profiles-setting.js'
import type { SessionOptions } from '../session-options.js'
import { profileOptions } from '../profile-options.js'
import type { Settings } from '@openagt/plugins'
import type { WorksIn } from '../folder/branches-options.js'
import type { RpcHost } from '@openagt/ui/rpc'
import { takesBranch, type PublishPick } from './publish-levels.js'

/** Where the session a launcher's picks start would work. */
export interface WorkPlace {
  place: WorksIn
  /** Why the session gets a branch of its own whatever is picked, in words for the person: the project's folder is not offered then. */
  why?: string
}

/**
 * Where a session a person starts from the dashboard on this computer works (#2963): in the
 * project's own folder, as a coding agent they start there themselves would, unless "When it
 * finishes" is at Commit or further (`publish`: the session's pick, else its profile's), which takes a branch of its own,
 * or the session takes one. A Start that names the place (`GitBranchesOptions.worksIn`) has it. The one answer behind the launcher's picks and the Start. What starts
 * elsewhere (the scheduler, a call on the git host, a command line) names no place, and gets a
 * branch: it runs unattended, several at once.
 *
 * Nothing to say, and a branch, for a session several people's computer runs (Team mode): the
 * project's folder there is nobody's own.
 */
export async function worksInOf(options: SessionOptions, publish: PublishPick | undefined, { settings, caller }: Pick<RpcHost, 'settings' | 'caller'>): Promise<WorkPlace | undefined> {
  if (caller !== undefined) return undefined
  const branches = options['git-branches'] ?? {}
  if (branches.base !== undefined || branches.branch !== undefined) return { place: 'branch', why: '“Project’s folder” isn’t available because you picked a branch.' }
  if (await leavesSkillsOut(options, settings)) return { place: 'branch', why: '“Project’s folder” isn’t available because some of the project’s skills are left out.' }
  return { place: branches.worksIn ?? (takesBranch(publish) ? 'branch' : 'folder') }
}

/** Whether the session goes without some of the project's own skills, by its own pick or its profile's: they are taken out of a checkout, never out of the person's folder. */
async function leavesSkillsOut(options: SessionOptions, settings: Pick<Settings, 'get'>): Promise<boolean> {
  const own = options.skills?.project
  if (own !== undefined) return own !== 'all'
  const kept = profileOptions(await settings.get(PROFILES).catch(() => []), options.profiles?.profile).skills?.project
  return kept !== undefined && kept !== 'all'
}
