import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCheckout } from './checkout.js'
import { nodeGitRunner } from './git.js'
import { leaveFolder, openInFolder } from './in-folder.js'
import { runFolders } from './run-folders.js'
import { openScratch } from './scratch.js'
import { openSessionFolder, SESSION_FOLDER_STAYS } from './session-folder.js'
import { worktreePath } from './worktree.js'

// The runs' own folders as the module says them (`run.folder`), on a real repository and in a
// sessions home of the test's own.

const git = nodeGitRunner()
const folders = runFolders(git)
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)
/** A run that ended a while ago, its record saved, and no pull request of it merged. */
const ENDED = { recorded: true, lately: false, merged: async () => false }

/** A project with one commit, and the sessions home, both gone once `work` is done. */
async function inProject(work: (at: { repo: string; home: string }) => Promise<void>): Promise<void> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'run-folders-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = base
  const repo = join(base, 'repo')
  try {
    await git(['init', '-q', '-b', 'main', repo], base)
    await git(['config', 'user.email', 't@t'], repo)
    await git(['config', 'user.name', 't'], repo)
    await writeFile(join(repo, 'README.md'), 'hi\n')
    await git(['add', '-A'], repo)
    await git(['commit', '-q', '-m', 'init'], repo)
    await work({ repo, home: join(base, 'openagent-sessions') })
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(base, { recursive: true, force: true })
  }
}

test("a run's checkout is found with its branch, its work in it; the folder of one that works in the project's says the project's; a half-removed one says no work", async () => {
  await inProject(async ({ repo }) => {
    assert.deepEqual(await folders.list(repo), [])
    assert.equal(await folders.find(repo, 'r1'), undefined)

    const { path } = await createCheckout(repo, { agentId: 'r1' }, git)
    const own = await openInFolder(repo, 'r2', git)
    const half = worktreePath(repo, 'r3')
    await mkdir(half)
    const all = [
      { id: 'r1', path, branch: 'agent-r1', work: path },
      { id: 'r2', path: own, work: repo },
      { id: 'r3', path: half },
    ]
    assert.deepEqual((await folders.list(repo)).sort((a, b) => (a.id < b.id ? -1 : 1)), all)
    for (const one of all) assert.deepEqual(await folders.find(repo, one.id), one)

    assert.equal(await folders.placeOf(path), repo, "a run's checkout is of its project")
  })
})

test("a session's folder in the sessions home is found there, stays whatever its end, and goes with the session", async () => {
  await inProject(async ({ home }) => {
    const { path } = await openSessionFolder(home, 's1', [], git)
    assert.deepEqual(await folders.list(home), [{ id: 's1', path, work: path }])
    assert.deepEqual(await folders.find(home, 's1'), { id: 's1', path, work: path })
    assert.equal(await folders.placeOf(path), home)
    assert.deepEqual(await folders.reclaim(home, 's1', ENDED), { reclaimed: false, reason: SESSION_FOLDER_STAYS })
    await folders.remove(home, 's1')
    assert.equal(await exists(path), false)
  })
})

test('a session thrown away takes its checkout, its uncommitted work and its scratch files; its branch stays, and so does a folder that is no checkout', async () => {
  await inProject(async ({ repo, home }) => {
    const { path } = await createCheckout(repo, { agentId: 'r1' }, git)
    await writeFile(join(path, 'draft.txt'), 'draft\n')
    await writeFile(join(await openScratch(home, 'r1'), 'shot.png'), 'png')
    await folders.remove(repo, 'r1')
    assert.equal(await exists(path), false)
    assert.equal(await exists(join(home, 'r1')), false)
    assert.match(await git(['branch', '--list', 'agent-r1'], repo), /agent-r1/)
    await folders.remove(repo, 'r1')

    const stray = worktreePath(repo, 'r2')
    await mkdir(stray, { recursive: true })
    await assert.rejects(folders.remove(repo, 'r2'), { message: `its folder ${stray} is not a git worktree; left alone` })
    assert.equal(await exists(stray), true)
  })
})

test("a checkout goes once its branch's work is merged, as its git host may say; one with no commit once it had no message for a while; its empty branch with it", async () => {
  await inProject(async ({ repo }) => {
    const { path } = await createCheckout(repo, { agentId: 'r1' }, git)
    const baseCommit = (await git(['rev-parse', 'HEAD'], path)).trim()
    assert.deepEqual(await folders.reclaim(repo, 'r1', { ...ENDED, baseCommit, lately: true }), { reclaimed: false, reason: 'next-message' })
    assert.deepEqual(await folders.reclaim(repo, 'r1', { ...ENDED, baseCommit }), { reclaimed: true, deleted: ['agent-r1'] })
    assert.equal(await exists(path), false)

    const worked = await createCheckout(repo, { agentId: 'r2' }, git)
    await writeFile(join(worked.path, 'made.txt'), 'made\n')
    await git(['add', '-A'], worked.path)
    await git(['commit', '-q', '-m', 'work'], worked.path)
    const tip = (await git(['rev-parse', 'HEAD'], worked.path)).trim()
    const asked: string[][] = []
    const run = { ...ENDED, baseCommit, merged: async (...args: [string, string]) => (asked.push(args), asked.length > 1) }
    assert.deepEqual(await folders.reclaim(repo, 'r2', run), { reclaimed: false, reason: 'holds-work' })
    assert.deepEqual(await folders.reclaim(repo, 'r2', run), { reclaimed: true })
    assert.deepEqual(asked, [['agent-r2', tip], ['agent-r2', tip]])
    assert.match(await git(['branch', '--list', 'agent-r2'], repo), /agent-r2/, 'the branch with work stays')
  })
})

test("the own folder of a run that worked in the project's goes once its record is saved and it had no message for a while; the project's stays", async () => {
  await inProject(async ({ repo }) => {
    const own = await openInFolder(repo, 'r1', git)
    await writeFile(join(repo, 'mine.txt'), 'mine\n')
    await leaveFolder(repo, 'r1', git)
    for (const run of [{ ...ENDED, recorded: false }, { ...ENDED, lately: true }]) assert.deepEqual(await folders.reclaim(repo, 'r1', run), { reclaimed: false, reason: 'next-message' })
    assert.equal(await exists(own), true)
    assert.deepEqual(await folders.reclaim(repo, 'r1', ENDED), { reclaimed: true })
    assert.equal(await exists(own), false)
    assert.equal(await exists(join(repo, 'mine.txt')), true)
  })
})
