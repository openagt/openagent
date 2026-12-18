import { useCallback, useRef, useState } from 'react'
import type { ComputerWarnings } from '../../src/dashboard-rpc/warnings.js'
import { onWarnings } from '../rpc/warnings.js'
import { usePolled } from './use-async.js'

export type { ComputerWarnings } from '../../src/dashboard-rpc/warnings.js'

/** How often the warnings are asked again. */
const WARNINGS_MS = 15_000

/**
 * What agents can reach of the person's on this computer (`app.warnings`): one read for the whole
 * page, so the red bar goes with the line it was raised by. `null` until first read; kept in this
 * browser, so a page opened again has its bar from its first frame. `look` is "Check again": every
 * check is made anew, `looking` while it is.
 */
export function useWarnings(): { read: ComputerWarnings | null; looking: boolean; look: () => Promise<void> } {
  const again = useRef(false)
  const [looking, setLooking] = useState(false)
  const load = (): Promise<ComputerWarnings> => {
    const asked = again.current
    again.current = false
    return asked ? onWarnings(true) : onWarnings()
  }
  const { value, reload } = usePolled<ComputerWarnings | null>(load, null, WARNINGS_MS, [], { remember: 'warnings', stored: true })
  const look = useCallback(async () => {
    again.current = true
    setLooking(true)
    try {
      await reload()
    } finally {
      setLooking(false)
    }
  }, [reload])
  return { read: value, looking, look }
}
