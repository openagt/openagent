import { mkdir, mkdtemp, readdir, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { git } from '@openagt/sessions/testing'

// Folders for the tests, made as an old session left them.

export const NOW = new Date()
export const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * 24 * 60 * 60_000)

/** Run `work` in a new folder, gone afterwards. */
export async function inFolder(work: (dir: string) => Promise<void>): Promise<void> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'cleanup-')))
  try {
    await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10 })
  }
}

/** Write files, each by its path, holding `kib` KiB. */
export async function files(dir: string, paths: readonly string[], kib = 1): Promise<void> {
  for (const path of paths) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), 'x'.repeat(kib * 1024))
  }
}

/** A git repository at `dir` with one commit, which ignores what `ignored` says. */
export async function repository(dir: string, ignored: readonly string[]): Promise<void> {
  await mkdir(dir, { recursive: true })
  await git(['init', '-q', '-b', 'main'], dir)
  await git(['config', 'user.email', 'tester@example.com'], dir)
  await git(['config', 'user.name', 'tester'], dir)
  await writeFile(join(dir, '.gitignore'), ignored.map(line => `${line}\n`).join(''))
  await git(['add', '-A'], dir)
  await git(['commit', '-q', '-m', 'init'], dir)
}

/** Make every file and folder in `dir`, itself too, as old as `at`. */
export async function aged(dir: string, at: Date): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await aged(join(dir, entry.name), at)
    else if (entry.isFile()) await utimes(join(dir, entry.name), at, at)
  }
  await utimes(dir, at, at)
}
