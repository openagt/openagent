import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readFolderBehind } from './folder-behind.js'
import { nodeGitRunner } from '@openagt/git'
import { fakeApp } from '@openagt/ui/testing'
import { inDashboard } from './in-dashboard.js'

// What the person is told of a project's folder behind its remote (#2421), on real repositories: a remote,
// the project's folder cloned from it, and another clone that pushes what "merged" since.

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

test('opening a project fast-forwards a clean checkout with an unrelated untracked file', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await writeFile(join(folder, 'scratch.txt'), 'untracked\n')
    await merge(1)
    const attention = inDashboard(git).attention!
    const project = { id: 'p', name: 'project', dir: folder }
    await Promise.all([attention({ project }, fakeApp()), attention({ project }, fakeApp())]).then(items => assert.deepEqual(items, [[], []]))
    assert.equal(await readFile(join(folder, 'merged-1.md'), 'utf8'), 'merged\n')
    assert.equal(await readFile(join(folder, 'scratch.txt'), 'utf8'), 'untracked\n')
  } finally {
    await cleanup()
  }
})

test('opening a project explains why automatic pull was skipped and still offers Pull', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await merge(1)
    const attention = inDashboard(git).attention!
    const args = { project: { id: 'p', name: 'project', dir: folder } }
    await writeFile(join(folder, 'README.md'), 'tracked change\n')
    const [dirty] = await attention(args, fakeApp())
    assert.equal(dirty?.detail, 'Not pulled automatically: the folder has uncommitted changes.')
    assert.deepEqual(dirty?.fix, { label: 'Pull', action: 'update-folder' })
    assert.equal(await readFolderBehind(folder).then(behind => behind?.behind), 1)
    await commit(folder, 'README.md', 'committed\n')
    const [diverged] = await attention(args, fakeApp())
    assert.equal(diverged?.detail, 'Not pulled automatically: the folder has commits that are not on origin.')
    assert.equal(await readFolderBehind(folder).then(behind => behind?.behind), 1)
  } finally {
    await cleanup()
  }
})

test('a fast-forward collision leaves the untracked file intact and explains the refusal', async () => {
  const { folder, merge, cleanup } = await project()
  try {
    await merge(1)
    const colliding = join(folder, 'merged-1.md')
    await writeFile(colliding, 'my file\n')
    const attention = inDashboard(git).attention!
    const args = { project: { id: 'p', name: 'project', dir: folder } }
    const [blocked] = await attention(args, fakeApp())
    assert.equal(blocked?.detail, 'Not pulled automatically: it would overwrite an untracked file.')
    assert.deepEqual(blocked?.fix, { label: 'Pull', action: 'update-folder' })
    assert.equal(await readFile(colliding, 'utf8'), 'my file\n')
    assert.equal((await readFolderBehind(folder))?.behind, 1)
    await rm(colliding)
    assert.deepEqual(await attention(args, fakeApp()), [])
    assert.equal(await readFile(colliding, 'utf8'), 'merged\n')
  } finally {
    await cleanup()
  }
})
