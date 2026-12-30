import { execFile } from 'node:child_process'

// The commands Cleanup looks at folders with. A tree of a hundred thousand files is walked in a process of its own:
// Cleanup works in the dashboard's, which goes on answering meanwhile.

/** How long one command may take. */
const TIMEOUT_MS = 5 * 60_000

/** A command's output, also where it failed over a file it could not read; `failed` then, and where it could not run or was cut short. */
function run(file: string, args: readonly string[]): Promise<{ out: string; failed: boolean }> {
  return new Promise(done => {
    execFile(file, args, { timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => done({ out: String(stdout ?? ''), failed: err !== null }))
  })
}

/** The disk space each of `paths` takes, in bytes, by its path; a file two of them share (pnpm links them) counts once. One that could not be measured is left out. */
export async function sizesOf(paths: readonly string[]): Promise<Map<string, number>> {
  if (paths.length === 0) return new Map()
  const { out } = await run('du', ['-sk', '--', ...paths])
  return new Map(
    out.split('\n').flatMap((line): [string, number][] => {
      const [, kib, path] = /^(\d+)\s+(.+)$/.exec(line) ?? []
      return kib !== undefined && path !== undefined ? [[path, Number(kib) * 1024]] : []
    }),
  )
}

/**
 * Whether the folder at `path` holds a git repository, whose commits no build brings back, or a file written in the
 * last `days` days. Also where it could not all be read: what is not known to be safe to delete stays.
 */
export async function holdsWork(path: string, days: number): Promise<boolean> {
  const { out, failed } = await run('find', [path, '(', '-name', '.git', '-o', '-type', 'f', '-mmin', `-${days * 24 * 60}`, ')', '-print', '-quit'])
  return failed || out !== ''
}

/** Whether a file in the folder at `path` was written in the last `days` days, git's own and installed packages aside; also where it could not all be read. */
export async function writtenSince(path: string, days: number): Promise<boolean> {
  const { out, failed } = await run('find', [path, '(', '-name', '.git', '-o', '-name', 'node_modules', ')', '-prune', '-o', '-type', 'f', '-mmin', `-${days * 24 * 60}`, '-print', '-quit'])
  return failed || out !== ''
}

/**
 * Have pnpm drop what its store holds for no install: the files of a deleted `node_modules` are in the store too, and
 * free nothing until then. Nothing where there is no pnpm.
 */
export async function prunePnpm(): Promise<void> {
  await run('pnpm', ['store', 'prune'])
}
