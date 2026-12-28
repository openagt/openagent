import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { withLockFile } from './lock-file.js'

test("the lock: a live holder is waited for, a dead one's is taken over, a wait past the budget fails without running the task", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'lock-file-')))
  const lock = join(dir, 'locks', 'shop.lock')
  try {
    assert.equal(await withLockFile(lock, {}, async () => 'made with its folder'), 'made with its folder')
    // Held by a live process: the task waits until it lets go.
    await writeFile(lock, '424242 held')
    setTimeout(() => void rm(lock, { force: true }), 300)
    const started = Date.now()
    await withLockFile(lock, { isAlive: () => true }, async () => {})
    assert.ok(Date.now() - started >= 250, 'the task waited for the holder')
    // Held by a process that is gone: taken over at once.
    await writeFile(lock, '424242 dead')
    assert.equal(await withLockFile(lock, { isAlive: () => false }, async () => 'over a dead holder'), 'over a dead holder')
    // Held past the wait: the task never runs.
    await writeFile(lock, '424242 held')
    await assert.rejects(withLockFile(lock, { isAlive: () => true, waitMs: 200 }, async () => assert.fail('ran')), /another process has held/)
    assert.equal(await readFile(lock, 'utf8'), '424242 held', "another holder's lock is never removed")
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('tasks of one process take the lock in the order they asked, one that fails not stopping the next', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'lock-file-')))
  const ran: number[] = []
  try {
    const tasks = [0, 1, 2].map(n =>
      withLockFile(join(dir, 'a.lock'), {}, async () => {
        await new Promise(resolve => setTimeout(resolve, 20 - n * 10))
        ran.push(n)
        if (n === 1) throw new Error('one broke')
      }),
    )
    assert.deepEqual((await Promise.allSettled(tasks)).map(task => task.status), ['fulfilled', 'rejected', 'fulfilled'])
    assert.deepEqual(ran, [0, 1, 2])
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10 })
  }
})
