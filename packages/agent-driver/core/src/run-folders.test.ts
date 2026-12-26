import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DISTRIBUTION_ENV, type DistributionEntry, type Driver } from '@openagt/hooks'
import { runCli } from './engine/cli.js'
import { listSessions } from './engine/host.js'
import { readLiveCard } from './engine/live-card.js'
import agentDriver from './engine/module.js'
import { resumeRun, runCommand } from './engine/run.js'
import { EMPTY_KEPT_MS, sweep } from './engine/sweep.js'
import { git, removeRepo, testRepo } from './engine/test-repo.js'
import { FakeDriver } from './fake.js'
import { findRun } from './record-store.js'
import { ownFolders, runFolders } from './run-folders.js'

// agent-driver by itself, in an OpenAgent where no module makes a session a folder to work in or
// copies repos into it: the agent works in the folder it was given.

const ID = '2026-09-16T14-01-00-000Z'
const ALONE: DistributionEntry[] = [{ module: agentDriver }]

/** What a run on a fake agent is given here: it notes where its agent worked, and the live record beside. */
function run(seen: { cwd?: string; live?: unknown; prompts: string[] }) {
  const driver: Driver = {
    id: 'fake',
    start: async opts => {
      const session = await new FakeDriver({ turns: [{ text: 'Done.' }], sessionId: 's-1' }).start(opts)
      await session.log?.settled()
      seen.cwd = opts.cwd
      seen.live = await readLiveCard((await ownFolders.find(opts.cwd, ID))!.path, ID)
      const prompt = session.prompt.bind(session)
      session.prompt = (text, sent) => (seen.prompts.push(text), prompt(text, sent))
      return session
    },
  }
  return { driver, host: 'this-box', pid: 4242, now: () => new Date('2026-09-16T14:01:00.000Z'), modules: ALONE }
}

test('with no module that makes a folder, a session works in the folder it is given, is recorded, listed, goes on, and its own folder goes later', async () => {
  const repo = await testRepo()
  const handed = process.env[DISTRIBUTION_ENV]
  delete process.env[DISTRIBUTION_ENV]
  try {
    // The person is in the middle of something there.
    await writeFile(join(repo, 'README.md'), 'changed\n')
    const before = await git(['status', '--porcelain', '--branch'], repo)
    const seen: Parameters<typeof run>[0] = { prompts: [] }
    const outcome = await runCommand(repo, { id: ID, prompt: 'Read it', ...run(seen) })
    assert.equal(outcome.status, 'done')
    assert.equal(seen.cwd, repo)
    assert.equal((seen.live as { status: string }).status, 'running', 'its live record is in a folder of its own')
    assert.equal((await findRun(repo, ID))?.status, 'done')
    assert.equal(await git(['status', '--porcelain', '--branch'], repo), before, 'nothing of it is among what git says')
    assert.deepEqual((await git(['worktree', 'list'], repo)).trim().split('\n').length, 1)

    const own = join(repo, '.agent-runner', 'runs', ID)
    assert.equal(await runFolders(), ownFolders)
    assert.deepEqual(await ownFolders.list(repo), [{ id: ID, path: own, work: repo }])
    const [listed] = await listSessions({ id: 'repo-1', name: 'repo', dir: repo })
    assert.deepEqual([listed?.id, listed?.status, listed?.checkout], [ID, 'done', repo])

    const again = await resumeRun(repo, { id: ID, text: 'And the docs', ...run(seen) })
    assert.equal(again.status, 'done')
    assert.deepEqual(seen.prompts, ['Read it', 'And the docs'])
    await assert.rejects(resumeRun(repo, { id: ID, text: 'With this', repos: [repo], ...run(seen) }), /no module of this OpenAgent copies repos into a session/)

    const swept = (after: number) => sweep(repo, { host: 'this-box', isAlive: () => false, now: () => new Date(Date.now() + after) })
    assert.deepEqual((await swept(0)).kept, [{ id: ID, reason: 'next-message' }])
    assert.deepEqual((await swept(EMPTY_KEPT_MS)).reclaimed, [ID])
    assert.equal(await ownFolders.find(repo, ID), undefined)
    assert.equal(await readFile(join(repo, 'README.md'), 'utf8'), 'changed\n')
  } finally {
    process.env[DISTRIBUTION_ENV] = handed
    await removeRepo(repo)
  }
})

test('the project of a folder is its repository, or the folder itself where there is none', async () => {
  const repo = await testRepo()
  try {
    const inside = join(repo, 'docs')
    await mkdir(inside)
    assert.equal(await ownFolders.placeOf(inside), repo)
    const plain = await realpath(join(repo, '..'))
    assert.equal(await ownFolders.placeOf(plain), plain)
  } finally {
    await removeRepo(repo)
  }
})

test('a session thrown away takes its own folder alone', async () => {
  const repo = await testRepo()
  try {
    for (const id of ['r1', 'r2']) await mkdir(join(repo, '.agent-runner', 'runs', id), { recursive: true })
    await ownFolders.remove(repo, 'r1')
    assert.deepEqual(await readdir(join(repo, '.agent-runner', 'runs')), ['r2'])
  } finally {
    await removeRepo(repo)
  }
})

test('repos named on the command line are refused where no module copies them', async () => {
  const repo = await testRepo()
  const handed = process.env[DISTRIBUTION_ENV]
  delete process.env[DISTRIBUTION_ENV]
  const said: string[] = []
  try {
    assert.equal(await runCli(['run', '--repos', repo, 'Read'], { cwd: repo, stdout: () => {}, stderr: line => said.push(line) }), 1)
    assert.deepEqual(said, ['no module of this OpenAgent copies repos into a session'])
  } finally {
    process.env[DISTRIBUTION_ENV] = handed
    await removeRepo(repo)
  }
})
