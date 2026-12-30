import { anyOwner, type TeamCaller } from '@openagt/team'
import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'
import { measureAgain, readDisks, type Disk } from './disk.js'
import { readHistory, type CleanUp } from './history.js'
import { cleanNow, isCleaning } from './lifecycle.js'
import { DAYS_MOST, ENTIRE, ENTIRE_MONTHS, isPeriod, kindsOn, MONTHS_MOST, readKinds, REBUILDABLE, REBUILDABLE_DAYS, WHOLE, WHOLE_MONTHS, type Kinds } from './settings.js'

// cleanup's server part (`@openagt/ui/rpc`): what its Settings entry reads and does, in no project, since the disk is
// this computer's. What a caller sends is checked here, whatever its type says: it comes from a page.

export type { Disk } from './disk.js'
export type { CleanUp } from './history.js'

/** What a press answered: done, or why not, in words. */
export type Pressed = { ok: true } | { ok: false; error: string }

/** What is deleted, and after how long. */
export interface Periods extends Kinds {
  rebuildableDays: number
  wholeMonths: number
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
  /** On a machine shared by a team, why this person may change nothing here. */
  refused?: string
}

/** On a machine shared by a team, only its owners say what is deleted. */
const refusal = (caller: TeamCaller | undefined): string | undefined => (caller && !caller.owner ? `Only ${anyOwner(caller.owners)} changes this.` : undefined)

export const state = read(async (host: RpcComputerHost, _input: object): Promise<CleanupRead> => {
  const [kinds, rebuildableDays, wholeMonths, entireMonths, { last }, disks] = await Promise.all([
    readKinds(host.settings),
    host.settings.get(REBUILDABLE_DAYS),
    host.settings.get(WHOLE_MONTHS),
    host.settings.get(ENTIRE_MONTHS),
    readHistory(),
    host.projects().then(readDisks),
  ])
  const refused = refusal(host.caller)
  return { ...kinds, rebuildableDays, wholeMonths, entireMonths, cleaning: isCleaning(), ...disks, ...(last !== undefined ? { last } : {}), ...(refused !== undefined ? { refused } : {}) }
})

/** Save what is deleted, and after how long: each of them that is given. A kind switched off takes those after it along ({@link kindsOn}), saved too, so none comes back on by itself. */
export const save = act(async (host: RpcComputerHost, { rebuildable, rebuildableDays, whole, wholeMonths, entire, entireMonths }: Partial<Periods>): Promise<Pressed> => {
  const refused = refusal(host.caller)
  if (refused !== undefined) return { ok: false, error: refused }
  if (rebuildableDays !== undefined && !isPeriod(rebuildableDays, DAYS_MOST)) return { ok: false, error: `Say a whole number of days, from 1 to ${DAYS_MOST}.` }
  if ([wholeMonths, entireMonths].some(months => months !== undefined && !isPeriod(months, MONTHS_MOST))) return { ok: false, error: `Say a whole number of months, from 1 to ${MONTHS_MOST}.` }
  const were = await readKinds(host.settings)
  const said = (kind: boolean | undefined, was: boolean): boolean => (kind === undefined ? was : kind === true)
  const kinds = kindsOn({ rebuildable: said(rebuildable, were.rebuildable), whole: said(whole, were.whole), entire: said(entire, were.entire) })
  if ((whole === true && !kinds.whole) || (entire === true && !kinds.entire)) return { ok: false, error: 'Switch on the one above it first.' }
  if (rebuildableDays !== undefined) await host.settings.set(REBUILDABLE_DAYS, rebuildableDays)
  if (wholeMonths !== undefined) await host.settings.set(WHOLE_MONTHS, wholeMonths)
  if (entireMonths !== undefined) await host.settings.set(ENTIRE_MONTHS, entireMonths)
  await host.settings.set(REBUILDABLE, kinds.rebuildable)
  await host.settings.set(WHOLE, kinds.whole)
  await host.settings.set(ENTIRE, kinds.entire)
  return { ok: true }
})

/** Clean up now: answered as it begins, and followed by reading the state again. */
export const start = act(async (host: RpcComputerHost, _input: object): Promise<Pressed> => {
  const refused = refusal(host.caller)
  if (refused !== undefined) return { ok: false, error: refused }
  void cleanNow({ settings: host.settings, plugins: host.plugins, projects: () => host.projects() }).then(measureAgain)
  return { ok: true }
})
