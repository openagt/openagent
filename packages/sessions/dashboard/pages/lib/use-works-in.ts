import type { SessionOptions } from '../../../src/session-options.js'
import { nextSessionAgain, usePolled } from '@openagt/ui/module'
import type { PublishPick } from '../../../src/in-dashboard/publish-levels.js'
import type { StartPlace } from '../../../src/in-dashboard/server.js'
import { projectSessions } from '../../parts/server.js'

/** How often it is asked again: whether another session is at work in the folder changes by itself. */
const EVERY_MS = 15_000

/**
 * Where a session started on these picks would work, as the start itself decides it from
 * them ("When it finishes" among them). `undefined` until read; `null` where there is nothing to say
 * of it, and for no project.
 */
export function useWorksIn(projectId: string | null, options: SessionOptions, publish: PublishPick | undefined): StartPlace | null | undefined {
  const key = JSON.stringify([projectId, options['git-branches'] ?? null, options.skills ?? null, options.profiles ?? null, publish ?? null])
  const { value: read } = usePolled<StartPlace | null | undefined>(projectId !== null ? () => projectSessions.worksIn(projectId, { options, ...(publish !== undefined ? { publish } : {}) }).catch(() => null) : null, undefined, EVERY_MS, [key], { remember: `works-in:${key}` }, nextSessionAgain)
  return projectId === null ? null : read
}
