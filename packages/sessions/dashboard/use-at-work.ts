import { sessionsAgain, usePolled, type ReadState } from '@openagt/ui/module'
import { useSessionsPace } from '@openagt/ui/module/sessions'
import type { ActiveSession } from '../src/in-dashboard/at-work.js'
import { sessionsServer } from './parts/server.js'

export type { ActiveSession } from '../src/in-dashboard/at-work.js'

/** Stable initial, so the poll does not churn on every render. */
const NONE: ActiveSession[] = []

/** Every session at work on this computer, across the projects, and what is known of them. */
export function useAtWork(): { active: ActiveSession[]; state: ReadState } {
  const { value, state } = usePolled<ActiveSession[]>(() => sessionsServer.atWork({}), NONE, useSessionsPace(5000), [], { remember: 'sessions:at-work', stored: true }, sessionsAgain(undefined))
  return { active: value, state }
}
