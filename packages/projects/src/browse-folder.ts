import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, parse, resolve, sep } from 'node:path'

// The folders of a folder on this computer, for the dashboard's own folder browser (#2818): Add a
// project's "Folder on this machine" and "Search another folder…" list them in the page, as T3
// Code does, where the system's folder dialog used to open on this computer's screen, which a
// browser on another computer never saw, and a machine with no screen could not open at all.

/** A folder listed: its name, its whole path, and whether a git repository is in it. */
export interface BrowsedFolder {
  name: string
  path: string
  repo: boolean
}

/** What a folder holds, as the browser lists it; or why it could not be read, in words. */
export type Browsed =
  | {
      ok: true
      /** The folder listed, its whole path. */
      path: string
      /** The folder it is in: none at the top of the disk. */
      parent?: string
      /** This computer's folder separator: the page never assumes `/`. */
      separator: string
      /** The home folder, which the page writes as `~`. */
      home: string
      /** Its folders, links to folders among them, sorted as a person reads them; hidden ones too, the page shows them once a dot is typed. */
      folders: BrowsedFolder[]
      /** Whether a git repository is in the folder listed itself. */
      repo: boolean
      /** Why the folder listed cannot be a project, when it cannot: the home folder or the top of the disk, unless it is a repository already. */
      refused?: string
    }
  | { ok: false; error: string }

/** How long a link may take to say where it goes: one whose target is slow or gone is left out after it. */
const LINK_WAIT_MS = 1000

/** `~` and `~/…` as the home folder; empty is the home folder too; anything else resolved as it is. */
export function expandHome(path: string, home: string = homedir()): string {
  const trimmed = path.trim()
  if (trimmed === '' || trimmed === '~') return home
  if (trimmed.startsWith('~/') || trimmed.startsWith(`~${sep}`)) return resolve(home, trimmed.slice(2))
  return resolve(trimmed)
}

/** Whether a git repository is in `folder` itself: a `.git` folder, or the file a worktree has. */
async function hasRepo(folder: string): Promise<boolean> {
  return stat(join(folder, '.git')).then(
    () => true,
    () => false,
  )
}

/**
 * Why `folder` cannot be a project, when it cannot: adding a folder makes a repository of it
 * (`git init`), and a whole home folder or disk made one is never what was meant. One that is a
 * repository already (a home folder of dotfiles) can be.
 */
export async function notAProject(folder: string, home: string = homedir()): Promise<string | undefined> {
  const abs = resolve(folder)
  const top = abs === parse(abs).root
  if (abs !== resolve(home) && !top) return undefined
  if (await hasRepo(abs)) return undefined
  return top ? 'The top of the disk cannot be a project: pick a folder in it.' : 'Your home folder cannot be a project: pick a folder in it.'
}

/** Whether `path`, a link, goes to a folder, given up on after {@link LINK_WAIT_MS}. */
async function linksToFolder(path: string): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<boolean>(done => (timer = setTimeout(() => done(false), LINK_WAIT_MS)))
  const folder = stat(path).then(
    found => found.isDirectory(),
    () => false,
  )
  return Promise.race([folder, late]).finally(() => clearTimeout(timer))
}

/** The words for what stopped a folder being read. */
function unreadable(path: string, err: unknown): string {
  const code = (err as NodeJS.ErrnoException).code
  if (code === 'ENOENT') return `There is no folder at ${path}.`
  if (code === 'ENOTDIR') return `${path} is a file, not a folder.`
  if (code === 'EACCES' || code === 'EPERM') return `${path} cannot be read: it is not open to OpenAgent.`
  return `${path} could not be read: ${(err as Error).message}`
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The folders in the folder at `path` (`~` the home folder), each saying whether a repository is in it. */
export async function browseFolder(path: string, home: string = homedir()): Promise<Browsed> {
  const abs = expandHome(typeof path === 'string' ? path : '', home)
  let entries
  try {
    entries = await readdir(abs, { withFileTypes: true })
  } catch (err) {
    return { ok: false, error: unreadable(abs, err) }
  }
  const found = await Promise.all(
    entries.map(async (entry): Promise<BrowsedFolder | undefined> => {
      const full = join(abs, entry.name)
      const folder = entry.isDirectory() || (entry.isSymbolicLink() && (await linksToFolder(full)))
      return folder ? { name: entry.name, path: full, repo: await hasRepo(full) } : undefined
    }),
  )
  const folders = found.filter((one): one is BrowsedFolder => one !== undefined).sort((a, b) => byName.compare(a.name, b.name))
  const parent = dirname(abs)
  const refused = await notAProject(abs, home)
  return {
    ok: true,
    path: abs,
    ...(parent !== abs ? { parent } : {}),
    separator: sep,
    home: resolve(home),
    folders,
    repo: await hasRepo(abs),
    ...(refused !== undefined ? { refused } : {}),
  }
}
