import { existsSync } from 'node:fs'
import { readScratch, SCRATCH_DIR, scratchFolder, type Scratch } from '@openagt/sessions/folder'
import { basename, join } from 'node:path'
import { sessionCopies } from '@openagt/git-branches'
import { sessionsHome } from '@openagt/local-data'
import { read, type RpcHost } from '@openagt/ui/rpc'
import { listFiles } from './list.js'
import { readFileContent, type FileContent } from './read.js'
import { readSessionFileContent, readSessionTree, resolveSessionFiles, type SessionTree } from './tree.js'

// The Files module's server part: the functions its browser part calls (`@openagt/ui/rpc`), all
// reads. One about a session takes the session's id (`sessionId`) and reads wherever the session's files are now
// (`tree.ts`); one without it is about the project's own folder. What a caller sends is checked
// here, whatever its type says: it comes from a page. A session's copies of other repositories, each
// its own folder in the session's folder, are read beside its own files (`copies`), and a file of
// one is read by naming the copy (`repo`); so is its scratch folder, the `TMPDIR` its commands had,
// as a folder named as it is in the session's folder, which no copy is.

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

/** What the Files pane shows for the project itself: every file in its folder. */
export const project = read(async (host: RpcHost, _input: object): Promise<string[]> => listFiles(host.root))

/** A session's files, wherever they are now. */
export const tree = read(async (host: RpcHost, input: { sessionId: string }): Promise<SessionTree> => {
  const sessionId = text(input.sessionId)
  if (sessionId === undefined) return { source: 'gone' }
  return readSessionTree(host.root, await resolveSessionFiles(host, sessionId)).catch((): SessionTree => ({ source: 'gone' }))
})

/** Whether `sessionId` can name a session's folder: no path. */
const isSessionId = (sessionId: string): boolean => /^[\w.-]+$/.test(sessionId) && !sessionId.startsWith('.')

/** A copy's folder in the session's folder, or its scratch folder; none for a name that is no folder's own, or a copy that is not there. */
function copyFolder(sessionId: string, repo: string): string | undefined {
  if (!isSessionId(sessionId)) return undefined
  if (repo === SCRATCH_DIR) return scratchFolder(sessionsHome(), sessionId)
  if (!/^[^./\\][^/\\]*$/.test(repo)) return undefined
  const folder = join(sessionsHome(), sessionId, repo)
  return existsSync(join(folder, '.git')) ? folder : undefined
}

/**
 * The session's copies of other repositories with their files, the name of the project's own folder,
 * and its scratch folder while that holds any file: the pane draws one tree, a folder per repo,
 * the scratch folder under them.
 */
export const copies = read(async (host: RpcHost, input: { sessionId: string }): Promise<{ project: string; copies: { name: string; files: string[] }[]; scratch?: Scratch }> => {
  const sessionId = text(input.sessionId)
  if (sessionId === undefined || !isSessionId(sessionId)) return { project: basename(host.root), copies: [] }
  const [names, scratch] = await Promise.all([sessionCopies(sessionId).catch(() => []), readScratch(scratchFolder(sessionsHome(), sessionId))])
  const copies = await Promise.all(names.map(async name => ({ name, files: await listFiles(join(sessionsHome(), sessionId, name)).catch(() => []) })))
  return { project: basename(host.root), copies, ...(scratch !== undefined ? { scratch } : {}) }
})

/** One file's contents, from the same source its tree was read from: the session's copy, or the project folder's; or a file of the session's copy `repo` of another repository, or of its scratch folder. */
export const content = read(async (host: RpcHost, input: { path: string; sessionId?: string; repo?: string }): Promise<FileContent | null> => {
  const path = text(input.path)
  if (path === undefined) return null
  const sessionId = text(input.sessionId)
  const repo = text(input.repo)
  if (sessionId !== undefined && repo !== undefined) {
    const folder = copyFolder(sessionId, repo)
    return folder ? readFileContent(folder, path) : null
  }
  if (sessionId !== undefined) return readSessionFileContent(host.root, await resolveSessionFiles(host, sessionId), path).catch(() => null)
  return readFileContent(host.root, path)
})
