import { readdir, realpath, stat, statfs } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { personalFolder } from '@openagt/local-data'
import type { ProjectRef } from '@openagt/plugins'
import { BRANCHES_DIR } from '@openagt/sessions/folder'
import { sizesOf } from './commands.js'

// The disks OpenAgent's folders are on, for Cleanup's Settings entry (#3339): how large each is, how much of it is free,
// and how much of it OpenAgent uses. The first two are read at once; the last takes a walk through every session's
// folder, many seconds of it, so it is taken behind the answers and kept a while.

/** A disk that holds folders of OpenAgent's. */
export interface Disk {
  /** The first of these folders, which tells one disk from another. */
  path: string
  totalBytes: number
  /** What OpenAgent may still write: room kept for the system is not free. */
  freeBytes: number
  /** What these folders take; absent until measured, and where that cannot be (no `du`). */
  openagentBytes?: number
}

/**
 * OpenAgent's folders on this computer that are there, each where a link to it leads: its own, which all stand beside the
 * person's and begin with its name (`~/.openagent`, with the logs, `~/.openagent-sessions`, `~/.openagent-images`), and
 * its sessions' in each project.
 */
export async function openagentFolders(projects: readonly Pick<ProjectRef, 'dir'>[]): Promise<string[]> {
  const personal = personalFolder()
  const [home, name] = [dirname(personal), basename(personal)]
  const own = (await readdir(home).catch(() => [])).filter(one => one === name || one.startsWith(`${name}-`)).sort()
  const paths = [...own.map(one => join(home, one)), ...projects.map(project => join(project.dir, BRANCHES_DIR))]
  const there = await Promise.all(paths.map(path => realpath(path).then(real => [real], () => [])))
  return [...new Set(there.flat())]
}

/** The disks `folders` are on, each once, with what the folders on it take by `sizes`. */
export async function disksOf(folders: readonly string[], sizes?: ReadonlyMap<string, number>): Promise<Disk[]> {
  const byDevice = new Map<number, string[]>()
  for (const folder of folders) {
    const found = await stat(folder).catch(() => undefined)
    if (found !== undefined) byDevice.set(found.dev, [...(byDevice.get(found.dev) ?? []), folder])
  }
  const disks = [...byDevice.values()].map(async (on): Promise<Disk[]> => {
    const path = on[0]!
    const room = await statfs(path).catch(() => undefined)
    if (room === undefined) return []
    const openagent = sizes && { openagentBytes: on.reduce((sum, folder) => sum + (sizes.get(folder) ?? 0), 0) }
    return [{ path, totalBytes: room.blocks * room.bsize, freeBytes: room.bavail * room.bsize, ...openagent }]
  })
  return (await Promise.all(disks)).flat()
}

/** What each of `folders` takes; nothing where one could not be measured, since the sum would then say too little. */
export async function measure(folders: readonly string[]): Promise<Map<string, number> | undefined> {
  const sizes = await sizesOf(folders)
  return folders.every(folder => sizes.has(folder)) ? sizes : undefined
}

/** How long a measure answers before it is taken again. */
const KEPT_MS = 10 * 60_000

let measured: { at: number; sizes: Map<string, number> | undefined } | undefined
let measuring: Promise<void> | undefined

/** The disks OpenAgent's folders are on, by the last measure; `measuring` while a newer one is taken. */
export async function readDisks(projects: readonly Pick<ProjectRef, 'dir'>[]): Promise<{ disks: Disk[]; measuring: boolean }> {
  const folders = await openagentFolders(projects)
  if (measured === undefined || Date.now() - measured.at > KEPT_MS) {
    measuring ??= measure(folders)
      .then(sizes => void (measured = { at: Date.now(), sizes }))
      .finally(() => (measuring = undefined))
  }
  // As it stands now: a measure that ends while the disks are read is not in this answer.
  const underWay = measuring !== undefined
  return { disks: await disksOf(folders, measured?.sizes), measuring: underWay }
}

/** Have the next read measure again, such as after a cleanup; the last measure answers meanwhile. One under way began too soon: it ends first. */
export async function measureAgain(): Promise<void> {
  await measuring
  if (measured !== undefined) measured.at = 0
}
