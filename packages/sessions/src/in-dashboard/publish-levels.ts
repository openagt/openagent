import type { Publish } from '../on-git-host.js'
import type { WorksIn } from '../folder/branches-options.js'

/**
 * "When it finishes": how far a session takes its work when its agent finishes, node-free so the
 * page and the server part share one copy. How far a project lets a session go is `engine/host.ts`'s
 * to say.
 * The levels are the session's options' (`SessionOptions.publish`); the Auto menu draws the ones the modules
 * offer (`composer.auto`) after "Off", the pick that hands the session no level: nothing is added to
 * the person's message then, and whether the agent commits is its own, by the skills in its
 * checkout. Until a person picks, a session on a branch of its own commits its work and pushes nothing:
 * what leaves the computer is the person's to ask for. One that works in the project's own folder
 * leaves its changes uncommitted there, beside the person's.
 */

/** A level: commit the work, and from there push the branch, open its pull request, or open it set to merge once its checks pass. */
export type PublishLevel = Publish

/**
 * What the Auto menu can pick, in its order: the project's folder, nothing, then each level, each going further than the
 * one before. `folder` works in the project's own folder and hands the session no level, where that is offered (a project's
 * session started from the dashboard on this computer); `nothing` is the same no level, on a branch of its own, where it
 * is not. Spelled here, not imported: the page's bundle takes no value from `@openagt/github`'s Node entry.
 */
export const PUBLISH_PICKS = ['folder', 'nothing', 'commit', 'branch', 'pr', 'merge'] as const satisfies readonly ('folder' | 'nothing' | Publish)[]

/** A pick of the Auto menu. */
export type PublishPick = (typeof PUBLISH_PICKS)[number]

export function isPublishPick(value: unknown): value is PublishPick {
  return (PUBLISH_PICKS as readonly unknown[]).includes(value)
}

/** Whether a pick publishes: it pushes a branch, which has to be the session's own, never the one the person has out. */
export function publishes(pick: PublishPick | undefined): boolean {
  return pick === 'branch' || pick === 'pr' || pick === 'merge'
}

/** Whether a pick takes a branch of its own: every level does, from Commit on; the project's folder and Off take none. */
export function takesBranch(pick: PublishPick | undefined): boolean {
  return pick !== undefined && pick !== 'folder' && pick !== 'nothing'
}

/**
 * The pick a session starts at where it works. In the project's own folder: the folder. On a branch of
 * its own: the session's pick, else its profile's, else Commit, which pushes nothing; Off for the
 * folder picked where the folder is not offered.
 */
export function pickWhere(picked: PublishPick | undefined, place: WorksIn): PublishPick {
  if (place === 'folder') return 'folder'
  return picked === 'folder' ? 'nothing' : (picked ?? 'commit')
}

/**
 * The pick in force among the picks `offered`, for a session that works in `place` ({@link pickWhere}).
 * One that is not offered falls back to the furthest offered short of it.
 */
export function pickIn(picked: PublishPick | undefined, offered: readonly PublishPick[], place: WorksIn = 'branch'): PublishPick {
  const wanted = pickWhere(picked, place)
  if (offered.includes(wanted)) return wanted
  const reach = PUBLISH_PICKS.indexOf(wanted)
  return [...offered].reverse().find(pick => PUBLISH_PICKS.indexOf(pick) <= reach) ?? 'nothing'
}

/** The level a pick hands the session; none for the project's folder and Off. */
export function publishLevelOf(pick: PublishPick): PublishLevel | undefined {
  return pick === 'folder' || pick === 'nothing' ? undefined : pick
}

/** Each pick by the name the session box's "When it finishes" gives it: what a session's log says it was set to. */
export const PUBLISH_PICK_LABELS: Readonly<Record<PublishPick, string>> = {
  folder: 'Project’s folder',
  nothing: 'Off',
  commit: 'Commit',
  branch: 'Publish branch',
  pr: 'Open PR',
  merge: 'Merge on green',
}

/** What a session's log says of a pick changed: the words before "by" and who. */
export function pickedAct(pick: PublishPick): string {
  return `“When it finishes” set to ${PUBLISH_PICK_LABELS[pick]}`
}
