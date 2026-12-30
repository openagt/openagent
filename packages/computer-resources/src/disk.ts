import { readFile, stat, statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { sessionsHome } from '@openagt/local-data'

/** The disk the sessions work on. */
export interface Disk {
  /** Its size and what is free, in bytes. */
  total: number
  free: number
  /** What is read from it and written to it, in bytes a second; none where the system does not say. */
  reads?: number
  writes?: number
}

/** What was read and written since the computer started, in bytes, by the device `dev` of Linux's `/proc/diskstats`; none for one it does not list, as that of a btrfs or a network disk. */
export function movedIn(diskstats: string, dev: number): { read: number; written: number } | undefined {
  // The device's two numbers, as Linux packs them in one.
  const major = Math.floor(dev / 256) % 4096
  const minor = (dev % 256) + Math.floor(dev / 1_048_576) * 256
  for (const line of diskstats.split('\n')) {
    const fields = line.trim().split(/\s+/)
    // `major minor name reads merged sectors ms writes merged sectors …`: a sector is 512 bytes there, whatever the disk's.
    if (Number(fields[0]) === major && Number(fields[1]) === minor) return { read: Number(fields[5]) * 512, written: Number(fields[9]) * 512 }
  }
  return undefined
}

/** How long an answer stands: several pages ask together, and a rate needs some time to tell. */
const KEPT_MS = 4_000

/** Asks for the disk each time it is wanted; what it reads and writes, since it was asked before. */
export function diskReader(diskstats = '/proc/diskstats', now: () => number = Date.now): () => Promise<Disk | undefined> {
  let last: { at: number; moved: { read: number; written: number } | undefined; disk: Disk } | undefined
  const look = async (): Promise<Disk | undefined> => {
    // The sessions' home is made with the first session.
    const folder = await stat(sessionsHome()).then(() => sessionsHome(), () => homedir())
    const [room, { dev }, stats] = await Promise.all([statfs(folder), stat(folder), readFile(diskstats, 'utf8').catch(() => '')])
    const at = now()
    const moved = movedIn(stats, dev)
    const seconds = last ? (at - last.at) / 1000 : 0
    const rate = (now: number, before: number): number => Math.max(0, now - before) / seconds
    const disk: Disk = {
      total: room.blocks * room.bsize,
      // What this user may still write: the room kept for root is not theirs.
      free: room.bavail * room.bsize,
      ...(moved && last?.moved && seconds > 0 ? { reads: rate(moved.read, last.moved.read), writes: rate(moved.written, last.moved.written) } : {}),
    }
    last = { at, moved, disk }
    return disk
  }
  let asking: Promise<Disk | undefined> | undefined
  return () => {
    if (last !== undefined && now() - last.at < KEPT_MS) return Promise.resolve(last.disk)
    return (asking ??= look().catch(() => undefined).finally(() => (asking = undefined)))
  }
}
