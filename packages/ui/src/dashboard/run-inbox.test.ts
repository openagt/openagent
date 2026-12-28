import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fakeSessions } from '../test-sessions.js'
import { provideTestContext } from '../dashboard-rpc/test-context.js'
import { SESSIONS_ID } from '../project-address.js'
import { sayToRun } from './run-inbox.js'

// What a person says to a run goes to this computer's sessions, with the run and its project; what
// they refuse is said in their words. Their own way with a working run and an ended one is
// `@openagt/sessions`' (`engine/host.test.ts`).

test('a line goes to the sessions with the run and its project, and a session with no project names none', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-run-inbox-')))
  const sessions = fakeSessions()
  provideTestContext({ sessions })
  try {
    const { id } = await sessions.start({ prompt: 'fix it', options: {} })
    assert.deepEqual(await sayToRun('shop', dir, id, { kind: 'message', text: 'also add tests', publish: 'pr' }), { ok: true })
    assert.deepEqual(sessions.steered, [{ id, line: { kind: 'message', text: 'also add tests', publish: 'pr' } }])
    const asked: unknown[] = []
    provideTestContext({ sessions: { ...sessions, steer: async (run, line) => void asked.push([run, line]) } })
    await sayToRun(SESSIONS_ID, dir, id, { kind: 'now' })
    await sayToRun('shop', dir, id, { kind: 'now' })
    assert.deepEqual(asked, [
      [{ id }, { kind: 'now' }],
      [{ id, project: { id: 'shop', name: basename(dir), dir } }, { kind: 'now' }],
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('what the sessions refuse is said in their own words', async () => {
  provideTestContext({ sessions: { ...fakeSessions(), steer: async () => { throw new Error('no run r1 in this project') } } })
  assert.deepEqual(await sayToRun('shop', '/work/shop', 'r1', { kind: 'message', text: 'go on' }), { ok: false, error: 'no run r1 in this project' })
})
