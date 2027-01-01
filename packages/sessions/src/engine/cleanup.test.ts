import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanupSessions } from './cleanup.js'
import { acquireSessionLock, releaseSessionLock, sessionStderrPath } from './session-lock.js'
import { git, removeRepo, testRepo } from './test-repo.js'

// The clean-up of a project removed with its files (sessions's `projectRemoved`), on a real repository with a real remote: the tool's own files go, and nothing else
// in the project or on the remote changes.

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)
const excludeOf = (repo: string): Promise<string> => readFile(join(repo, '.git', 'info', 'exclude'), 'utf8').catch(() => '')

/** What a clean-up must leave as it found it: the remote's branches, every local branch, the working tree. */
async function outside(repo: string): Promise<string> {
  return [await git(['ls-remote', 'origin'], repo), await git(['for-each-ref', 'refs/heads'], repo), await git(['status', '--porcelain'], repo)].join('---\n')
}

/** A session that came and went: its lock taken and let go, its stderr file left. */
async function ranOnce(repo: string, id: string): Promise<void> {
  await acquireSessionLock(repo, id, { pid: 10, isAlive: () => true })
  await writeFile(sessionStderrPath(repo, id), 'a warning\n')
  await releaseSessionLock(repo, id, 10)
}

test('the sessions\' files, the directory and the rule hiding it go; the project and the remote stay as they were', async () => {
  const repo = await testRepo()
  try {
    const before = await outside(repo)
    await ranOnce(repo, 'r1')
    assert.match(await excludeOf(repo), /^\/\.agent-runner$/m)

    assert.deepEqual(await cleanupSessions(repo), { ok: true, removed: ['.agent-runner/sessions', '.agent-runner'], kept: [] })
    assert.equal(await exists(join(repo, '.agent-runner')), false)
    assert.doesNotMatch(await excludeOf(repo), /agent-runner/)
    assert.equal(await outside(repo), before)

    assert.deepEqual(await cleanupSessions(repo), { ok: true, removed: [], kept: [] }, 'a second pass finds nothing')
  } finally {
    await removeRepo(repo)
  }
})

test('the settings file is the person\'s and stays, with the directory and the rule hiding it; a stranger\'s file stays too', async () => {
  const repo = await testRepo()
  try {
    await ranOnce(repo, 'r1')
    await writeFile(join(repo, '.agent-runner', 'config.yml'), 'personal:\n  memory: off\n')
    await writeFile(join(repo, '.agent-runner', 'notes.txt'), 'mine\n')

    assert.deepEqual(await cleanupSessions(repo), {
      ok: true,
      removed: ['.agent-runner/sessions'],
      kept: [
        { path: '.agent-runner/config.yml', reason: 'your settings for agent-runner' },
        { path: '.agent-runner/notes.txt', reason: 'not made by agent-runner' },
      ],
    })
    assert.deepEqual((await readdir(join(repo, '.agent-runner'))).sort(), ['config.yml', 'notes.txt'])
    assert.equal(await readFile(join(repo, '.agent-runner', 'config.yml'), 'utf8'), 'personal:\n  memory: off\n')
    assert.match(await excludeOf(repo), /^\/\.agent-runner$/m, 'what stays is still hidden from git')
    assert.equal((await git(['status', '--porcelain'], repo)).trim(), '')
  } finally {
    await removeRepo(repo)
  }
})

test('while a session\'s process is alive nothing is removed', async () => {
  const repo = await testRepo()
  try {
    await ranOnce(repo, 'r1')
    await acquireSessionLock(repo, 'r2', { pid: 11, isAlive: () => true })
    assert.deepEqual(await cleanupSessions(repo, { isAlive: pid => pid === 11 }), { ok: false, reason: 'running', sessions: ['r2'] })
    assert.deepEqual((await readdir(join(repo, '.agent-runner', 'sessions'))).sort(), ['r1.stderr', 'r2.lock'])

    // The process died: its lock holds nothing.
    assert.deepEqual(await cleanupSessions(repo, { isAlive: () => false }), { ok: true, removed: ['.agent-runner/sessions', '.agent-runner'], kept: [] })
  } finally {
    await removeRepo(repo)
  }
})

test('files git tracks are never removed', async () => {
  const repo = await testRepo()
  try {
    await mkdir(join(repo, '.agent-runner', 'sessions'), { recursive: true })
    await writeFile(join(repo, '.agent-runner', 'sessions', 'kept.stderr'), 'tracked\n')
    await git(['add', '-f', '.agent-runner/sessions/kept.stderr'], repo)
    await git(['commit', '-q', '-m', 'track a session file'], repo)

    await writeFile(join(repo, '.agent-runner', 'sessions', 'gone.stderr'), 'not tracked\n')
    assert.deepEqual(await cleanupSessions(repo), { ok: true, removed: [], kept: [{ path: '.agent-runner/sessions/kept.stderr', reason: 'git tracks it' }] })
    assert.deepEqual(await readdir(join(repo, '.agent-runner', 'sessions')), ['kept.stderr'])
    assert.equal(await readFile(join(repo, '.agent-runner', 'sessions', 'kept.stderr'), 'utf8'), 'tracked\n')
  } finally {
    await removeRepo(repo)
  }
})

test('only the tool\'s own kinds of file go from the sessions\' directory: a person\'s file there stays, and keeps the directories', async () => {
  const repo = await testRepo()
  try {
    await ranOnce(repo, 'r1')
    await writeFile(join(repo, '.agent-runner', 'sessions', 'notes.txt'), 'mine\n')
    assert.deepEqual(await cleanupSessions(repo), { ok: true, removed: [], kept: [{ path: '.agent-runner/sessions/notes.txt', reason: 'not made by agent-runner' }] })
    assert.deepEqual(await readdir(join(repo, '.agent-runner', 'sessions')), ['notes.txt'])
    assert.match(await excludeOf(repo), /^\/\.agent-runner$/m)
  } finally {
    await removeRepo(repo)
  }
})

test('a link in the directory\'s place is followed nowhere: what it points at is untouched', async () => {
  const repo = await testRepo()
  const elsewhere = await mkdtemp(join(tmpdir(), 'agent-runner-elsewhere-'))
  try {
    await mkdir(join(elsewhere, 'sessions'))
    await writeFile(join(elsewhere, 'sessions', 'r1.stderr'), 'someone else\'s\n')
    await symlink(elsewhere, join(repo, '.agent-runner'))
    assert.deepEqual(await cleanupSessions(repo), { ok: true, removed: [], kept: [{ path: '.agent-runner', reason: 'not made by agent-runner' }] })
    assert.equal(await readFile(join(elsewhere, 'sessions', 'r1.stderr'), 'utf8'), 'someone else\'s\n')
  } finally {
    await removeRepo(repo)
    await rm(elsewhere, { recursive: true, force: true })
  }
})

test('the rule hiding the directory is the repository\'s: it stays while another copy holds one, and a rule this pass removed nothing for stays', async () => {
  const repo = await testRepo()
  try {
    // A project the tool never worked in, with the same rule written by hand.
    await writeFile(join(repo, '.git', 'info', 'exclude'), '/.agent-runner\n')
    assert.deepEqual(await cleanupSessions(repo), { ok: true, removed: [], kept: [] })
    assert.equal(await excludeOf(repo), '/.agent-runner\n')

    // A second clone of the same repository, a project of its own, with the person's settings.
    const other = join(repo, '..', 'other')
    await git(['worktree', 'add', '-q', '-b', 'other', other], repo)
    await mkdir(join(other, '.agent-runner'))
    await writeFile(join(other, '.agent-runner', 'config.yml'), 'personal:\n  memory: off\n')
    await ranOnce(repo, 'r1')
    assert.deepEqual(await cleanupSessions(repo), { ok: true, removed: ['.agent-runner/sessions', '.agent-runner'], kept: [] })
    assert.equal(await excludeOf(repo), '/.agent-runner\n', 'the other copy\'s directory is still hidden')
    assert.equal((await git(['status', '--porcelain'], other)).trim(), '')
  } finally {
    await removeRepo(repo)
  }
})
