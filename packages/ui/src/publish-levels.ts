import type { Publish, WorksIn } from '@openagt/hooks'

/**
 * How far a run takes its work when its agent finishes, node-free so every surface shares
 * one copy: the registry's preference sanitizer, the daemon's Start and the dashboard bundle. How far a
 * project lets a run go is its run host's to say.
 * The levels are the run options' (`RunOptions.publish`); the Auto menu draws the ones the modules
 * offer (`composer.auto`) after "Off", the pick that hands the run no level: nothing is added to
 * the person's message then, and whether the agent commits is its own, by the skills in its
 * checkout. Until a person picks, a run on a branch of its own commits its work and pushes nothing:
 * what leaves the machine is the person's to ask for. One that works in the project's own folder
 * leaves its changes uncommitted there, beside the person's.
 */

/** A level: commit the work, and from there push the branch, open its pull request, or open it set to merge once its checks pass. */
export type PublishLevel = Publish

/** What the Auto menu can pick, in its order: nothing, then each level, each going further than the one before. Spelled here, not imported: the dashboard's bundle takes no value from the hooks' Node entry. */
export const PUBLISH_PICKS = ['nothing', 'commit', 'branch', 'pr', 'merge'] as const satisfies readonly ('nothing' | Publish)[]

/** A pick of the Auto menu. */
export type PublishPick = (typeof PUBLISH_PICKS)[number]

export function isPublishPick(value: unknown): value is PublishPick {
  return (PUBLISH_PICKS as readonly unknown[]).includes(value)
}

/** Whether a pick publishes: it pushes a branch, which has to be the run's own, never the one the person has out. */
export function publishes(pick: PublishPick | undefined): boolean {
  return pick === 'branch' || pick === 'pr' || pick === 'merge'
}

/**
 * The pick a run starts at where it works. On a branch of its own: the one saved, Commit until a
 * person saves one, which pushes nothing. In the project's own folder: Off, unless Commit was
 * picked, since what publishes takes a branch.
 */
export function pickWhere(saved: PublishPick | undefined, place: WorksIn): PublishPick {
  if (place === 'folder') return saved === 'commit' ? 'commit' : 'nothing'
  return saved ?? 'commit'
}

/**
 * The pick in force among the picks `offered`, for a run that works in `place` ({@link pickWhere}).
 * One that is not offered falls back to the furthest offered short of it.
 */
export function pickIn(saved: PublishPick | undefined, offered: readonly PublishPick[], place: WorksIn = 'branch'): PublishPick {
  const wanted = pickWhere(saved, place)
  if (offered.includes(wanted)) return wanted
  const reach = PUBLISH_PICKS.indexOf(wanted)
  return [...offered].reverse().find(pick => PUBLISH_PICKS.indexOf(pick) <= reach) ?? 'nothing'
}

/** The level a pick hands the run; none for Off. */
export function publishLevelOf(pick: PublishPick): PublishLevel | undefined {
  return pick === 'nothing' ? undefined : pick
}

/** Each pick by the name the session box's "When it finishes" gives it: what a session's log says it was set to. */
export const PUBLISH_PICK_LABELS: Readonly<Record<PublishPick, string>> = {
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
