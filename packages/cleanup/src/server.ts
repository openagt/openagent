import { anyOwner, type TeamCaller } from '@openagt/team'
import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'
import { measureAgain, readDisks, type Disk } from './disk.js'
import { readHistory, type CleanUp } from './history.js'
import { cleanNow, failedCleanUp, isCleaning } from './lifecycle.js'
import { DAYS_MOST, ENTIRE, ENTIRE_MONTHS, isPeriod, MONTHS_MOST, REBUILDABLE, REBUILDABLE_DAYS, WHOLE, WHOLE_MONTHS, withLinked } from './settings.js'

// cleanup's server part (`@openagt/ui/rpc`): what its Settings entry reads and does, in no project, since the disk is
// this computer's. What a caller sends is checked here, whatever its type says: it comes from a page.

export type { Disk } from './disk.js'
export type { CleanUp } from './history.js'

/** What a press answered: done, or why not, in words. */
export type Pressed = { ok: true } | { ok: false; error: string }

/** What is deleted, and after how long. */
export interface Periods {
  rebuildable: boolean
  rebuildableDays: number
  whole: boolean
  wholeMonths: number
  entire: boolean
  entireMonths: number
}

/** What Settings › Cleanup reads. */
export interface CleanupRead extends Periods {
  /** A cleanup is under way. */
  cleaning: boolean
  /** The last one, also one that deleted nothing; none before the first. */
  last?: CleanUp
  /** The disks OpenAgent's folders are on: one, on most computers. */
  disks: Disk[]
  /** What OpenAgent uses of them is being measured. */
  measuring: boolean
  /** On a computer shared by a team, why this person may change nothing here. */
  refused?: string
}

/** On a computer shared by a team, only its owners say what is deleted. */
const refusal = (caller: TeamCaller | undefined): string | undefined => (caller && !caller.owner ? `Only ${anyOwner(caller.owners)} changes this.` : undefined)

export const state = read(async (host: RpcComputerHost, _input: object): Promise<CleanupRead> => {
  const [rebuildable, rebuildableDays, whole, wholeMonths, entire, entireMonths, history, disks] = await Promise.all([
    host.settings.get(REBUILDABLE),
    host.settings.get(REBUILDABLE_DAYS),
    host.settings.get(WHOLE),
    host.settings.get(WHOLE_MONTHS),
    host.settings.get(ENTIRE),
    host.settings.get(ENTIRE_MONTHS),
    readHistory(),
    host.projects().then(readDisks),
  ])
  const refused = refusal(host.caller)
  const last = failedCleanUp() ?? history.last
  return { rebuildable, rebuildableDays, whole, wholeMonths, entire, entireMonths, cleaning: isCleaning(), ...disks, ...(last !== undefined ? { last } : {}), ...(refused !== undefined ? { refused } : {}) }
})

/** Save what is deleted, and after how long: each of them that is given, and what goes along ({@link withLinked}). */
export const save = act(async (host: RpcComputerHost, change: Partial<Periods>): Promise<Pressed> => {
  const { rebuildable, rebuildableDays, whole, wholeMonths, entire, entireMonths } = withLinked(change)
  const refused = refusal(host.caller)
  if (refused !== undefined) return { ok: false, error: refused }
  if (rebuildableDays !== undefined && !isPeriod(rebuildableDays, DAYS_MOST)) return { ok: false, error: `Enter a whole number of days, from 1 to ${DAYS_MOST}.` }
  if ([wholeMonths, entireMonths].some(months => months !== undefined && !isPeriod(months, MONTHS_MOST))) return { ok: false, error: `Enter a whole number of months, from 1 to ${MONTHS_MOST}.` }
  if (rebuildableDays !== undefined) await host.settings.set(REBUILDABLE_DAYS, rebuildableDays)
  if (wholeMonths !== undefined) await host.settings.set(WHOLE_MONTHS, wholeMonths)
  if (entireMonths !== undefined) await host.settings.set(ENTIRE_MONTHS, entireMonths)
  if (rebuildable !== undefined) await host.settings.set(REBUILDABLE, rebuildable === true)
  if (whole !== undefined) await host.settings.set(WHOLE, whole === true)
  if (entire !== undefined) await host.settings.set(ENTIRE, entire === true)
  return { ok: true }
})

/** Clean up now: answered as it begins, and followed by reading the state again. */
export const start = act(async (host: RpcComputerHost, _input: object): Promise<Pressed> => {
  const refused = refusal(host.caller)
  if (refused !== undefined) return { ok: false, error: refused }
  void cleanNow({ settings: host.settings, plugins: host.plugins, projects: () => host.projects() }).then(measureAgain)
  return { ok: true }
})
