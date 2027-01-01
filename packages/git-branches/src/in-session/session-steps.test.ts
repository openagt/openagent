import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeDriver, type Driver } from '@openagt/agent-driver'
import type { GitRunner } from '@openagt/git'
import { worktreePath } from '@openagt/sessions/folder'
import { committingDriver, findSession, git, NOW, readUntimedDiary, removeRepo, resumeSession, runCommand, STOPPED_DETAIL, testRepo } from '@openagt/sessions/testing/session'
import { testSession } from './support.js'

// A session whose checkout is not made, or is as the session is stopped: its end, its record, and what is kept.

/** An agent that must never start: the session ends before its turns. */
const unstarted = (started: { yes: boolean }): Driver => ({ id: 'fake', start: async opts => ((started.yes = true), new FakeDriver({ turns: [{ text: 'Done.' }] }).start(opts)) })

test('a session whose checkout cannot be made is recorded failed, saying which step failed and why, and its agent never starts', async () => {
  const repo = await testRepo()
  try {
    const started = { yes: false }
    const outcome = await runCommand(repo, { prompt: '/work-queue', base: 'no-such-branch', driver: unstarted(started), now: () => NOW, ...testSession() })
    assert.equal(outcome.status, 'failed')
    assert.match(outcome.detail ?? '', /^make the checkout: .*no-such-branch/)
    assert.deepEqual(outcome.checkout, { reclaimed: false, reason: 'no checkout' })
    assert.equal(started.yes, false)
    assert.equal((await findSession(repo, outcome.id))?.status, 'failed')
    assert.deepEqual(await readUntimedDiary(repo, outcome.id), [{ kind: 'ended', status: 'failed', detail: outcome.detail }])
  } finally {
    await removeRepo(repo)
  }
})

test('a session stopped while its checkout is made is not started: the agent never runs, the session is recorded stopped, and the checkout is kept for its next message', async () => {
  const repo = await testRepo()
  try {
    // The signal comes while git makes the checkout: without the session's handler, it would end this test's own process.
    const signalling: GitRunner = async (args, cwd) => {
      const out = await git(args, cwd)
      if (args[0] === 'worktree' && args[1] === 'add') {
        process.kill(process.pid, 'SIGINT')
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      return out
    }
    const started = { yes: false }
    const outcome = await runCommand(repo, { prompt: '/work-queue', driver: unstarted(started), now: () => NOW, ...testSession({ git: signalling }) })
    assert.equal(outcome.status, 'stopped', outcome.detail)
    assert.equal(outcome.detail, STOPPED_DETAIL)
    assert.equal(started.yes, false, 'the steps still to prepare the session, and its turns, are skipped')
    assert.deepEqual(outcome.checkout, { reclaimed: false, reason: 'next-message' })
    assert.equal(await stat(worktreePath(repo, outcome.id)).then(() => true, () => false), true)
    const card = await findSession(repo, outcome.id)
    assert.equal(card?.status, 'stopped')
    assert.equal(card?.branch, `agent-${outcome.id}`)
    assert.deepEqual(await readUntimedDiary(repo, outcome.id), [{ kind: 'ended', status: 'stopped', detail: STOPPED_DETAIL }])
  } finally {
    await removeRepo(repo)
  }
})

test('a continued session whose checkout cannot be made is recorded failed, its record going on from what it held', async () => {
  const repo = await testRepo()
  const elsewhere = await mkdtemp(join(tmpdir(), 'agent-runner-elsewhere-'))
  try {
    const first = await runCommand(repo, { prompt: 'fix it', driver: committingDriver(), now: () => NOW, ...testSession() })
    assert.equal(first.status, 'done')
    assert.equal(first.branch, 'agent-fix-it')
    const before = await readUntimedDiary(repo, first.id)
    // The checkout the session kept is gone, and its branch is checked out somewhere else now: git gives it no second checkout.
    await git(['worktree', 'remove', worktreePath(repo, first.id)], repo)
    await git(['worktree', 'add', join(elsewhere, 'tree'), 'agent-fix-it'], repo)

    const started = { yes: false }
    const outcome = await resumeSession(repo, { id: first.id, text: 'one more thing', driver: unstarted(started), now: () => NOW, ...testSession() })
    assert.equal(outcome.status, 'failed')
    assert.match(outcome.detail ?? '', /^make the checkout: /)
    assert.equal(started.yes, false)
    const card = await findSession(repo, first.id)
    assert.equal(card?.status, 'failed')
    assert.equal(card?.branch, 'agent-fix-it', 'the branch the record names is still there')
    assert.deepEqual(await readUntimedDiary(repo, first.id), [...before, { kind: 'ended', status: 'failed', detail: outcome.detail }])
  } finally {
    await git(['worktree', 'remove', '--force', join(elsewhere, 'tree')], repo).catch(() => '')
    await rm(elsewhere, { recursive: true, force: true })
    await removeRepo(repo)
  }
})
