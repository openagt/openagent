import { useEffect } from 'react'

/**
 * How soon `usage` is asked again after it answered with its last reading while a new one is taken
 * behind it (`reading`, `usageNow`): the new one, the CLIs' own, is in a few seconds.
 */
export const READING_AGAIN_MS = 2_000

/** Whether a `usage` answer says a newer reading is being taken. */
export function takingReading(usage: unknown): boolean {
  return typeof usage === 'object' && usage !== null && (usage as { reading?: unknown }).reading === true
}

/** Ask `usage` again soon while its answer says a newer reading is being taken, so it shows as soon as it is in. */
export function useReadingAgain(usage: unknown, reload: () => unknown): void {
  const taking = takingReading(usage)
  useEffect(() => {
    if (!taking) return
    const timer = setTimeout(() => void reload(), READING_AGAIN_MS)
    return () => clearTimeout(timer)
    // Each answer is a new value: one still taking asks again.
  }, [usage])
}
