import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { BRANCHES_DIR, worktreeDirEntries } from '@openagt/git-branches'

/**
 * The disk a project's checkouts take (#2608): the sessions' checkouts under its `.branches`,
 * which stay, each with its `node_modules`, while they hold work not merged. Measured with one
 * `du` over the folder, so the files pnpm hard-links into each from its store are counted once: on
 * a machine with 67 checkouts it took a second. Kept {@link KEPT_MS}, and measured again behind
 * the answer once older.
 */

export interface Checkouts {
  /** How many checkouts the project has. */
  count: number
  /** The disk they take, in bytes; absent when it could not be measured (no `du`, or it took too long). */
  bytes?: number
}

/** How long a measure answers before it is taken again. */
export const KEPT_MS = 10 * 60_000

/** How long one `du` may take. */
const DU_TIMEOUT_MS = 30_000

/** The disk the folder `path` takes, in KiB as `du -sk` says it. */
export type DiskUse = (path: string) => Promise<number | undefined>

export const duKiB: DiskUse = path =>
  new Promise(done => {
    execFile('du', ['-sk', path], { timeout: DU_TIMEOUT_MS }, (_err, stdout) => {
      // `du` says a size and fails over a file it could not read: the size stands. Cut short, it says none.
      const kib = Number.parseInt(String(stdout ?? '').trim().split(/\s+/)[0] ?? '', 10)
      done(Number.isFinite(kib) ? kib : undefined)
    })
  })

const kept = new Map<string, { at: number; measure: Promise<Checkouts> }>()

async function measure(repo: string, use: DiskUse): Promise<Checkouts> {
  const entries = await worktreeDirEntries(repo)
  if (entries.length === 0) return { count: 0, bytes: 0 }
  const kib = await use(join(repo, BRANCHES_DIR))
  return { count: entries.length, ...(kib !== undefined ? { bytes: kib * 1024 } : {}) }
}

/**
 * The project's checkouts at `repo`, and the disk they take: the last measure while it is newer
 * than {@link KEPT_MS}; an older one at once too, with a new one taken behind it; the first one
 * waited for.
 */
export async function checkoutsOf(repo: string, use: DiskUse = duKiB, now = Date.now()): Promise<Checkouts> {
  const last = kept.get(repo)
  if (last !== undefined && now - last.at <= KEPT_MS) return last.measure
  const next = measure(repo, use)
  kept.set(repo, { at: now, measure: last === undefined ? next : next.catch(() => last.measure) })
  if (last === undefined) return next
  // An old measure answers while the new one is taken; one that failed is not kept.
  return last.measure
}

/** Forget every measure: for a test. */
export function forgetCheckouts(): void {
  kept.clear()
}
