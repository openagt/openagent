import { existsSync } from 'node:fs'
import { nodeGitRunner } from '@openagt/git-branches'
import { act, read, type RpcHost } from '@openagt/hooks/rpc'
import { DESIGN_FILE, DESIGNS_DIR, DesignError, isBoardFile, isDesignFolder, type Design, type DesignFrom, type DesignRead, type ListedDesign } from './design.js'
import { commitFiles, diskFiles, readDesign, readDesigns, type DesignFiles } from './read.js'
import { pickBoard } from './write.js'

// The designs' server part (`@openagt/hooks/rpc`): what the Designs page, a design open, a
// session's Designs tab and the chat's cards read, cheap enough to poll, and the pick. A design is
// read from the project's folder, or from a session's: its checkout while it has one, else its
// branch, local or origin's. What a caller sends is checked here, whatever its type says: it
// comes from a page.

/** The most sessions one list reads beside the project's folder. */
const MAX_SESSIONS = 40

/** Where a session's designs are now: its checkout, its branch, or nowhere this computer sees. */
interface Place {
  from: DesignFrom
  files: DesignFiles
  /** The folder a pick writes in: a checkout's, the project's. None for a branch, which a pick cannot change. */
  root?: string
}

const isAgentId = (value: unknown): value is string => typeof value === 'string' && /^[\w.-]+$/.test(value) && !value.startsWith('.')

/** The project's own folder. */
function project(host: RpcHost): Place {
  return { from: 'project', files: diskFiles(host.root), root: host.root }
}

/** Where session `agentId` has its designs now; none when neither its checkout nor its branch is here. */
async function sessionPlace(host: RpcHost, agentId: string): Promise<Place | undefined> {
  const run = await host.run(agentId).catch(() => undefined)
  if (run?.checkout && existsSync(run.checkout)) return { from: 'checkout', files: diskFiles(run.checkout), root: run.checkout }
  const branch = run?.record?.branch
  if (branch === undefined) return undefined
  const git = nodeGitRunner()
  for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
    const tip = (await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], host.root).catch(() => '')).trim()
    if (tip) return { from: 'branch', files: commitFiles(host.root, tip, git) }
  }
  return undefined
}

/** The place a call names: a session's, with `session`, else the project's folder. */
async function placeOf(host: RpcHost, session: unknown): Promise<Place | undefined> {
  if (session === undefined) return project(host)
  return isAgentId(session) ? sessionPlace(host, session) : undefined
}

const listed = (read: DesignRead, place: Place, session?: string): ListedDesign => ({ ...read, from: place.from, ...(session !== undefined ? { session } : {}) })

/**
 * Every design of the project: its folder's, then the ones the sessions `sessions` hold that its
 * folder does not, each once, the newest session's first; newest folder first.
 */
export const list = read(async (host, input: { sessions?: string[] }): Promise<ListedDesign[]> => {
  const here = project(host)
  const own = (await readDesigns(here.files)).map(design => listed(design, here))
  const seen = new Set(own.map(design => design.folder))
  const sessions = (Array.isArray(input.sessions) ? input.sessions : []).filter(isAgentId).slice(0, MAX_SESSIONS)
  const theirs = await Promise.all(
    sessions.map(async session => {
      const place = await sessionPlace(host, session)
      return place ? (await readDesigns(place.files)).map(design => listed(design, place, session)) : []
    }),
  )
  const found = [...own]
  for (const design of theirs.flat()) {
    if (seen.has(design.folder)) continue
    seen.add(design.folder)
    found.push(design)
  }
  return found.sort((a, b) => b.folder.localeCompare(a.folder))
})

/**
 * What a session's Designs tab shows: the designs of its checkout or its branch that it made, or
 * that are not the project folder's as they are there (one it is writing, one it changed), and
 * where from; `gone` when neither is here.
 */
export const session = read(async (host, input: { agentId: string }): Promise<{ from: DesignFrom | 'gone'; designs: ListedDesign[] }> => {
  if (!isAgentId(input.agentId)) return { from: 'gone', designs: [] }
  const place = await sessionPlace(host, input.agentId)
  if (!place) return { from: 'gone', designs: [] }
  const own = project(host).files
  const json = (files: DesignFiles, folder: string) => files.read(`${DESIGNS_DIR}/${folder}/${DESIGN_FILE}`)
  const theirs = await Promise.all(
    (await readDesigns(place.files)).map(async design => {
      if (design.design?.session === input.agentId) return design
      const [here, there] = await Promise.all([json(place.files, design.folder), json(own, design.folder)])
      return here !== there ? design : undefined
    }),
  )
  return { from: place.from, designs: theirs.filter(design => design !== undefined).map(design => listed(design, place, input.agentId)) }
})

/** One design, from the project's folder or from session `session`'s; null when that place has no such folder. */
export const design = read(async (host, input: { folder: string; session?: string }): Promise<ListedDesign | null> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder)) return null
  const place = await placeOf(host, input.session)
  if (!place) return null
  const found = await readDesign(place.files, input.folder)
  if (!found.design && Object.keys(found.written).length === 0) return null
  return listed(found, place, input.session)
})

/** One board's HTML, to draw in a sandboxed frame; null when it is not written, or weighs more than a board may. */
export const board = read(async (host, input: { folder: string; file: string; session?: string }): Promise<{ html: string } | null> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.file !== 'string' || !isBoardFile(input.file)) return null
  const place = await placeOf(host, input.session)
  const html = place ? await place.files.read(`${DESIGNS_DIR}/${input.folder}/${input.file}`) : undefined
  return html === undefined ? null : { html }
})

/**
 * Pick one board of a design, by its file: written in its `design.json`, where it was read from
 * (the project's folder, or the session's checkout, whose agent commits it with its work).
 * Refused for a design read from a branch, whose files are a commit's.
 */
export const pick = act(async (host, input: { folder: string; board: string; session?: string }): Promise<{ ok: true; design: Design } | { ok: false; error: string }> => {
  if (typeof input.folder !== 'string' || !isDesignFolder(input.folder) || typeof input.board !== 'string') return { ok: false, error: 'No such design.' }
  const place = await placeOf(host, input.session)
  if (!place) return { ok: false, error: 'The session’s files are not on this computer.' }
  if (place.root === undefined) return { ok: false, error: `The session has ended: its ${DESIGN_FILE} is on its branch, which a pick does not change.` }
  try {
    return { ok: true, design: await pickBoard(place.root, input.folder, input.board) }
  } catch (err) {
    return { ok: false, error: err instanceof DesignError ? err.message : String(err) }
  }
})
