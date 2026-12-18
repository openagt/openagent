import { useCallback, useRef, useState } from 'react'
import { useModuleHost, usePolled } from '@openagt/ui/module'
import { server, type WarningsRead } from './calls.js'

/** How often the warnings are asked again. */
const WARNINGS_MS = 15_000

/**
 * What agents can reach of the person's on this computer: one read for the page and the red bar,
 * so the bar goes with the line it was raised by. `null` until first read; kept in this browser, so
 * a page opened again has its bar from its first frame. `look` is "Check again": every check is
 * made anew, `looking` while it is.
 */
export function useWarnings(): { read: WarningsRead | null; looking: boolean; look: () => Promise<void> } {
  const host = useModuleHost()
  const again = useRef(false)
  const [looking, setLooking] = useState(false)
  const load = (): Promise<WarningsRead> => {
    const asked = again.current
    again.current = false
    return server(host).warnings(asked ? { again: true } : {})
  }
  const { value, reload } = usePolled<WarningsRead | null>(load, null, WARNINGS_MS, [host], { remember: 'secure:warnings', stored: true })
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
