import { useState } from 'react'

// How far back the Members card counts, as its dropdown offers it: kept in this browser.

export interface Timespan {
  id: string
  label: string
  /** How many days back; none for every session there is. */
  days?: number
}

const MONTH: Timespan = { id: 'month', label: '1 month', days: 30 }

/** The timespans, as the dropdown lists them. */
export const TIMESPANS: readonly Timespan[] = [{ id: 'week', label: '1 week', days: 7 }, MONTH, { id: 'quarter', label: '3 months', days: 90 }, { id: 'all', label: 'All time' }]

const KEY = 'oa.members-timespan'

function kept(): Timespan {
  try {
    return TIMESPANS.find(({ id }) => id === localStorage.getItem(KEY)) ?? MONTH
  } catch {
    return MONTH
  }
}

/** The timespan picked last in this browser, a month before any pick, and picking another by its id. */
export function useTimespan(): [Timespan, (id: string) => void] {
  const [timespan, setTimespan] = useState(kept)
  const pick = (id: string) => {
    setTimespan(TIMESPANS.find(one => one.id === id) ?? MONTH)
    try {
      localStorage.setItem(KEY, id)
    } catch {
      // Kept for this visit only.
    }
  }
  return [timespan, pick]
}
