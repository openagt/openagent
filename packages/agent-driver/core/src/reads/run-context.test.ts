import { strict as assert } from 'node:assert'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git-branches'
import { writeRun } from '../record-store.js'
import { listedRuns } from './run-reads.js'

test('the run list says the context cap a run ran with: its pick, none for the full window, and none for a run from before sessions were capped', async () => {
  const git = nodeGitRunner()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-run-context-')))
  const deps = { host: 'here', here: 'test', isAlive: () => true, agents: async () => [] }
  const capOf = async (id: string, runner: Record<string, unknown>): Promise<number | undefined> => {
    assert.equal((await writeRun(root, { id, startedAt: '2026-12-03T16:41:27.724Z', status: 'done', driver: 'claude-code', caller: { runner: { host: 'here', ...runner } } }, [])).ok, true)
    return (await listedRuns(root, 'test', { ids: [id] }, deps))[0]?.contextCap
  }
  try {
    await git(['init', '-b', 'main'], root)
    assert.equal(await capOf('2026-12-03T16-41-27-724Z', { context: 500_000 }), 500_000)
    assert.equal(await capOf('2026-12-03T16-41-28-724Z', { context: 'full' }), undefined)
    // Recorded before a run kept its pick: it ran on the model's full window.
    assert.equal(await capOf('2026-12-02T10-00-00-000Z', {}), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the run list says the scheduler's command a run was started for on its own, nobody asking, as its mark keeps it; none for any other run", async () => {
  const git = nodeGitRunner()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-run-scheduled-')))
  const deps = { host: 'here', here: 'test', isAlive: () => true, agents: async () => [] }
  const scheduledOf = async (id: string, runner: Record<string, unknown>): Promise<string | undefined> => {
    assert.equal((await writeRun(root, { id, startedAt: '2026-12-03T16:41:27.724Z', status: 'done', driver: 'claude-code', caller: { runner: { host: 'here', ...runner } } }, [])).ok, true)
    return (await listedRuns(root, 'test', { ids: [id] }, deps))[0]?.scheduled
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
