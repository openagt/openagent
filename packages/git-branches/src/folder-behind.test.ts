import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git'
import { memorySettings } from '@openagt/plugins/testing'
import { makeCheckout } from './session-steps.js'
import { followMerge, originMainRefreshing, readFolderBehind, syncProjectFolder, updateFolder } from './folder-behind.js'
import { leaveFolder, openInFolder } from '@openagt/sessions/folder'

// A project's folder behind its remote (#2421), on real repositories: a remote, the project's
// folder cloned from it, and another clone that pushes what "merged" since.

const git = nodeGitRunner()
const RETRIED_RM = { recursive: true, force: true, maxRetries: 10 } as const

async function clone(bare: string, prefix: string): Promise<string> {
  const dir = join(await realpath(await mkdtemp(join(tmpdir(), prefix))), 'clone')
  await git(['clone', '--quiet', bare, dir], tmpdir())
  await git(['config', 'user.email', 't@t'], dir)
  await git(['config', 'user.name', 't'], dir)
  return dir
}

async function commit(repo: string, file: string, text: string): Promise<void> {
  await writeFile(join(repo, file), text)
  await git(['add', '-A'], repo)
  await git(['commit', '--quiet', '-m', `write ${file}`], repo)
}

/** The project's folder, up to date, and `merge`, which pushes `n` new commits to the remote from elsewhere. */
async function project(): Promise<{ folder: string; merge: (n: number) => Promise<void>; cleanup: () => Promise<void> }> {
  const bare = await realpath(await mkdtemp(join(tmpdir(), 'folder-behind-bare-')))
  await git(['init', '--quiet', '--bare', '-b', 'main', bare], bare)
  const other = await clone(bare, 'folder-behind-other-')
  await commit(other, 'README.md', '# t\n')
  await git(['push', '--quiet', 'origin', 'HEAD:main'], other)
  const folder = await clone(bare, 'folder-behind-folder-')
  let made = 0
  const merge = async (n: number) => {
    for (let i = 0; i < n; i++) await commit(other, `merged-${++made}.md`, 'merged\n')
    await git(['push', '--quiet', 'origin', 'HEAD:main'], other)
  }
  const cleanup = async () => {
    for (const dir of [bare, join(other, '..'), join(folder, '..')]) await rm(dir, RETRIED_RM)
  }
  return { folder, merge, cleanup }
}

test("origin's main for a read asked over and over: refreshed first, then answered as this clone has it while the refresh goes on behind, and refreshed first again once that is long ago", async t => {
  const { folder, merge, cleanup } = await project()
  try {
    t.mock.timers.enable({ apis: ['Date'] })
    const tip = async (): Promise<string> => (await git(['rev-parse', 'refs/remotes/origin/main'], folder)).trim()
    const start = await tip()
    await merge(1)
    assert.equal(await originMainRefreshing(folder), 'origin/main', 'with no git for the remote, the clone as it is')
    assert.equal(await tip(), start)
    assert.equal(await originMainRefreshing(folder, { origin: git }), 'origin/main')
    const first = await tip()
    assert.notEqual(first, start, 'never refreshed here: the remote is asked before the answer')

    // A minute on, more merged: the answer does not wait for the remote, which is asked once behind it.
    await merge(1)
    t.mock.timers.tick(61_000)
    let answer!: () => void
    const held = new Promise<void>(resolve => (answer = resolve))
    const asked: Promise<string>[] = []
    const slow = (args: string[], cwd: string): Promise<string> => {
      const run = held.then(() => git(args, cwd))
      asked.push(run)
      return run
    }
    assert.equal(await originMainRefreshing(folder, { origin: slow }), 'origin/main')
    assert.equal(await originMainRefreshing(folder, { origin: slow }), 'origin/main')
    assert.equal(asked.length, 1)
    assert.equal(await tip(), first, 'answered before the remote was')
    answer()
    await Promise.all(asked)
    const second = await tip()
    assert.notEqual(second, first, 'what the remote had is there for the next ask')

    // Long after the last refresh, the remote is asked first again.
    await merge(1)
    t.mock.timers.tick(6 * 60_000)
    assert.equal(await originMainRefreshing(folder, { origin: git }), 'origin/main')
    assert.notEqual(await tip(), second)
  } finally {
    await cleanup()
  }
})

test('a folder that lacks what merged since is said to be behind by that many commits, once the remote is asked', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await merge(3)
    assert.equal(await readFolderBehind(folder), undefined, 'the remote not asked: this clone has not heard of them')
    assert.deepEqual(await readFolderBehind(folder, { origin: git }), { branch: 'main', behind: 3 })
  } finally {
    await cleanup()
  }
})

test('up to date, nothing is said; and the remote is asked once a minute at most', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    assert.equal(await readFolderBehind(folder, { origin: git }), undefined)
    await merge(1)
    assert.equal(await readFolderBehind(folder, { origin: git }), undefined, 'asked a moment ago, so not again yet')
  } finally {
    await cleanup()
  }
})

test('the update brings the folder up, the files with it, and it is behind no more', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await merge(2)
    assert.deepEqual(await readFolderBehind(folder, { origin: git }), { branch: 'main', behind: 2 })
    assert.deepEqual(await updateFolder(folder), { ok: true })
    assert.equal(await readFile(join(folder, 'merged-2.md'), 'utf8'), 'merged\n')
    assert.equal(await readFolderBehind(folder), undefined)
  } finally {
    await cleanup()
  }
})

test("the update git refuses for a change of the person's says so in git's words, with the file, and no command", async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await writeFile(join(folder, 'merged-1.md'), 'mine\n')
    await git(['add', 'merged-1.md'], folder)
    await merge(1)
    await readFolderBehind(folder, { origin: git })
    assert.deepEqual(await updateFolder(folder), { ok: false, error: 'error: Your local changes to the following files would be overwritten by merge: merged-1.md' })
  } finally {
    await cleanup()
  }
})

test('a folder whose submodule an update moved goes on being updated: that is no change of the person', async () => {
  const { folder, cleanup } = await project()
  try {
    // `lib`, a repository of its own that the project keeps at a commit.
    const lib = join(folder, 'lib')
    await git(['init', '--quiet', lib], folder)
    const inLib = (...args: string[]) => git(['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], lib)
    await inLib('commit', '--quiet', '--allow-empty', '-m', 'one')
    await git(['add', 'lib'], folder)
    await git(['commit', '--quiet', '-m', 'lib'], folder)
    await git(['push', '--quiet', 'origin', 'HEAD:main'], folder)
    // The project moves it on, from elsewhere.
    const elsewhere = await clone((await git(['remote', 'get-url', 'origin'], folder)).trim(), 'folder-behind-elsewhere-')
    const two = (await inLib('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'two')).trim()
    await git(['update-index', '--cacheinfo', `160000,${two},lib`], elsewhere)
    await git(['commit', '--quiet', '-m', 'lib moved'], elsewhere)
    await git(['push', '--quiet', 'origin', 'HEAD:main'], elsewhere)
    const update = async () => {
      await git(['fetch', '--quiet', 'origin'], folder)
      return syncProjectFolder(folder)
    }
    assert.equal(await update(), undefined)
    assert.equal((await git(['status', '--porcelain'], folder)).trim(), 'M lib', 'its files are where they were')
    await writeFile(join(elsewhere, 'next.md'), 'next\n')
    await git(['add', 'next.md'], elsewhere)
    await git(['commit', '--quiet', '-m', 'next'], elsewhere)
    await git(['push', '--quiet', 'origin', 'HEAD:main'], elsewhere)
    assert.equal(await update(), undefined)
    assert.equal(await readFile(join(folder, 'next.md'), 'utf8'), 'next\n')
    await rm(join(elsewhere, '..'), RETRIED_RM)
  } finally {
    await cleanup()
  }
})

test('a folder on another branch is not behind, and is not updated', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await git(['checkout', '--quiet', '-b', 'my-work'], folder)
    await merge(1)
    assert.equal(await readFolderBehind(folder, { origin: git }), undefined)
    assert.deepEqual(await updateFolder(folder), { ok: false, error: 'The folder is not on its main branch.' })
  } finally {
    await cleanup()
  }
})

test('a folder with a commit of its own is not moved: git refuses, in its words, and the commit stays', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await commit(folder, 'mine.md', 'mine\n')
    await merge(1)
    assert.deepEqual(await readFolderBehind(folder, { origin: git }), { branch: 'main', behind: 1 })
    const updated = await updateFolder(folder)
    assert.equal(updated.ok, false)
    assert.match(updated.ok ? '' : updated.error, /fast-forward|diverg/i)
    assert.equal(await readFile(join(folder, 'mine.md'), 'utf8'), 'mine\n')
  } finally {
    await cleanup()
  }
})

test('a folder with no remote is not behind', async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'folder-behind-alone-')))
  try {
    await git(['init', '--quiet', '-b', 'main'], repo)
    assert.equal(await readFolderBehind(repo, { origin: git }), undefined)
  } finally {
    await rm(repo, RETRIED_RM)
  }
})

test('a merge just made brings a clean folder on main up to it; one with changes, elsewhere, or with commits of its own stays, and is said behind', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await merge(1)
    assert.equal(await followMerge(folder, { origin: git }), true)
    assert.equal(await readFolderBehind(folder, { origin: git }), undefined, 'nothing behind: no notice')
    // Uncommitted changes: the folder is the person's, left as it is.
    await merge(1)
    await writeFile(join(folder, 'README.md'), '# mine\n')
    assert.equal(await followMerge(folder, { origin: git }), false)
    assert.equal(await readFile(join(folder, 'README.md'), 'utf8'), '# mine\n')
    await git(['checkout', '--quiet', '--', 'README.md'], folder)
    // A commit of its own: main went another way, and is not moved.
    await commit(folder, 'mine.md', 'mine\n')
    assert.equal(await followMerge(folder, { origin: git }), false)
    assert.equal((await readFolderBehind(folder, { origin: git }))?.behind, 1)
    // On another branch: not touched.
    await git(['checkout', '--quiet', '-b', 'work'], folder)
    assert.equal(await followMerge(folder, { origin: git }), false)
  } finally {
    await cleanup()
  }
})

test('starting a session fetches main and fast-forwards the project folder too', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await merge(1)
    const { workspace } = await makeCheckout({ id: 'session1', project: { id: 'p', dir: folder }, settings: memorySettings() }, git)
    assert.equal(await readFile(join(workspace, 'merged-1.md'), 'utf8'), 'merged\n')
    assert.equal(await readFile(join(folder, 'merged-1.md'), 'utf8'), 'merged\n')
  } finally {
    await cleanup()
  }
})

test("the folder is not brought up by itself while a session works in it; the person's own Pull still does", async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await merge(1)
    await openInFolder(folder, '2026-12-20T10-00-00-000Z', git)
    assert.equal((await syncProjectFolder(folder, { git, origin: git }))?.reason, 'Not pulled automatically: a session is working in the folder.')
    await assert.rejects(readFile(join(folder, 'merged-1.md'), 'utf8'))
    await leaveFolder(folder, '2026-12-20T10-00-00-000Z')
    assert.equal(await syncProjectFolder(folder, { git, origin: git }), undefined)
    assert.equal(await readFile(join(folder, 'merged-1.md'), 'utf8'), 'merged\n')
  } finally {
    await cleanup()
  }
})
