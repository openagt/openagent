import { execFile } from 'node:child_process'
import { mkdir, readdir, rm, rmdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { isSafeAgentId } from './branch-names.js'
import { SCRATCH_DIR } from './repo-names.js'
import { sessionFolder } from './sessions.js'

// A session's scratch folder: `tmp/` in its session's folder, beside its checkout and its copies
// of repos, never in either. Its agent's commands get it as their `TMPDIR`, so what they would
// have left loose in /tmp, where nobody sees it, is the session's: the Files pane shows it as
// Scratch, a project's card counts its disk, and it goes with the session's checkout.

/** The scratch folder of the session `id` in the sessions home `home`. */
export function scratchFolder(home: string, id: string): string {
  return join(sessionFolder(home, id), SCRATCH_DIR)
}

/** The session's scratch folder, made when it is not there: what its agent's `TMPDIR` names. */
export async function openScratch(home: string, id: string): Promise<string> {
  const path = scratchFolder(home, id)
  await mkdir(path, { recursive: true })
  return path
}

/**
 * The session's scratch folder gone: all of it (`all`, its checkout went, or the session was
 * deleted), or only while it holds nothing, so an empty one does not keep the session's folder.
 * Then the session's folder too, when that left it empty. Never throws; an id that is no run's
 * (`..`) names no folder.
 */
export async function dropScratch(home: string, id: string, all: boolean): Promise<void> {
  if (!isSafeAgentId(id)) return
  const path = scratchFolder(home, id)
  await (all ? rm(path, { recursive: true, force: true }) : rmdir(path)).catch(() => {})
  await rmdir(sessionFolder(home, id)).catch(() => {})
}

/** At most this many of a scratch folder's files are listed: a folder of a whole install would be a tree nobody reads. */
export const SCRATCH_LISTED = 2000

/** What a scratch folder holds: its files, by their paths in it, sorted, and the disk it takes. */
export interface Scratch {
  /** Its files, at most {@link SCRATCH_LISTED}; a link is not followed. */
  files: string[]
  /** The disk it takes, in bytes; absent when it could not be measured. */
  bytes?: number
}

/** What the scratch folder at `path` holds; nothing when it is not there or holds no file. */
export async function readScratch(path: string, use: DiskUse = diskKiB): Promise<Scratch | undefined> {
  const entries = await readdir(path, { recursive: true, withFileTypes: true }).catch(() => [])
  const files = entries
    .filter(entry => entry.isFile())
    .map(entry => relative(path, join(entry.parentPath, entry.name)))
    .sort()
  if (files.length === 0) return undefined
  const kib = await use([path])
  return { files: files.slice(0, SCRATCH_LISTED), ...(kib !== undefined ? { bytes: kib * 1024 } : {}) }
}

/** The disk the folders `paths` take together, in KiB as `du -skc` says it; a file linked twice counts once. */
export type DiskUse = (paths: readonly string[]) => Promise<number | undefined>

/** How long one `du` may take. */
const DU_TIMEOUT_MS = 30_000

export const diskKiB: DiskUse = paths =>
  new Promise(done => {
    execFile('du', ['-skc', '--', ...paths], { timeout: DU_TIMEOUT_MS }, (err, stdout) => {
      // `du` says a size and fails over a file it could not read, or a folder that is not there: the total stands. Cut short, it says none.
      if (err?.killed) return done(undefined)
      const total = String(stdout ?? '').trim().split('\n').pop() ?? ''
      const kib = Number.parseInt(total.split(/\s+/)[0] ?? '', 10)
      done(Number.isFinite(kib) ? kib : undefined)
    })
  })
