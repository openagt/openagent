import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import { rpcHost } from '@openagt/ui/testing'
import { owedPath, updateOwed } from './owed.js'
import { owed } from './server.js'

// What a session's page reads of what the session owes on GitHub.

test("a session's page reads what the session owes, in the project's folder; an id that names no session of the project reads nothing", async () => {
  const root = await mkdtemp(join(tmpdir(), 'owed-server-'))
  try {
    const line = { url: 'https://github.com/o/r/pull/1#discussion_r1', said: '@rom on #1, a.ts line 3: Why?', handed: '2026-12-06T15:00:00.000Z' }
    await updateOwed(owedPath(root, 'r1'), () => [line])
    // An id from a page that names no session, whose list would be a file of another name: never read.
    await updateOwed(owedPath(root, '../r1'), () => [line])
    const host = rpcHost({ root, plugins: pluginsWithSessions({ list: async (_project, wanted) => (wanted?.ids?.includes('r1') ? [sessionSummary({ id: 'r1' })] : []) }) })
    assert.deepEqual(await owed(host, { sessionId: 'r1' }), [line])
    assert.deepEqual(await owed(host, { sessionId: '../r1' }), [])
    assert.deepEqual(await owed(host, { sessionId: 7 as unknown as string }), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
