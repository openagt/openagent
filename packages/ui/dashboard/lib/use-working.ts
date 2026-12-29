import { useMemo } from 'react'
import { onWorking } from '../rpc/reads.js'
import { usePolled } from './use-async.js'
import { runsAgain, useRunsPace } from './runs-changed.js'

// Where something works right now (#875), as the modules say it (`ui.working`): the mark, the tab icon
// and the rail's projects show it. Cross-project on purpose: the mark answers "is the AI working for
// you", which is not "is it working on the project you happen to have selected".

/** Stable initial, so the poll does not churn on every render. */
const NOWHERE: string[] = []

/** The projects something works in now, by id. */
export function useWorkingIn(): ReadonlySet<string> {
  const { value } = usePolled<string[]>(onWorking, NOWHERE, useRunsPace(5000), [], { remember: 'working', stored: true }, runsAgain(undefined))
  return useMemo(() => new Set(value), [value])
}
