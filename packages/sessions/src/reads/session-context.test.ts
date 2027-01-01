import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git'
import { writeSession } from '../record-store.js'
import { listedSessions } from './session-reads.js'

test('the session list says the context cap a session ran with: its pick, none for the full window, and none for a session from before sessions were capped', async () => {
  const git = nodeGitRunner()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-session-context-')))
  const deps = { here: 'test', isAlive: () => true, agents: async () => [] }
  const capOf = async (id: string, runner: Record<string, unknown>): Promise<number | undefined> => {
    assert.equal((await writeSession(root, { id, startedAt: '2026-12-03T16:41:27.724Z', status: 'done', driver: 'claude-code', caller: { runner: { host: 'here', ...runner } } }, [])).ok, true)
    return (await listedSessions(root, 'test', { ids: [id] }, deps))[0]?.contextCap
  }
  try {
    await git(['init', '-b', 'main'], root)
    assert.equal(await capOf('2026-12-03T16-41-27-724Z', { context: 500_000 }), 500_000)
    assert.equal(await capOf('2026-12-03T16-41-28-724Z', { context: 'full' }), undefined)
    // Recorded before a session kept its pick: it ran on the model's full window.
    assert.equal(await capOf('2026-12-02T10-00-00-000Z', {}), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the session list says the scheduler's command a session was started for on its own, nobody asking, as its mark keeps it; none for any other session", async () => {
  const git = nodeGitRunner()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-session-scheduled-')))
  const deps = { here: 'test', isAlive: () => true, agents: async () => [] }
  const scheduledOf = async (id: string, runner: Record<string, unknown>): Promise<string | undefined> => {
    assert.equal((await writeSession(root, { id, startedAt: '2026-12-03T16:41:27.724Z', status: 'done', driver: 'claude-code', caller: { runner: { host: 'here', ...runner } } }, [])).ok, true)
    return (await listedSessions(root, 'test', { ids: [id] }, deps))[0]?.scheduled
  }
  try {
    await git(['init', '-b', 'main'], root)
    assert.equal(await scheduledOf('2026-12-03T16-41-27-724Z', { scheduled: 'update-tickets' }), 'update-tickets')
    assert.equal(await scheduledOf('2026-12-03T16-41-28-724Z', {}), undefined)
    assert.equal(await scheduledOf('2026-12-03T16-41-29-724Z', { scheduled: 'Not a name' }), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the session list says the model and the effort a session goes on with: the ones a message picked since it started, over the ones it was asked at its start; the record's effort where the pick left it to the model", async () => {
  const git = nodeGitRunner()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-session-picked-')))
  const deps = { here: 'test', isAlive: () => true, agents: async () => [] }
  const agentOf = async (id: string, runner: Record<string, unknown>, ran: { model: string; effort?: string }) => {
    const options = { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }
    assert.equal((await writeSession(root, { id, startedAt: '2026-12-22T10:00:00.000Z', status: 'done', driver: 'claude-code', ...ran, caller: { options, runner: { host: 'here', ...runner } } }, [])).ok, true)
    return (await listedSessions(root, 'test', { ids: [id] }, deps))[0]?.options?.['agent-driver']
  }
  try {
    await git(['init', '-b', 'main'], root)
    assert.deepEqual(await agentOf('2026-12-22T10-00-00-000Z', {}, { model: 'claude-opus-5-5', effort: 'high' }), { driver: 'claude-code', model: 'opus', effort: 'high' }, 'none picked: as it was asked')
    assert.deepEqual(await agentOf('2026-12-22T10-00-01-000Z', { picked: { model: 'fable', effort: 'low' } }, { model: 'claude-fable-5-2', effort: 'low' }), { driver: 'claude-code', model: 'fable', effort: 'low' })
    assert.deepEqual(await agentOf('2026-12-22T10-00-02-000Z', { picked: { model: 'fable' } }, { model: 'claude-fable-5-2', effort: 'medium' }), { driver: 'claude-code', model: 'fable', effort: 'medium' }, "the model's own level, as its agent said it")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
