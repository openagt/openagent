import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionsHome } from '@openagt/local-data'
import type { ProjectRef } from '@openagt/plugins'
import { sessionFolder, worktreePath } from '@openagt/git-branches'
import { fakePlugins } from '@openagt/plugins/testing'
import { FakeDriver, appendInbox, type Driver, type DriverSession, type DriverStartOptions } from '@openagt/agent-driver'
import { findRun } from '../record-store.js'
import { localHost } from './host.js'
import { inboxPath } from './live-card.js'
import { readRunLine } from './run-line.js'
import { runArgs, type SpawnedRun } from './runner.js'
import { resumeRun, runCommand } from './run.js'
import { IN_FOLDER_COMMIT_LINE } from './session.js'
import { fakeGithub, sweptWhenKeptOut, testRun, ticking, wrap } from './run-test-support.js'
import { git, readUntimedDiary, removeRepo, testRepo } from './test-repo.js'

// A run that works in the project's own folder (#2963), from its command line to its end, on a real
// repository with the agent faked: what the agent finds and leaves there, two runs there at once,
// and that whatever happens to a run after, the person's files and the run's changes stay.

/** A project a person is in the middle of: on their branch, a file changed and never committed, and one git ignores. */
async function busyRepo(): Promise<string> {
  const repo = await testRepo()
  await writeFile(join(repo, '.git', 'info', 'exclude'), '.env\n')
  await git(['switch', '-q', '-c', 'my/work'], repo)
  await writeFile(join(repo, 'README.md'), '# t, being rewritten\n')
  await writeFile(join(repo, '.env'), 'KEY=1\n')
  return repo
}

/** An agent that does `work` in the folder it is started in, each start kept. */
function workingDriver(work: (cwd: string, prompt: string, own: string) => Promise<void>): Driver & { starts: DriverStartOptions[] } {
  const starts: DriverStartOptions[] = []
  return {
    id: 'fake',
    starts,
    start: async (opts: DriverStartOptions): Promise<DriverSession> => {
      starts.push(opts)
      return wrap(await new FakeDriver({ respond: () => 'Done.', sessionId: 's-1' }).start(opts), prompt => work(opts.cwd, prompt, opts.skillsFolder ?? opts.cwd))
    },
  }
}

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)
const projectAt = (dir: string): ProjectRef => ({ id: 'shop', name: 'shop', dir })

test("a run in the project's folder edits it where the person left it, commits nothing and names no branch; it goes on there with a message, and its folder swept or the run deleted, its changes stay", async () => {
  const repo = await busyRepo()
  try {
    const head = await git(['rev-parse', 'HEAD'], repo)
    const found: string[] = []
    const driver = workingDriver(async (cwd, prompt) => {
      found.push(await readFile(join(cwd, 'README.md'), 'utf8'), await readFile(join(cwd, '.env'), 'utf8'))
      await writeFile(join(cwd, prompt.includes('more') ? 'more.txt' : 'fixed.txt'), 'fixed\n')
    })
    const now = ticking()
    const outcome = await runCommand(repo, { prompt: 'fix it', driver, inFolder: true, now, ...testRun() })
    assert.equal(outcome.status, 'done')
    const own = worktreePath(repo, outcome.id)
    assert.deepEqual([driver.starts[0]?.cwd, driver.starts[0]?.skillsFolder], [repo, own])
    assert.equal(await exists(join(own, '.claude', 'skills', 'logs', 'SKILL.md')), true, 'its skills are in its own folder')
    assert.deepEqual(found, ['# t, being rewritten\n', 'KEY=1\n'], "it works on the person's files as they are")
    const state = async () => [await git(['status', '--porcelain'], repo), await git(['branch', '--show-current'], repo), await git(['rev-parse', 'HEAD'], repo), await git(['branch', '--format=%(refname:short)'], repo)]
    assert.deepEqual(await state(), [' M README.md\n?? fixed.txt\n', 'my/work\n', head, 'main\nmy/work\n'])

    const card = await findRun(repo, outcome.id)
    assert.equal(card?.branch, undefined, "the person's branch is not the run's")
    assert.equal((card?.caller?.['runner'] as Record<string, unknown>)['baseCommit'], undefined)
    const host = localHost({ plugins: fakePlugins(), ready: async () => ({ problems: [], warnings: [] }), loginFor: async () => undefined })
    const ref = { id: outcome.id, project: projectAt(repo) }
    assert.equal((await host.list(ref.project, { ids: [ref.id] }))[0]?.checkout, repo)
    const start = (await readUntimedDiary(repo, outcome.id)).find(line => line.kind === 'start')
    assert.match(JSON.stringify(start), /You work in the project's own folder/)

    await resumeRun(repo, { id: outcome.id, text: 'and more', driver, now, ...testRun() })
    assert.equal(driver.starts[1]?.cwd, repo)
    const left = ' M README.md\n?? fixed.txt\n?? more.txt\n'
    assert.equal((await state())[0], left)

    await sweptWhenKeptOut(repo)
    assert.equal(await exists(own), false, "the run's own folder went")
    assert.equal((await state())[0], left)

    // Its own folder there again, the run is deleted.
    await resumeRun(repo, { id: outcome.id, text: 'and more', driver, now, ...testRun() })
    assert.equal(await exists(own), true)
    await host.delete!(ref)
    assert.equal(await exists(own), false)
    assert.equal(await findRun(repo, outcome.id), undefined)
    assert.equal(await exists(sessionFolder(sessionsHome(), outcome.id)), false)
    assert.deepEqual(await state(), [left, 'my/work\n', head, 'main\nmy/work\n'])
    assert.equal(await readFile(join(repo, '.env'), 'utf8'), 'KEY=1\n', 'a file git ignores would not come back')
  } finally {
    await removeRepo(repo)
  }
})

test("a run in the project's folder at Commit is told to commit only its own changes, on the branch the folder is on", async () => {
  const repo = await busyRepo()
  try {
    const outcome = await runCommand(repo, { prompt: 'fix it', publish: 'commit', driver: workingDriver(async () => {}), inFolder: true, now: ticking(), ...testRun() })
    const start = (await readUntimedDiary(repo, outcome.id)).find(line => line.kind === 'start')
    assert.equal(start?.['added'], IN_FOLDER_COMMIT_LINE)
    assert.match(IN_FOLDER_COMMIT_LINE, /none of the person's/)
  } finally {
    await removeRepo(repo)
  }
})

test("two runs in the project's folder at once: a message to one reaches it alone, and each has its own record", async () => {
  const repo = await busyRepo()
  try {
    const now = ticking()
    let up = 0
    let bothUp!: () => void
    const both = new Promise<void>(resolve => (bothUp = resolve))
    const names = ['one', 'two'] as const
    const outcomes = await Promise.all(
      names.map(name =>
        runCommand(repo, {
          prompt: `run ${name}`,
          driver: workingDriver(async (_cwd, _prompt, own) => {
            if (++up === names.length) bothUp()
            await both
            // Said to the first while both work.
            if (name === 'one') await appendInbox(inboxPath(own), { kind: 'message', id: 'm1', text: 'only for one' })
          }),
          inFolder: true,
          now,
          ...testRun(),
        }),
      ),
    )
    const said = await Promise.all(outcomes.map(async ({ id }) => (await readUntimedDiary(repo, id)).filter(line => line.kind === 'start').map(line => line['prompt'])))
    assert.deepEqual(said, [['run one', 'only for one'], ['run two']])
    for (const [at, name] of names.entries()) assert.equal((await findRun(repo, outcomes[at]!.id))?.intent, `run ${name}`)
  } finally {
    await removeRepo(repo)
  }
})

test("a run in the project's folder needs no account of OpenAgent's at the git host: it publishes nothing", async () => {
  const repo = await busyRepo()
  try {
    const driver = workingDriver(async () => {})
    const outcome = await runCommand(repo, { prompt: 'fix it', driver, inFolder: true, now: ticking(), ...testRun({ github: fakeGithub({}) }) })
    assert.equal(outcome.status, 'done')
    await assert.rejects(async () => {
      const own = await runCommand(repo, { prompt: 'fix it', driver, now: ticking(), ...testRun({ github: fakeGithub({}) }) })
      if (own.status === 'failed') throw new Error(own.detail)
    }, /no GitHub account/, 'one on a branch of its own does')
  } finally {
    await removeRepo(repo)
  }
})

test("the start of a run in the project's folder: handed to its process as --in-folder, its readiness asked for a run that publishes nothing, and refused with anything that takes a branch", async () => {
  const repo = await testRepo()
  try {
    const spawned: SpawnedRun[] = []
    const published: (boolean | undefined)[] = []
    const host = localHost({
      plugins: fakePlugins(),
      spawnRun: async (_repo, run) => void spawned.push(run),
      ready: async (_dir, _driver, _login, publishes) => (published.push(publishes), { problems: [], warnings: [] }),
      loginFor: async () => undefined,
      naming: { names: () => false, name: async () => undefined, prepare: async () => {} },
    })
    const project = projectAt(repo)
    const start = (options: object, more: object = {}) => host.start({ project, prompt: 'x', options: { ...more, 'git-branches': { worksIn: 'folder', ...options } } })
    await start({}, { publish: 'commit' })
    assert.equal(spawned[0]?.inFolder, true)
    assert.deepEqual(published, [false])
    assert.ok(runArgs(spawned[0]!).includes('--in-folder'))
    await assert.rejects(start({ base: 'main' }), /it starts from no other/)
    await assert.rejects(start({ branch: 'main' }), /it starts from no other/)
    await assert.rejects(start({}, { publish: 'pr' }), /publishes nothing/)
    await assert.rejects(start({}, { skills: { project: ['deploy'] } }), /takes a branch of its own/)
    await assert.rejects(host.start({ prompt: 'x', options: { 'git-branches': { worksIn: 'folder' } } }), /no project folder to work in/)
    assert.equal(spawned.length, 1)

    assert.throws(() => readRunLine(['x', '--in-folder', '--base', 'main']), /--in-folder takes no --branch or --base/)
    assert.throws(() => readRunLine(['x', '--in-folder', '--publish', 'pr']), /--in-folder takes no --publish past commit/)
    assert.throws(() => readRunLine(['--resume', 'id', 'x', '--in-folder']), /--resume takes no --in-folder/)
  } finally {
    await removeRepo(repo)
  }
})
