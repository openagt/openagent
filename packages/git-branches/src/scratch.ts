import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, readlink, realpath, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { AGENT_ID_ENV } from '@openagt/hooks'
import { isSafeAgentId } from './branch-names.js'
import { SCRATCH_DIR } from './repo-names.js'
import { listSessionFolders, sessionFolder } from './sessions.js'

// A session's scratch folder: `tmp/` in its session's folder, beside its checkout and its copies
// of repos, never in either. Its agent's commands get it as their `TMPDIR`, so what they would
// have left loose in /tmp, where nobody sees it, is the session's: the Files pane shows it as
// Scratch, a project's card counts its disk, and it goes with the session's checkout: once nothing
// the session left running uses it (a server serving files from it), else when that stops, or when
// the session is deleted.

/** The scratch folder of the session `id` in the sessions home `home`. */
export function scratchFolder(home: string, id: string): string {
  return join(sessionFolder(home, id), SCRATCH_DIR)
}

/**
 * The mark a session's folder holds while its scratch folder waits to go: its checkout went while
 * something the session left running still used it. The sessions' sweep takes it once nothing
 * does ({@link dropLeftScratches}); a dot-entry, which no copy of a repo is named as. It holds the
 * folder of the project the checkout was of, whose card counts the folder's disk till then.
 */
export const SCRATCH_GOES = '.tmp-goes'

/** The session's scratch folder, made when it is not there: what its agent's `TMPDIR` names. A folder waiting to go is the session's again. */
export async function openScratch(home: string, id: string): Promise<string> {
  const path = scratchFolder(home, id)
  await mkdir(path, { recursive: true })
  await rm(join(sessionFolder(home, id), SCRATCH_GOES), { force: true })
  return path
}

/** Whether a process the session `id` left running uses the folder `path` ({@link scratchInUse}). */
export type ScratchUse = (path: string, id: string) => Promise<boolean>

/**
 * How a session's scratch folder goes:
 * - `empty`: at a run's end, while it holds nothing and nothing uses it, so an empty one does not keep the session's folder;
 * - `unused`: its checkout went: all of it, unless something the session left running uses it, which keeps it, marked to go once nothing does ({@link SCRATCH_GOES});
 * - `all`: the session is deleted: all of it, whatever uses it.
 */
export type ScratchDrop = 'empty' | 'unused' | 'all'

/**
 * The session's scratch folder gone as `how` says ({@link ScratchDrop}), then the session's folder
 * too, when that left it empty. `repo`: the project whose checkout went, for its mark. Never
 * throws; an id that is no run's (`..`) names no folder.
 */
export async function dropScratch(home: string, id: string, how: ScratchDrop, opts: { repo?: string; inUse?: ScratchUse } = {}): Promise<void> {
  const inUse = opts.inUse ?? scratchInUse
  if (!isSafeAgentId(id)) return
  const folder = sessionFolder(home, id)
  const path = scratchFolder(home, id)
  const mark = join(folder, SCRATCH_GOES)
  try {
    if (how === 'empty') {
      const held = await readdir(path).catch(() => undefined)
      if (held !== undefined && held.length === 0 && !(await inUse(path, id))) await rmdir(path)
    } else if (how === 'unused' && (await stat(path).then(() => true, () => false)) && (await inUse(path, id))) {
      // A mark there already, the sweep's, keeps the project it names.
      if (!(await stat(mark).then(() => true, () => false))) await writeFile(mark, opts.repo ?? '')
    } else {
      await rm(path, { recursive: true, force: true })
      await rm(mark, { force: true })
    }
  } catch {
    // What could not go stays: a later run's end, the sweep, or the session's delete takes it.
  }
  await rmdir(folder).catch(() => {})
}

/**
 * The scratch folders whose checkout went while something used them ({@link SCRATCH_GOES}), gone
 * once nothing does: what the sessions' sweep does every minute. A scratch folder its resumed
 * session took back is no longer marked.
 */
export async function dropLeftScratches(home: string, inUse: ScratchUse = scratchInUse): Promise<void> {
  for (const { id, path } of await listSessionFolders(home)) {
    if (await stat(join(path, SCRATCH_GOES)).then(() => true, () => false)) await dropScratch(home, id, 'unused', { inUse })
  }
}

/** The scratch folders waiting to go ({@link SCRATCH_GOES}) whose checkout was the project at `repo`'s. */
export async function leftScratches(home: string, repo: string): Promise<string[]> {
  const folders = await listSessionFolders(home)
  const marks = await Promise.all(folders.map(({ path }) => readFile(join(path, SCRATCH_GOES), 'utf8').catch(() => undefined)))
  return folders.flatMap(({ id }, at) => (marks[at] === repo ? [scratchFolder(home, id)] : []))
}

/**
 * Whether a process the session `id` left running uses the folder `path`: one carrying the
 * session's mark (`AGENT_ID`, as Left running finds them), whose working folder, an open file, or
 * an argument of its command line is in it, as a server serving files from it has. Every process
 * of the session has it as its `TMPDIR`, which alone is no use of it. Read from `/proc`, Linux only:
 * elsewhere nothing is found to use it. This process is never one.
 */
export async function scratchInUse(path: string, id: string, proc = '/proc'): Promise<boolean> {
  const names = [...new Set([path, await realpath(path).catch(() => path)])]
  const inside = (target: string): boolean => names.some(name => target === name || target.startsWith(`${name}/`))
  // `--directory=/…/tmp/site`: the folder anywhere in an argument, ending there or going on into it.
  const named = (arg: string): boolean =>
    names.some(name => {
      for (let at = arg.indexOf(name); at >= 0; at = arg.indexOf(name, at + 1)) {
        const next = arg[at + name.length]
        if (next === undefined || next === '/') return true
      }
      return false
    })
  const marked = `${AGENT_ID_ENV}=${id}`
  const uses = async (pid: string): Promise<boolean> => {
    if (Number(pid) === process.pid) return false
    const dir = join(proc, pid)
    // Another user's environment cannot be read: such a process is none of the session's.
    if (!(await readFile(join(dir, 'environ'), 'utf8').catch(() => '')).split('\0').includes(marked)) return false
    const [cwd, cmdline, fds] = await Promise.all([
      readlink(join(dir, 'cwd')).catch(() => ''),
      readFile(join(dir, 'cmdline'), 'utf8').catch(() => ''),
      readdir(join(dir, 'fd')).catch((): string[] => []),
    ])
    if (inside(cwd) || cmdline.split('\0').some(named)) return true
    const open = await Promise.all(fds.map(fd => readlink(join(dir, 'fd', fd)).catch(() => '')))
    return open.some(inside)
  }
  const pids = (await readdir(proc).catch((): string[] => [])).filter(name => /^\d+$/.test(name))
  return (await Promise.all(pids.map(uses))).some(Boolean)
}

/** At most this many of a scratch folder's files are listed: a folder of a whole install would be a tree nobody reads. */
export const SCRATCH_LISTED = 2000

/** What a scratch folder holds: its files, by their paths in it, sorted, and the disk it takes. */
export interface Scratch {
  /** Its files, at most {@link SCRATCH_LISTED}; a link is not followed. */
  files: string[]
  /** The disk it takes, in bytes; absent when it could not be measured. */
  bytes?: number
}

/** What the scratch folder at `path` holds; nothing when it is not there or holds no file. */
export async function readScratch(path: string, use: DiskUse = diskKiB): Promise<Scratch | undefined> {
  const entries = await readdir(path, { recursive: true, withFileTypes: true }).catch(() => [])
  const files = entries
    .filter(entry => entry.isFile())
    .map(entry => relative(path, join(entry.parentPath, entry.name)))
    .sort()
  if (files.length === 0) return undefined
  const kib = await use([path])
  return { files: files.slice(0, SCRATCH_LISTED), ...(kib !== undefined ? { bytes: kib * 1024 } : {}) }
}

/** The disk the folders `paths` take together, in KiB as `du -skc` says it; a file linked twice counts once. */
export type DiskUse = (paths: readonly string[]) => Promise<number | undefined>

/** How long one `du` may take. */
const DU_TIMEOUT_MS = 30_000

export const diskKiB: DiskUse = paths =>
  new Promise(done => {
    execFile('du', ['-skc', '--', ...paths], { timeout: DU_TIMEOUT_MS }, (err, stdout) => {
      // `du` says a size and fails over a file it could not read, or a folder that is not there: the total stands. Cut short, it says none.
      if (err?.killed) return done(undefined)
      const total = String(stdout ?? '').trim().split('\n').pop() ?? ''
      const kib = Number.parseInt(total.split(/\s+/)[0] ?? '', 10)
      done(Number.isFinite(kib) ? kib : undefined)
    })
  })
