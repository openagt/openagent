import { useState } from 'react'
import type { RunOptions, WorksIn } from '@openagt/hooks'
import type { UiWorksIn } from '@openagt/hooks/ui'
import type { PublishPick } from '../../src/client.js'
import { onWorksIn, sendWorksIn } from '../rpc/projects.js'
import { nextRunAgain, tellNextRunPicked } from './next-run-picked.js'
import { usePolled } from './use-async.js'

/** How often it is asked again: whether another session is at work in the folder changes by itself. */
const EVERY_MS = 15_000

/**
 * Where a session started on these picks would work, as the daemon that starts it decides it, and
 * how the person picks it for the project's next ones. `undefined` until read; `null` where there
 * is nothing to say of it, and for no project.
 */
export function useWorksIn(projectId: string | null, options: RunOptions, publish: PublishPick | undefined): { worksIn: UiWorksIn | null | undefined; pickWorksIn: (place: WorksIn) => void } {
  // Read again once a pick is saved: the row reads what was saved.
  const [saved, setSaved] = useState(0)
  const key = JSON.stringify([projectId, options['git-branches'] ?? null, options.skills ?? null, options.profiles ?? null, publish ?? null])
  const { value: read } = usePolled<UiWorksIn | null | undefined>(projectId !== null ? () => onWorksIn(projectId, options, publish).catch(() => null) : null, undefined, EVERY_MS, [key, saved], { remember: `works-in:${key}` }, nextRunAgain)
  const pickWorksIn = (place: WorksIn) => {
    if (projectId === null) return
    void sendWorksIn(projectId, place)
      .catch(() => {})
      .then(() => {
        setSaved(n => n + 1)
        tellNextRunPicked()
      })
  }
  return { worksIn: projectId === null ? null : read, pickWorksIn }
}
