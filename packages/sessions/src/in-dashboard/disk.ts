import { stat, statfs } from 'node:fs/promises'
import type { Checkouts } from '../folder/checkouts-size.js'

/**
 * Whether a disk OpenAgent works on is almost full (#2608): each disk holding a project's folder or
 * the sessions home, read with one `statfs`. Nothing else reads it, so nothing would warn before a
 * session's install or build fails for want of room. A disk is low with under {@link LOW_SHARE} of
 * it free, or under {@link LOW_BYTES}; the warning names the disk space each project's checkouts take.
 */

/** Under this share of a disk free, it is almost full. */
export const LOW_SHARE = 0.1
/** Under this many bytes free, a disk is almost full, however large. */
export const LOW_BYTES = 5 * 1024 ** 3

/** A folder OpenAgent works in: a project's, by its name, or the sessions home (no name). */
export interface WorkFolder {
  path: string
  name?: string
}

/** A disk almost full, by the first folder found on it, with the checkouts of each project on it. */
export interface LowDisk {
  path: string
  totalBytes: number
  freeBytes: number
  /** Each project on it with checkouts, the largest first. */
  checkouts: { name: string; bytes: number }[]
}

export interface DiskDeps {
  /** The disk `path` is on, as an id; and its size and free room, in bytes. */
  device?: (path: string) => Promise<number>
  room?: (path: string) => Promise<{ total: number; free: number }>
  checkouts?: (path: string) => Promise<Checkouts>
}

const device = async (path: string): Promise<number> => (await stat(path)).dev

const room = async (path: string): Promise<{ total: number; free: number }> => {
  const fs = await statfs(path)
  // What this user may still write: the room kept for root is not theirs.
  return { total: fs.blocks * fs.bsize, free: fs.bavail * fs.bsize }
}

/** Whether a disk of `total` bytes with `free` left is almost full. */
export function isLow(total: number, free: number): boolean {
  return total > 0 && (free < total * LOW_SHARE || free < LOW_BYTES)
}

/** The disks of `folders` that are almost full, each once; a folder that cannot be read is left out. */
export async function lowDisks(folders: readonly WorkFolder[], deps: DiskDeps = {}): Promise<LowDisk[]> {
  const deviceOf = deps.device ?? device
  const roomOf = deps.room ?? room
  const byDisk = new Map<number, WorkFolder[]>()
  for (const folder of folders) {
    const disk = await deviceOf(folder.path).catch(() => undefined)
    if (disk === undefined) continue
    byDisk.set(disk, [...(byDisk.get(disk) ?? []), folder])
  }
  const low: LowDisk[] = []
  for (const on of byDisk.values()) {
    const space = await roomOf(on[0]!.path).catch(() => undefined)
    if (space === undefined || !isLow(space.total, space.free)) continue
    const measured = deps.checkouts
      ? await Promise.all(on.filter(folder => folder.name !== undefined).map(async folder => ({ name: folder.name!, bytes: (await deps.checkouts!(folder.path).catch(() => undefined))?.bytes ?? 0 })))
      : []
    low.push({ path: on[0]!.path, totalBytes: space.total, freeBytes: space.free, checkouts: measured.filter(one => one.bytes > 0).sort((a, b) => b.bytes - a.bytes) })
  }
  return low
}
