import '../../../../scripts/only-by-test-node.mjs'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { prStates, type GitHostRequest } from '@openagt/github'
import { FRESH_WAIT_MS, KEPT_MOST_MS, forgetKept, keptRead, somethingChanged } from './kept-reads.js'

/** A promise resolved by hand: a slow read is slow on purpose, not by sleeping. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => forgetKept())

test('a read with nothing kept is waited for, however long it takes', async () => {
  const slow = deferred<string>()
  const asked = keptRead('k', () => slow.promise)
  setTimeout(() => slow.resolve('first'), FRESH_WAIT_MS * 2)
  assert.equal(await asked, 'first')
})

test('a fresh answer that comes in time is the answer, never the kept one', async () => {
  await keptRead('k', async () => 'old')
  assert.equal(await keptRead('k', async () => 'new'), 'new')
})

test('a slow read is answered by the last answer, and the fresh one is kept for the next ask', async () => {
  await keptRead('k', async () => 'old')
  const slow = deferred<string>()
  const started = Date.now()
  assert.equal(await keptRead('k', () => slow.promise), 'old')
  assert.ok(Date.now() - started < FRESH_WAIT_MS * 3)
  slow.resolve('new')
  await new Promise(resolve => setImmediate(resolve))
  const slower = deferred<string>()
  assert.equal(await keptRead('k', () => slower.promise), 'new')
})

test('asks while a read is on its way share it', async () => {
  let calls = 0
  const slow = deferred<string>()
  const read = (): Promise<string> => {
    calls++
    return slow.promise
  }
  const both = Promise.all([keptRead('k', read), keptRead('k', read)])
  slow.resolve('one')
  assert.deepEqual(await both, ['one', 'one'])
  assert.equal(calls, 1)
})

test('after a change made here, the kept answer never stands in: the fresh one is waited for', async () => {
  await keptRead('k', async () => 'before')
  somethingChanged()
  const slow = deferred<string>()
  const asked = keptRead('k', () => slow.promise)
  setTimeout(() => slow.resolve('after'), FRESH_WAIT_MS * 2)
  assert.equal(await asked, 'after')
})

test('a read asked before a change answers nobody who asks after it', async () => {
  const before = deferred<string>()
  const first = keptRead('k', () => before.promise)
  somethingChanged()
  const second = keptRead('k', async () => 'after')
  before.resolve('before')
  assert.equal(await first, 'before')
  assert.equal(await second, 'after')
  // Nor is it kept: the answer kept is the one read after the change.
  const slow = deferred<string>()
  assert.equal(await keptRead('k', () => slow.promise), 'after')
})

test('an answer kept too long is not shown: the fresh one is waited for', async () => {
  let now = 0
  await keptRead('k', async () => 'old', () => now)
  now = KEPT_MOST_MS + 1
  const slow = deferred<string>()
  const asked = keptRead('k', () => slow.promise, () => now)
  setTimeout(() => slow.resolve('new'), FRESH_WAIT_MS * 2)
  assert.equal(await asked, 'new')
})

test('a read that fails answers with the kept answer, and fails with none', async () => {
  await assert.rejects(keptRead('none', () => Promise.reject(new Error('down'))), /down/)
  await keptRead('k', async () => 'old')
  assert.equal(await keptRead('k', () => Promise.reject(new Error('down'))), 'old')
})

test('each key is its own: one person never answers another', async () => {
  await keptRead('onWaiting:ada', async () => 'for ada')
  const slow = deferred<string>()
  const asked = keptRead('onWaiting:bob', () => slow.promise)
  setTimeout(() => slow.resolve('for bob'), FRESH_WAIT_MS * 2)
  assert.equal(await asked, 'for bob')
})

test('a pull request that moved is never answered by what was read before it: "Waiting on human" read on it is waited for, as the session\'s own page is (#2619 waited 15 s)', async () => {
  const request: GitHostRequest = { number: 2619, url: 'https://github.com/o/r/pull/2619', state: 'open', title: 'A fix', draft: false, branch: 'agent-fix', head: 'abc', createdAt: '2026-12-01T10:00:00Z' }
  const read = (state: GitHostRequest['state']) => prStates('/moved', async () => ({ requests: async () => ({ ok: true as const, requests: [{ ...request, state }] }) }))
  await read('open')
  await keptRead('waiting', async () => 'open')
  // Read again and the same: the kept answer still stands in for a slow read.
  await read('open')
  assert.equal(await keptRead('waiting', () => new Promise<string>(() => {})), 'open')
  // Merged: what the lists read on it waits for the fresh answer.
  await read('merged')
  assert.equal(await keptRead('waiting', () => new Promise<string>(resolve => setTimeout(() => resolve('merged'), FRESH_WAIT_MS * 2))), 'merged')
})
