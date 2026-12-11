import { nodeGitRunner } from '@openagt/git-branches'
import { act, read, type RpcHost } from '@openagt/hooks/rpc'
import { projectDataDir, withProjectData } from '@openagt/store-filesystem'
import { DESIGN_FILE, DesignError, isBoardFile, isDesignFolder, type Design, type DesignRead } from './design.js'
import { isThere, readDesign, readDesignFile, readDesigns } from './read.js'
import { pickBoard } from './write.js'

// The designs' server part (`@openagt/hooks/rpc`): what the Designs page, a design open, a
// session's Designs tab and the chat's cards read, cheap enough to poll, and the pick. Every design
// is read from the project's data on this computer. What a caller sends is checked here, whatever
// its type says: it comes from a page.

const isAgentId = (value: unknown): value is string => typeof value === 'string' && /^[\w.-]+$/.test(value) && !value.startsWith('.')

/** The project's data: its directory in the person's folder. */
const dataOf = (host: RpcHost): Promise<string> => projectDataDir(host.root, { git: nodeGitRunner() })

/** Every design of the project, the newest first. */
export const list = read(async (host): Promise<DesignRead[]> => readDesigns(await dataOf(host)))

/** The designs session `agentId` made: what its Designs tab shows. */
export const session = read(async (host, input: { agentId: string }): Promise<DesignRead[]> => {
  if (!isAgentId(input.agentId)) return []
  return (await readDesigns(await dataOf(host))).filter(design => design.design?.session === input.agentId)
})

/** One design; null when the project has no such design. */
export const design = read(async (host, input: { folder: string }): Promise<DesignRead | null> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder)) return null
  const found = await readDesign(await dataOf(host), input.folder)
  return isThere(found) ? found : null
})

/** One board's HTML, to draw in a sandboxed frame; null when it is not written, or weighs more than a board may. */
export const board = read(async (host, input: { folder: string; file: string }): Promise<{ html: string } | null> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.file !== 'string' || !isBoardFile(input.file)) return null
  const html = await readDesignFile(await dataOf(host), input.folder, input.file)
  return html === undefined ? null : { html }
})

/** Pick one board of a design, by its file: written in its `design.json`. */
export const pick = act(async (host, input: { folder: string; board: string }): Promise<{ ok: true; design: Design } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.board !== 'string') return { ok: false, error: 'No such design.' }
  let picked: Design | undefined
  let refused: string | undefined
  const written = await withProjectData(
    host.root,
    async data => {
      try {
        picked = await pickBoard(data, input.folder, input.board)
      } catch (err) {
        if (!(err instanceof DesignError)) throw err
        refused = err.message
      }
    },
    { git: nodeGitRunner() },
  )
  if (!written.ok) return written
  return picked ? { ok: true, design: picked } : { ok: false, error: refused ?? `No ${DESIGN_FILE} to pick in.` }
})
