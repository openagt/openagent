import { join } from 'node:path'
import { stat } from 'node:fs/promises'
import { BRANCHES_DIR } from './branch-names.js'
import { diskKiB, leftScratches, scratchFolder, type DiskUse } from './scratch.js'
import { worktreeDirEntries } from './worktree.js'
import { sessionsHome } from '@openagt/local-data'

/**
 * The disk a project's checkouts take (#2608): the sessions' checkouts under its `.branches`,
 * which stay, each with its `node_modules`, while they hold work not merged, and each one's
 * session's scratch folder, which goes with it (`scratch.ts`), or after it while
 * something the session left running still uses it. Measured with one
 * `du` over them, so the files pnpm hard-links into each from its store are counted once: on a
 * machine with 67 checkouts it took a second. Kept {@link KEPT_MS}, and measured again behind
 * the answer once older.
 */

export interface Checkouts {
  /** How many checkouts the project has. */
  count: number
  /** The disk they take with their scratch folders, in bytes; absent when it could not be measured (no `du`, or it took too long). */
  bytes?: number
}

/** How long a measure answers before it is taken again. */
export const KEPT_MS = 10 * 60_000

const kept = new Map<string, { at: number; measure: Promise<Checkouts> }>()

async function measure(repo: string, use: DiskUse, home: string): Promise<Checkouts> {
  const [entries, left] = await Promise.all([worktreeDirEntries(repo), leftScratches(home, repo)])
  if (entries.length === 0 && left.length === 0) return { count: 0, bytes: 0 }
  const scratches = entries.map(entry => scratchFolder(home, entry.agentId))
  const there = await Promise.all(scratches.map(path => stat(path).then(found => found.isDirectory(), () => false)))
  const kib = await use([...(entries.length > 0 ? [join(repo, BRANCHES_DIR)] : []), ...scratches.filter((_, i) => there[i]), ...left])
  return { count: entries.length, ...(kib !== undefined ? { bytes: kib * 1024 } : {}) }
}

/**
 * The project's checkouts at `repo`, and the disk they take: the last measure while it is newer
 * than {@link KEPT_MS}; an older one at once too, with a new one taken behind it; the first one
 * waited for.
 */
export async function checkoutsOf(repo: string, use: DiskUse = diskKiB, now = Date.now(), home: string = sessionsHome()): Promise<Checkouts> {
  const last = kept.get(repo)
  if (last !== undefined && now - last.at <= KEPT_MS) return last.measure
  const next = measure(repo, use, home)
  kept.set(repo, { at: now, measure: last === undefined ? next : next.catch(() => last.measure) })
  if (last === undefined) return next
  // An old measure answers while the new one is taken; one that failed is not kept.
  return last.measure
}

/** Forget every measure: for a test. */
export function forgetCheckouts(): void {
  kept.clear()
}
