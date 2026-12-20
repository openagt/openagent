import { useCallback, useRef, useState } from 'react'
import { useModuleHost, usePolled } from '@openagt/ui/module'
import { server, type WarningsRead } from './calls.js'

/** How often the warnings are asked again. */
const WARNINGS_MS = 15_000

/** The red bar's, told when Settings › Safe looked again or switched Safe Mode: the bar comes and goes with it, not at its own next read. */
const bars = new Set<(change: number) => void>()
let changes = 0
function tellBars(): void {
  changes++
  for (const read of [...bars]) read(changes)
}

/**
 * What the red bar reads: with Safe Mode off, GitHub is not looked at for it. `null` until first
 * read; kept in this browser, so a page opened again has its bar from its first frame.
 */
export function useBarWarnings(): WarningsRead | null {
  const host = useModuleHost()
  return usePolled<WarningsRead | null>(() => server(host).warnings({}), null, WARNINGS_MS, [host], { remember: 'safe:bar', stored: true }, read => {
    bars.add(read)
    return () => void bars.delete(read)
  }).value
}

/**
 * What agents can reach of the person's on this computer, as Settings › Safe reads it while it is
 * open: looked at whether Safe Mode is on or off. `null` until first read. `look` is "Check again":
 * every check is made anew, `looking` while it is; `reload` reads what is known once more.
 */
export function useWarnings(): { read: WarningsRead | null; looking: boolean; look: () => Promise<void>; reload: () => Promise<void> } {
  const host = useModuleHost()
  const again = useRef(false)
  const [looking, setLooking] = useState(false)
  const load = (): Promise<WarningsRead> => {
    const asked = again.current
    again.current = false
    return server(host).warnings(asked ? { page: true, again: true } : { page: true })
  }
  const { value, reload: ask } = usePolled<WarningsRead | null>(load, null, WARNINGS_MS, [host], { remember: 'safe:warnings', stored: true })
  const reload = useCallback(async () => {
    await ask()
    tellBars()
  }, [ask])
  const look = useCallback(async () => {
    again.current = true
    setLooking(true)
    try {
      await reload()
    } finally {
      setLooking(false)
    }
  }, [reload])
  return { read: value, looking, look, reload }
}
