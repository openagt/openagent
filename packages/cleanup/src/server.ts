import { anyOwner, type TeamCaller } from '@openagt/team'
import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'
import { readHistory, type CleanUp } from './history.js'
import { cleanNow, isCleaning } from './lifecycle.js'
import { isWholeMonths, REBUILDABLE, WHOLE, WHOLE_MONTHS, WHOLE_MONTHS_LEAST, WHOLE_MONTHS_MOST } from './settings.js'

// cleanup's server part (`@openagt/ui/rpc`): what its Settings entry reads and does, in no project, since the disk is
// this computer's. What a caller sends is checked here, whatever its type says: it comes from a page.

export type { CleanedSession, CleanUp, FailedSession } from './history.js'

/** What a press answered: done, or why not, in words. */
export type Pressed = { ok: true } | { ok: false; error: string }

/** A clean-up as the page shows it: which sessions, only to who may change what is deleted, as a teammate's sessions are theirs. */
export interface ShownCleanUp extends Partial<Pick<CleanUp, 'sessions' | 'failed'>> {
  at: string
  /** The sessions it deleted something of. */
  count: number
  bytes: number
}

/** What Settings › Cleanup reads. */
export interface CleanupRead {
  rebuildable: boolean
  whole: boolean
  wholeMonths: number
  /** A clean-up is under way. */
  cleaning: boolean
  /** When the last one began, ISO, also one that deleted nothing; none before the first. */
  looked?: string
  /** The last ones that deleted something, the newest first. */
  cleanUps: ShownCleanUp[]
  /** On a machine shared by a team, why this person may change nothing here. */
  refused?: string
}

/** On a machine shared by a team, only its owners say what is deleted. */
const refusal = (caller: TeamCaller | undefined): string | undefined => (caller && !caller.owner ? `Only ${anyOwner(caller.owners)} changes this.` : undefined)

export const state = read(async (host: RpcComputerHost, _input: object): Promise<CleanupRead> => {
  const [rebuildable, whole, wholeMonths, { looked, cleanUps }] = await Promise.all([host.settings.get(REBUILDABLE), host.settings.get(WHOLE), host.settings.get(WHOLE_MONTHS), readHistory()])
  const refused = refusal(host.caller)
  return {
    rebuildable,
    whole,
    wholeMonths,
    cleaning: isCleaning(),
    ...(looked !== undefined ? { looked } : {}),
    cleanUps: cleanUps.map(({ at, sessions, failed }) => ({ at, count: sessions.length, bytes: sessions.reduce((all, one) => all + one.bytes, 0), ...(refused === undefined ? { sessions, failed } : {}) })),
    ...(refused !== undefined ? { refused } : {}),
  }
})

/** Save what is deleted: each of them that is given. */
export const save = act(async (host: RpcComputerHost, { rebuildable, whole, wholeMonths }: { rebuildable?: boolean; whole?: boolean; wholeMonths?: number }): Promise<Pressed> => {
  const refused = refusal(host.caller)
  if (refused !== undefined) return { ok: false, error: refused }
  if (wholeMonths !== undefined && !isWholeMonths(wholeMonths)) return { ok: false, error: `Say a whole number of months, from ${WHOLE_MONTHS_LEAST} to ${WHOLE_MONTHS_MOST}.` }
  if (wholeMonths !== undefined) await host.settings.set(WHOLE_MONTHS, wholeMonths)
  if (rebuildable !== undefined) await host.settings.set(REBUILDABLE, rebuildable === true)
  if (whole !== undefined) await host.settings.set(WHOLE, whole === true)
  return { ok: true }
})

/** Clean up now: answered as it begins, and followed by reading the state again. */
export const start = act(async (host: RpcComputerHost, _input: object): Promise<Pressed> => {
  const refused = refusal(host.caller)
  if (refused !== undefined) return { ok: false, error: refused }
  void cleanNow({ settings: host.settings, plugins: host.plugins, projects: () => host.projects() })
  return { ok: true }
})
