import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { worktreePath } from '../folder/own-folder.js'
import { sessionFolder } from '../folder/session-folders.js'
import { fakePlugins } from '@openagt/plugins/testing'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scratchFolder } from '../folder/scratch.js'
import { sessionsHome } from '@openagt/local-data'
import type { ProjectRef } from '@openagt/plugins'
import { findSession, sessionFiles, writeSession } from '../record-store.js'
import { logCardFile } from '@openagt/agent-driver'
import type { SessionCard } from '../record.js'
import { localHost } from './host.js'
import { liveDir } from './live-card.js'
import { git, removeRepo, testRepo } from './test-repo.js'

// This computer's host deleting a session, its checkout and its record, writing on a session's record what
// a module found out once the session's process was gone, and refusing images it does not keep. Against real git: "was the work
// actually gone, and the branch kept" is not a question a fake answers.

const here = localHost({ plugins: fakePlugins(), host: 'this-box' })
const projectAt = (dir: string): ProjectRef => ({ id: 'shop', name: 'shop', dir })

/** Record a session the way a session's process does: the two files that put its row in a list. */
async function recordSession(repo: string, id: string, status: SessionCard['status'] = 'stopped'): Promise<{ card: string; diary: string }> {
  const written = await writeSession(repo, { id, startedAt: '2026-01-01T00:00:00.000Z', status }, [{ kind: 'ended', status: 'stopped' }])
  assert.ok(written.ok, 'the record landed')
  return (await sessionFiles(repo, id))!
}

test('deleting a session whose checkout is already gone still takes its record, and a second delete is fine (#1032)', async () => {
  const repo = await testRepo()
  try {
    const { card } = await recordSession(repo, 'session-x')
    // Its scratch folder outlived its checkout: it goes too.
    await mkdir(scratchFolder(sessionsHome(), 'session-x'), { recursive: true })
    await here.delete!({ id: 'session-x', project: projectAt(repo) })
    await assert.rejects(() => stat(card), 'the record is gone')
    await assert.rejects(() => stat(sessionFolder(sessionsHome(), 'session-x')), 'its scratch folder is gone')
    await here.delete!({ id: 'session-x', project: projectAt(repo) })
  } finally {
    await removeRepo(repo)
  }
})

test('a checkout is never deleted by a session host with no module that makes them: the delete is refused, and the checkout, its work and the record stay', async () => {
  const repo = await testRepo()
  try {
    const checkout = worktreePath(repo, 'session1')
    await git(['worktree', 'add', '-q', '-b', 'agent-session1', checkout, 'main'], repo)
    await writeFile(join(checkout, 'index.html'), '<h1>Welcome!</h1>\n')
    const { card } = await recordSession(repo, 'session1')
    await assert.rejects(() => here.delete!({ id: 'session1', project: projectAt(repo) }), /takes the module git-branches/)
    await stat(join(checkout, 'index.html'))
    await stat(card)
  } finally {
    await removeRepo(repo)
  }
})

test('a session still working is not deleted, nor a name that is no session id', async () => {
  const repo = await testRepo()
  const id = 'session-live'
  try {
    const dir = liveDir(worktreePath(repo, id))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, logCardFile(id)), JSON.stringify({ id, startedAt: '2026-01-01T00:00:00.000Z', status: 'running', caller: { pid: 4242, host: 'this-box' } }))
    await assert.rejects(() => here.delete!({ id, project: projectAt(repo) }), /still working\. Stop it before deleting it\./)
    await assert.rejects(() => here.delete!({ id: '../etc/passwd', project: projectAt(repo) }), /invalid session id/)
  } finally {
    await removeRepo(repo)
  }
})

test("deleting a session with no project takes its folder in the sessions home", async () => {
  const config = await realpath(await mkdtemp(join(tmpdir(), 'agent-runner-sessions-')))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = config
  try {
    const id = 'session-alone'
    const folder = sessionFolder(sessionsHome(), id)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'notes.md'), 'work\n')
    await here.delete!({ id })
    await assert.rejects(() => stat(folder), 'the folder is gone')
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    await rm(config, { recursive: true, force: true })
  }
})

test("deleting a session's folder takes everything in it, and its record stays; one still at work, or with no record, keeps its folder", async () => {
  const repo = await testRepo()
  const project = projectAt(repo)
  const folderOf = async (id: string): Promise<string> => {
    const folder = sessionFolder(sessionsHome(), id)
    await mkdir(join(folder, 'shop'), { recursive: true })
    await writeFile(join(folder, 'shop', 'notes.md'), 'work\n')
    return folder
  }
  try {
    // In a project, its checkout gone already: the folder of its copies of repos goes.
    const inProject = await folderOf('session-files')
    const { card } = await recordSession(repo, 'session-files')
    await here.deleteFolder({ id: 'session-files', project })
    await assert.rejects(() => stat(inProject), 'the folder is gone')
    await stat(card)
    // In no project: its folder in the sessions home.
    const alone = await folderOf('session-files-alone')
    await recordSession(sessionsHome(), 'session-files-alone')
    await here.deleteFolder({ id: 'session-files-alone' })
    await assert.rejects(() => stat(alone), 'the folder is gone')
    assert.equal((await findSession(sessionsHome(), 'session-files-alone'))?.status, 'stopped')

    const working = await folderOf('session-works')
    await recordSession(repo, 'session-works', 'running')
    await assert.rejects(() => here.deleteFolder({ id: 'session-works', project }), /still going/)
    await stat(working)
    const unknown = await folderOf('session-unknown')
    await assert.rejects(() => here.deleteFolder({ id: 'session-unknown', project }), /no record/)
    await stat(unknown)
    await assert.rejects(() => here.deleteFolder({ id: '../etc', project }), /invalid session id/)
  } finally {
    await removeRepo(repo)
  }
})

test("a session's record takes the pull request a press opened, and the work a press landed; facts it keeps none of are refused", async () => {
  const repo = await testRepo()
  try {
    await recordSession(repo, 'session-pr', 'done')
    await here.record!({ id: 'session-pr', project: projectAt(repo) }, { github: { pr: { number: 7, url: 'https://github.com/o/r/pull/7' } } })
    assert.deepEqual((await findSession(repo, 'session-pr'))?.pr, { number: 7, url: 'https://github.com/o/r/pull/7' })
    await here.record!({ id: 'session-pr', project: projectAt(repo) }, { 'git-branches': { landed: 'abc123', baseCommit: 'def456' } })
    const landed = await findSession(repo, 'session-pr')
    assert.equal(landed?.caller?.['landed'], 'abc123')
    assert.equal(landed?.caller?.['baseCommit'], 'def456')
    await assert.rejects(() => here.record!({ id: 'session-pr', project: projectAt(repo) }, { 'git-branches': { branch: 'agent-x' } }), /Nothing of this is kept/)
    await assert.rejects(() => here.record!({ id: 'session-none', project: projectAt(repo) }, { github: { pr: { number: 8, url: 'https://github.com/o/r/pull/8' } } }), /not updated/)
  } finally {
    await removeRepo(repo)
  }
})

test('a session renamed while it works goes by that name at once, and still does once its process has written its own name over it (#3444)', async () => {
  const repo = await testRepo()
  const id = 'session-named'
  const session = { id, project: projectAt(repo) }
  const listed = async () => (await here.list(session.project, { ids: [id] }))[0]?.title
  /** The card its process keeps, never told of a rename. */
  const own = (status: SessionCard['status']): SessionCard => ({ id, startedAt: '2026-01-01T00:00:00.000Z', status, title: 'Turning off a setting', caller: { pid: process.pid, host: 'this-box' } })
  try {
    await writeSession(repo, own('running'), [])
    const dir = liveDir(worktreePath(repo, id))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, logCardFile(id)), JSON.stringify(own('running')))
    assert.equal(await listed(), 'Turning off a setting')
    await here.rename(session, 'Dark mode')
    assert.equal(await listed(), 'Dark mode', 'over its live card')
    // Its leg ends: its process writes its card over the record.
    await writeSession(repo, own('done'), [])
    await writeFile(join(dir, logCardFile(id)), JSON.stringify(own('done')))
    assert.deepEqual([await listed(), (await findSession(repo, id))?.status], ['Dark mode', 'done'])
    await here.rename(session, 'Dark mode, second try')
    assert.equal(await listed(), 'Dark mode, second try', 'renamed again')
    await assert.rejects(() => here.rename({ id: 'session-none', project: session.project }, 'x'), /Could not save the name/)
    await assert.rejects(() => here.rename({ id: '../x', project: session.project }, 'x'), /invalid session id/)
  } finally {
    await removeRepo(repo)
  }
})

test('a Start and a message naming an image this computer does not keep are refused before anything is spawned or said', async () => {
  const repo = await testRepo()
  const spawned: string[] = []
  const strict = localHost({ plugins: fakePlugins(), host: 'this-box', spawnSession: async () => void spawned.push('run'), spawnResume: async () => void spawned.push('resume'), ready: async () => ({ problems: [], warnings: [] }), loginFor: async () => undefined, naming: { names: () => false, name: async () => undefined, prepare: async () => {} } })
  const missing = `${'f'.repeat(64)}.png`
  try {
    const project = projectAt(repo)
    await assert.rejects(() => strict.start({ project, prompt: 'look', images: ['/etc/passwd'], options: {} }), /Images are named by the names the dashboard kept them under/)
    await assert.rejects(() => strict.start({ project, prompt: 'look', images: [missing], options: {} }), /An image is no longer on this computer/)
    await assert.rejects(() => strict.steer({ id: 'session-1', project }, { kind: 'message', text: 'and this', images: [missing] }), /An image is no longer on this computer/)
    assert.deepEqual(spawned, [])
  } finally {
    await removeRepo(repo)
  }
})

test('deleting a session stops what it left running first, and nothing of another session (#2608)', async () => {
  const repo = await testRepo()
  try {
    await recordSession(repo, 'session-y')
    const at = (pid: number, sessionId: string) => ({ pid, ppid: 1, pgid: pid, startTicks: pid, startedAt: '2026-01-01T00:00:00.000Z', command: 'python3 -m http.server', sessionId, ports: [], ownNetwork: false })
    const processes = [at(500, 'session-y'), at(600, 'session-z')]
    const signals: [number, string][] = []
    const deleting = localHost({ plugins: fakePlugins(), host: 'this-box', leftovers: { scan: async () => processes, kill: (pid, signal) => void signals.push([pid, signal]), wait: async () => {} } })
    await deleting.delete!({ id: 'session-y', project: projectAt(repo) })
    assert.deepEqual(signals, [
      [-500, 'SIGTERM'],
      [-500, 'SIGKILL'],
    ])
    assert.equal(await findSession(repo, 'session-y'), undefined)
  } finally {
    await removeRepo(repo)
  }
})

test("a project's sessions as a list reads them: its own, as their records say them; those with no project, asked with none", async () => {
  const repo = await testRepo()
  try {
    await recordSession(repo, '2026-01-01T00-00-00-000Z', 'done')
    const [session, ...others] = await here.list(projectAt(repo))
    assert.deepEqual([session?.id, session?.status, session?.project, others.length], ['2026-01-01T00-00-00-000Z', 'done', 'shop', 0])
    assert.equal((await here.list(undefined)).some(({ id }) => id === session!.id), false)
  } finally {
    await removeRepo(repo)
  }
})
