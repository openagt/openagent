import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { projectId } from '@openagt/projects'
import { writeData, writeFileWhole, dataScopeAt } from '@openagt/local-data'
import { SCHEDULED_COMMANDS } from '@openagt/scheduled-agents'
import { memorySettings } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { QUEUE_FILE } from '../names.js'
import { queueEntries, queueTaker } from './server.js'

const git = nodeGitRunner()

test("who takes from the queue is the scheduler's switch and pace for work-queue on this computer, in this project alone", async () => {
  const settings = memorySettings()
  const host = rpcHost({ root: '/work/shop', settings })
  assert.deepEqual(await queueTaker(host, {}), { on: false }, 'nothing switched on')
  const on = '2026-10-03T08:00:00.000Z'
  await settings.set(SCHEDULED_COMMANDS, { [projectId('/work/shop')]: { 'work-queue': { on, pace: { every: '6h', since: on } }, triage: { on } }, [projectId('/work/other')]: { 'work-queue': { on } } })
  assert.deepEqual(await queueTaker(host, {}), { on: true, pace: { every: '6h', since: on } })
  // A pace set while it is off: still off.
  await settings.set(SCHEDULED_COMMANDS, { [projectId('/work/shop')]: { 'work-queue': { pace: { work: true } } } })
  assert.deepEqual(await queueTaker(host, {}), { on: false, pace: { work: true } })
})

test("the entries are the queue's open lines in file order, each with its section's priority, read as the command reads them; a project with no queue has none", async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'queue-server-')))
  try {
    await git(['init', '-q', '-b', 'main'], repo)
    await git(['config', 'user.email', 's@s'], repo)
    await git(['config', 'user.name', 's'], repo)
    await git(['commit', '-q', '--allow-empty', '-m', 'init'], repo)
    const host = rpcHost({ root: repo, settings: memorySettings() })
    assert.deepEqual(await queueEntries(host, {}), [], 'no queue yet')
    await writeData(await dataScopeAt(repo), dir => writeFileWhole(join(dir, QUEUE_FILE), '- On top\n\n## Priority 8\n\n- [Do A](tickets/2026-08-30_a.md)\n- [x] done already\n\n## Later\n\n- someday\n'))
    const placed = [{ entry: 'On top' }, { entry: '[Do A](tickets/2026-08-30_a.md)', priority: 8 }, { entry: 'someday' }]
    assert.deepEqual(await queueEntries(host, {}), placed)
  } finally {
    await rm(repo, { recursive: true, force: true, maxRetries: 10 })
  }
})
