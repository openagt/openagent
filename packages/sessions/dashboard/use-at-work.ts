import { runsAgain, usePolled, type ReadState } from '@openagt/ui/module'
import { useRunsPace } from '@openagt/ui/module/sessions'
import type { ActiveAgent } from '../src/in-dashboard/at-work.js'
import { sessionsServer } from './parts/server.js'

export type { ActiveAgent } from '../src/in-dashboard/at-work.js'

/** Stable initial, so the poll does not churn on every render. */
const NONE: ActiveAgent[] = []

/** Every session at work on this computer, across the projects, and what is known of them. */
export function useAtWork(): { active: ActiveAgent[]; state: ReadState } {
  const { value, state } = usePolled<ActiveAgent[]>(() => sessionsServer.atWork({}), NONE, useRunsPace(5000), [], { remember: 'sessions:at-work', stored: true }, runsAgain(undefined))
  return { active: value, state }
}
