import type { RunOptions } from '@openagt/hooks'
import { nextRunAgain, onWorksIn, usePolled, type PublishPick, type WorkPlace } from '@openagt/ui/module'

/** How often it is asked again: whether another session is at work in the folder changes by itself. */
const EVERY_MS = 15_000

/**
 * Where a session started on these picks would work, as the daemon that starts it decides it from
 * them ("When it finishes" among them). `undefined` until read; `null` where there is nothing to say
 * of it, and for no project.
 */
export function useWorksIn(projectId: string | null, options: RunOptions, publish: PublishPick | undefined): WorkPlace | null | undefined {
  const key = JSON.stringify([projectId, options['git-branches'] ?? null, options.skills ?? null, options.profiles ?? null, publish ?? null])
  const { value: read } = usePolled<WorkPlace | null | undefined>(projectId !== null ? () => onWorksIn(projectId, options, publish).catch(() => null) : null, undefined, EVERY_MS, [key], { remember: `works-in:${key}` }, nextRunAgain)
  return projectId === null ? null : read
}
