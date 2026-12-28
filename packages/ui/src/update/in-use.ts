import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { sep } from 'node:path'
import { promisify } from 'node:util'

/**
 * Which updates' folders a process of this computer runs from. A session at work goes on through
 * an update (#3244), in the folder OpenAgent ran from when it was started: its process loads files
 * of it as it needs them, and its agent runs the commands in it.
 */

/** The command line of every process of this computer, one per line. */
export type Commands = () => Promise<string>

const listCommands: Commands = async () => (await promisify(execFile)('ps', ['-A', '-ww', '-o', 'args='], { maxBuffer: 64 * 1024 * 1024 })).stdout

/** Those of `folders` no process runs from: none when the processes cannot be listed, so that none in use is ever taken for unused. */
export async function unusedOf(folders: readonly string[], commands: Commands = listCommands): Promise<string[]> {
  if (folders.length === 0) return []
  const running = await commands().catch(() => undefined)
  if (running === undefined) return []
  // A process names its files by their real path, whatever links lead to the folder.
  const named = await Promise.all(folders.map(async folder => ({ folder, paths: [folder, await realpath(folder).catch(() => folder)] })))
  return named.filter(({ paths }) => !paths.some(path => running.includes(path + sep))).map(({ folder }) => folder)
}
