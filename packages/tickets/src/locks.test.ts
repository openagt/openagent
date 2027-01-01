import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { join } from 'node:path'
import type { DataFiles } from '@openagt/local-data'
import { applyClaim, applyRelease, lockContent, lockHolder, lockOn } from './locks.js'

const DIR = '/data'

/** A project's data kept in memory. */
function data(files: Record<string, string> = {}): { disk: Map<string, string>; files: DataFiles } {
  const disk = new Map(Object.entries(files).map(([file, md]) => [join(DIR, file), md]))
  return {
    disk,
    files: {
      read: async path => {
        const md = disk.get(path)
        if (md === undefined) throw new Error('ENOENT')
        return md
      },
      write: async (path, content) => void disk.set(path, content),
      remove: async path => void disk.delete(path),
      list: async () => [],
    },
  }
}

test('a claim writes the lock; someone else\'s stands, and one that names nobody readable too', async () => {
  const { disk, files } = data({ 'tickets/a.md': '# a', 'tickets/b.lock.md': 'not a claim' })
  assert.deepEqual(await applyClaim(DIR, 'a.md', 'session-1', files), { ok: true, earlier: [] })
  assert.equal(disk.get(join(DIR, 'tickets/a.lock.md')), 'CLAIMED: session-1\n')
  assert.deepEqual(await applyClaim(DIR, 'a.md', 'session-2', files), { ok: false, holder: 'session-1' })
  assert.deepEqual(await applyClaim(DIR, 'b.md', 'session-2', files), { ok: false })
  assert.equal(disk.get(join(DIR, 'tickets/b.lock.md')), 'not a claim')
  assert.equal(disk.has(join(DIR, 'tickets/b.claims.md')), false, 'a claim that lost is no claim of the ticket')
})

test('a claim names who claimed the ticket before, newest first, each once, however their claim ended', async () => {
  const { files } = data()
  for (const holder of ['session-1', 'session-2', 'session-1', 'session-3']) {
    assert.equal((await applyClaim(DIR, 'a.md', holder, files)).ok, true)
    assert.equal(await applyRelease(DIR, 'a.md', holder, files), 'released')
  }
  assert.deepEqual(await applyClaim(DIR, 'a.md', 'session-4', files), { ok: true, earlier: ['session-3', 'session-1', 'session-2'] })
  assert.deepEqual(await applyClaim(DIR, 'a.md', 'session-4', files), { ok: true, earlier: ['session-3', 'session-1', 'session-2'] }, 'claimed again by its own holder')
})

test('a release frees the lock, only the holder\'s own when one is named', async () => {
  const { files } = data({ 'tickets/a.lock.md': 'CLAIMED: session-1\n' })
  assert.equal(await applyRelease(DIR, 'a.md', 'session-2', files), 'not-holder')
  assert.equal(await applyRelease(DIR, 'a.md', 'session-1', files), 'released')
  assert.equal(await applyRelease(DIR, 'a.md', undefined, files), 'no-lock')
  assert.equal(await lockOn(DIR, 'a.md', files), undefined)
})

test('a lock\'s line and its holder', () => {
  assert.equal(lockHolder(lockContent('session-1')), 'session-1')
  assert.equal(lockHolder('CLAIMED:'), undefined)
  assert.equal(lockHolder('hello'), undefined)
})
