import { posix } from 'node:path'
import { keptGit, refFiles, type GitRunner } from '@openagt/hooks'

/**
 * git as it is asked about the commit a ref names: what it answers stands while the ref does
 * (`keptGit`), since what a commit holds never changes, and every git started holds the daemon
 * while it forks. For a ref by its full name (`refs/remotes/origin/main`), in the repository's top
 * folder: any other spelling names no file to watch, and is asked each time.
 */
export function gitAt(ref: string, git: GitRunner): GitRunner {
  return ref.startsWith('refs/') ? (args, cwd) => keptGit(git, args, cwd, folders => refFiles(folders.common, ref)) : git
}

interface Entry {
  mode: string
  oid: string
}

/** Read directories and files from a commit, following only relative links within its tree. */
export function gitTree(root: string, ref: string, git: GitRunner) {
  const trees = new Map<string, Promise<Map<string, Entry>>>()
  const run = (args: string[]) => git(args, root).catch(() => undefined)
  const blob = (oid: string) => run(['cat-file', 'blob', oid])
  const entries = (tree: string): Promise<Map<string, Entry>> => {
    const known = trees.get(tree)
    if (known) return known
    const read = run(['ls-tree', '-z', tree]).then(out => {
      const result = new Map<string, Entry>()
      for (const line of (out ?? '').split('\0').filter(Boolean)) {
        const tab = line.indexOf('\t')
        const [mode, , oid] = line.slice(0, tab).split(' ')
        if (mode && oid) result.set(line.slice(tab + 1), { mode, oid })
      }
      return result
    })
    trees.set(tree, read)
    return read
  }

  async function resolve(path: string, links = 0): Promise<Entry | undefined> {
    let entry: Entry = { mode: '040000', oid: ref }
    const parts = path === '.' ? [] : path.split('/')
    for (const [index, part] of parts.entries()) {
      if (entry.mode !== '040000') return undefined
      const next = (await entries(entry.oid)).get(part)
      if (!next) return undefined
      if (next.mode === '120000') {
        if (links >= 40) return undefined
        const target = await blob(next.oid)
        if (!target || posix.isAbsolute(target)) return undefined
        const joined = posix.join(...parts.slice(0, index), target, ...parts.slice(index + 1))
        if (joined === '..' || joined.startsWith('../')) return undefined
        return resolve(joined.replace(/\/$/, ''), links + 1)
      }
      entry = next
    }
    return entry
  }

  return {
    async list(path: string): Promise<string[]> {
      const dir = await resolve(path)
      return dir?.mode === '040000' ? [...(await entries(dir.oid)).keys()] : []
    },
    async read(path: string): Promise<string | undefined> {
      const file = await resolve(path)
      return file?.mode.startsWith('100') ? blob(file.oid) : undefined
    },
  }
}
