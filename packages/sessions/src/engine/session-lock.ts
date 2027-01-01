import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isPidAlive } from '@openagt/agent-driver'
import { excludeFromGit } from '@openagt/git'
import { RUNNER_DIR, SESSIONS_DIR } from './names.js'

/**
 * One process per session at a time (#1774). A session's process holds its session's lock from before it
 * touches the record until it has let the checkout go. A second process for the same session waits
 * until the holder is gone: a resume that comes while the session still records and reclaims, or two
 * resumes started together by two messages. The sweep leaves a session alone while its lock is held.
 *
 * The lock is a file under the tool's directory holding the pid of its holder. A pid that is not
 * alive holds nothing, so a process that died leaves no lock that matters. Per computer, like the
 * pid in it. Two waiters taking over a dead holder's lock in the same instant can both believe
 * they hold it; a holder that dies is already the sweep's case.
 */

/** How often a waiting process looks at the lock again. */
const POLL_MS = 500

export function sessionLockPath(repo: string, id: string): string {
  return join(repo, RUNNER_DIR, SESSIONS_DIR, `${id}.lock`)
}

/** Where a spawned session's stderr lands, so a session that dies before writing anything leaves a trace. */
/**
 * Where the lines said to a session while no process of it works wait, in the order they came, for the one resume that
 * sends them all (`run --resume --inbox`) or for the session's process that ends its turn as they come: beside its
 * stderr, as a session that ended may have no checkout to keep an inbox in.
 */
export function waitingPath(repo: string, id: string): string {
  return join(repo, RUNNER_DIR, SESSIONS_DIR, `${id}.waiting.jsonl`)
}

export function sessionStderrPath(repo: string, id: string): string {
  return join(repo, RUNNER_DIR, SESSIONS_DIR, `${id}.stderr`)
}

/** Where a command line too long for the session's process to be started with is, until the process reads it (`handedLine`). */
export function sessionLinePath(repo: string, id: string): string {
  return join(repo, RUNNER_DIR, SESSIONS_DIR, `${id}.line`)
}

async function readHolder(repo: string, id: string): Promise<number | undefined> {
  const raw = await readFile(sessionLockPath(repo, id), 'utf8').catch(() => undefined)
  const pid = Number(raw?.trim())
  return Number.isInteger(pid) && pid > 0 ? pid : undefined
}

/** The live pid holding the session's lock, or `undefined` when none does. */
export async function lockHolder(repo: string, id: string, isAlive: (pid: number) => boolean): Promise<number | undefined> {
  const pid = await readHolder(repo, id)
  return pid !== undefined && isAlive(pid) ? pid : undefined
}

/** The sessions of `repo` whose lock a live process holds: the sessions at work in it on this computer. */
export async function sessionsAlive(repo: string, isAlive: (pid: number) => boolean = isPidAlive): Promise<string[]> {
  const names = await readdir(join(repo, RUNNER_DIR, SESSIONS_DIR)).catch((): string[] => [])
  const ids = names.filter(name => name.endsWith('.lock')).map(name => name.slice(0, -'.lock'.length))
  const held = await Promise.all(ids.map(async id => ((await lockHolder(repo, id, isAlive)) !== undefined ? [id] : [])))
  return held.flat()
}

/** Take the session's lock for `pid`, waiting while another live process holds it. A lock already naming `pid` is its own. */
export async function acquireSessionLock(
  repo: string,
  id: string,
  opts: { pid: number; isAlive: (pid: number) => boolean; pollMs?: number },
): Promise<void> {
  const path = sessionLockPath(repo, id)
  await mkdir(dirname(path), { recursive: true })
  // Hidden from git: the tool's directory must not dirty the tree.
  await excludeFromGit(repo, `/${RUNNER_DIR}`).catch(() => {})
  for (;;) {
    try {
      await writeFile(path, `${opts.pid}\n`, { flag: 'wx' })
      return
    } catch (err) {
      if ((err as { code?: string }).code !== 'EEXIST') throw err
    }
    const holder = await readHolder(repo, id)
    if (holder === opts.pid) return
    if (holder === undefined || !opts.isAlive(holder)) {
      await rm(path, { force: true })
      continue
    }
    await new Promise(resolve => setTimeout(resolve, opts.pollMs ?? POLL_MS))
  }
}

/**
 * Do `work` holding the session's lock for `holder.pid`, waiting first while another live process
 * holds it, and let the lock go once `work` has settled, however it settled. Let go any earlier,
 * a process of the session would still be at work with no lock, and the sweep would take the session.
 */
export async function withSessionLock<T>(repo: string, id: string, holder: { pid: number; isAlive: (pid: number) => boolean }, work: () => Promise<T>): Promise<T> {
  await acquireSessionLock(repo, id, holder)
  try {
    return await work()
  } finally {
    await releaseSessionLock(repo, id, holder.pid).catch(() => {})
  }
}

/** Hand the lock `from` holds to the process `to`: a detached session's parent to the session's own process. */
export async function handOverSessionLock(repo: string, id: string, from: number, to: number): Promise<void> {
  if ((await readHolder(repo, id)) === from) await writeFile(sessionLockPath(repo, id), `${to}\n`)
}

/** Let the lock go, when `pid` holds it. */
export async function releaseSessionLock(repo: string, id: string, pid: number): Promise<void> {
  if ((await readHolder(repo, id)) === pid) await rm(sessionLockPath(repo, id), { force: true })
}
