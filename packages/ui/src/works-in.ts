import { PICKED_PROFILE, PROFILES, profileOf, WORKS_IN, type RunOptions, type Settings, type WorksIn } from '@openagt/hooks'
import type { UiWorksIn } from '@openagt/hooks/ui'
import { publishes, type PublishPick } from './publish-levels.js'
import { currentCaller } from './team/caller.js'

/**
 * Where a session a person starts from the dashboard on this computer works (#2963): in the
 * project's own folder, as a coding agent they start there themselves would, unless they picked a
 * branch of its own, or the session takes one. The one answer behind the launcher's row and the
 * Start. What starts elsewhere (the scheduler, a call on the git host, a command line) names no
 * place, and gets a branch: it runs unattended, several at once.
 *
 * Nothing to say, and a branch, for a session several people's machine runs (Team mode): the
 * project's folder there is nobody's own.
 */
export async function worksInOf(projectId: string, options: RunOptions, publish: PublishPick | undefined, settings: Pick<Settings, 'get'>): Promise<UiWorksIn | undefined> {
  if (currentCaller() !== undefined) return undefined
  const branches = options['git-branches'] ?? {}
  if (branches.base !== undefined || branches.branch !== undefined) return { place: 'branch' }
  if (await leavesSkillsOut(options, settings)) return { place: 'branch', why: 'Leaving out some of the project’s skills takes a branch of its own.' }
  const picked: WorksIn | undefined = branches.worksIn ?? (await settings.get(WORKS_IN).catch((): Record<string, WorksIn> => ({})))[projectId]
  return { place: picked ?? (publishes(publish) ? 'branch' : 'folder') }
}

/** Whether the session goes without some of the project's own skills, by its own pick or its profile's: they are taken out of a checkout, never out of the person's folder. */
async function leavesSkillsOut(options: RunOptions, settings: Pick<Settings, 'get'>): Promise<boolean> {
  const own = options.skills?.project
  if (own !== undefined) return own !== 'all'
  const [profiles, picked] = await Promise.all([settings.get(PROFILES).catch(() => []), options.profiles?.profile ?? settings.get(PICKED_PROFILE).catch(() => undefined)])
  const kept = profileOf(profiles, picked).options.skills?.project
  return kept !== undefined && kept !== 'all'
}
