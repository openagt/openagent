import { statfs } from 'node:fs/promises'
import { availableParallelism, totalmem } from 'node:os'
import type { Room } from './size.js'

const GIB = 1024 ** 3

/** What this computer has, its disk where `folder` is, or is to be. */
export async function roomOf(folder: string): Promise<Room> {
  const disk = await statfs(folder)
  return { cpus: availableParallelism(), memory: Math.round(totalmem() / GIB), freeDisk: Math.floor((disk.bavail * disk.bsize) / GIB) }
}

