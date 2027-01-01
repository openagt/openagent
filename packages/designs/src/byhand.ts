import { readFile } from 'node:fs/promises'
import { DESIGN_FILE, isBoardFile } from './design.js'
import { designPath } from './read.js'
import { writeDesignFile } from './write.js'

// The boards of a design a person changed by hand since the agent last read them, or an undo of an
// answer did, kept beside the boards. The agent writes a board whole, from its own copy of it: so it is told which boards are
// no longer as it wrote them (in the next ask, and by `designs put`, which refuses to write over
// one), and reads them as they are now with `designs get`, which removes them from this list.
// The design's own `design.json` is on it once a person renamed, copied or deleted a board
// (`boards.ts`), or added, renamed, copied, moved or deleted a page (`pages.ts`): the agent's copy
// of the list of boards is no longer the design's.

/** The file of a design's folder that lists them: each board's file, and when it was last changed by hand. */
export const BY_HAND_FILE = 'by-hand.json'

async function read(data: string, folder: string): Promise<Record<string, string>> {
  const json = await readFile(designPath(data, folder, BY_HAND_FILE), 'utf8').catch(() => undefined)
  if (json === undefined) return {}
  try {
    const kept: unknown = JSON.parse(json)
    if (typeof kept !== 'object' || kept === null) return {}
    return Object.fromEntries(Object.entries(kept).filter((each): each is [string, string] => (isBoardFile(each[0]) || each[0] === DESIGN_FILE) && typeof each[1] === 'string'))
  } catch {
    return {}
  }
}

/** The boards changed by hand since the agent last read them, by their files, in order; and `design.json`, where a person changed which boards there are. */
export const boardsByHand = async (data: string, folder: string): Promise<string[]> => Object.keys(await read(data, folder)).sort()

/** Note that a board was changed by hand, now. */
export async function noteByHand(data: string, folder: string, file: string, now = new Date().toISOString()): Promise<void> {
  await writeDesignFile(data, folder, BY_HAND_FILE, `${JSON.stringify({ ...(await read(data, folder)), [file]: now }, null, 2)}\n`)
}

/** The agent read these boards as they are now: they are as it knows them again. */
export async function readByHand(data: string, folder: string, files: readonly string[]): Promise<void> {
  const kept = await read(data, folder)
  if (!files.some(file => file in kept)) return
  await writeDesignFile(data, folder, BY_HAND_FILE, `${JSON.stringify(Object.fromEntries(Object.entries(kept).filter(([file]) => !files.includes(file))), null, 2)}\n`)
}
