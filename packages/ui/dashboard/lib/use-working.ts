import type { ActiveAgent, Overview } from '../../src/index.js'
import { onOverview } from '../rpc/reads.js'
import { usePolled, type ReadState } from './use-async.js'
import { runsAgain, useRunsPace } from './runs-changed.js'

// Is an agent working right now (#875)? Cross-project on purpose: the mark answers "is the AI
// working for you", which is not "is it working on the project you happen to have selected" —
// an agent left going in another project still means it is working for you.
//
// `onOverview` is the read that answers this (#437, `active` = every running agent across the
// registry), one small read: the shell's for the mark and the tab icon, and `sessions`' for the
// Overview's "At work". Remembered under one name, both asking at once is one call.

/** Stable initial, so the poll does not churn on every render. */
const IDLE: Overview = { active: [], recent: [] }

/** Every agent going right now, across the projects, and what is known of it. */
export function useActiveAgents(): { active: ActiveAgent[]; state: ReadState } {
  const { value, state } = usePolled<Overview>(onOverview, IDLE, useRunsPace(5000), [], { remember: 'overview', stored: true }, runsAgain(undefined))
  return { active: value.active, state }
}
