import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFile, stat } from 'node:fs/promises'
import { acquireSessionLock, handOverSessionLock, lockHolder, releaseSessionLock, sessionLockPath } from './session-lock.js'
import { git, removeRepo, testRepo } from './test-repo.js'

// The session's lock on a real repository: one holder at a time, a dead holder holds nothing, a
// detached session's parent hands it to the session's process.

test('a free lock is taken; a live holder is waited for; a dead one holds nothing; its own pid is its own', async () => {
  const repo = await testRepo()
  try {
    const alive = new Set([10, 11])
    const isAlive = (pid: number) => alive.has(pid)
    await acquireSessionLock(repo, 'r', { pid: 10, isAlive })
    assert.equal(await lockHolder(repo, 'r', isAlive), 10)
    await acquireSessionLock(repo, 'r', { pid: 10, isAlive })

    let taken = false
    const waiting = acquireSessionLock(repo, 'r', { pid: 11, isAlive, pollMs: 10 }).then(() => (taken = true))
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(taken, false, 'held by a live process')
    alive.delete(10)
    await waiting
    assert.equal(await lockHolder(repo, 'r', isAlive), 11, 'a dead holder is taken over')

    await releaseSessionLock(repo, 'r', 10)
    assert.equal(await lockHolder(repo, 'r', isAlive), 11, 'only the holder lets it go')
    await releaseSessionLock(repo, 'r', 11)
    assert.equal(await stat(sessionLockPath(repo, 'r')).then(() => true, () => false), false)
    assert.equal((await git(['status', '--porcelain'], repo)).trim(), '', 'the lock never dirties the tree')
  } finally {
    await removeRepo(repo)
  }
})

test("a parent hands the lock to the session's process; a hand-over from a process that does not hold it changes nothing", async () => {
  const repo = await testRepo()
  try {
    await acquireSessionLock(repo, 'r', { pid: 20, isAlive: () => true })
    await handOverSessionLock(repo, 'r', 99, 21)
    assert.equal((await readFile(sessionLockPath(repo, 'r'), 'utf8')).trim(), '20')
    await handOverSessionLock(repo, 'r', 20, 21)
    assert.equal((await readFile(sessionLockPath(repo, 'r'), 'utf8')).trim(), '21')
    // The session's process finds its own pid there and goes on at once.
    await acquireSessionLock(repo, 'r', { pid: 21, isAlive: () => true, pollMs: 60_000 })
  } finally {
    await removeRepo(repo)
  }
})
