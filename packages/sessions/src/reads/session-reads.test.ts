import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { listedSessions, sessionsChangedHere, type SessionReadsDeps } from './session-reads.js'

// A page asks a project's sessions a dozen times at once: the lists asked while one is being read are answered by that read.

test("a project's sessions are read once for the lists asked at the same moment, again for one asked later, and again once a session was changed from here", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-reads-'))
  try {
    // Each read of the sessions asks the agent providers once: how many reads were made.
    let reads = 0
    const deps: SessionReadsDeps = { here: 'here', isAlive: () => false, agents: async () => (reads++, []) }
    const lists = await Promise.all([listedSessions(dir, 'shop', {}, deps), listedSessions(dir, 'shop', {}, deps), listedSessions(dir, 'shop', { since: '2026-12-01T00:00:00Z' }, deps)])
    assert.deepEqual(lists, [[], [], []])
    assert.equal(reads, 1)
    // Each caller's list is its own: one that changes its own changes no other's.
    assert.notEqual(lists[0], lists[1])
    await listedSessions(dir, 'shop', {}, deps)
    assert.equal(reads, 2)
    // Another project's sessions, and another host's, are read apart.
    await Promise.all([listedSessions(dir, 'shop', {}, deps), listedSessions(dir, 'blog', {}, deps), listedSessions(dir, 'shop', {}, { ...deps })])
    assert.equal(reads, 5)
    // One asked for by its id is read alone, once for all who ask for it at the same moment, whatever else is being read.
    const id = '2026-12-08T10-00-00-000Z'
    await Promise.all([listedSessions(dir, 'shop', {}, deps), listedSessions(dir, 'shop', { ids: [id] }, deps), listedSessions(dir, 'shop', { ids: [id, id] }, deps)])
    assert.equal(reads, 7)
    // A session changed from here while a list is read: a list asked after it is read anew.
    const before = listedSessions(dir, 'shop', {}, deps)
    sessionsChangedHere(deps)
    await Promise.all([before, listedSessions(dir, 'shop', {}, deps)])
    assert.equal(reads, 9)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
