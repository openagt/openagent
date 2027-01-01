import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { worktreePath } from '../folder/own-folder.js'
import { nodeGitRunner } from '@openagt/git'
import { liveDir } from '../engine/live-card.js'
import { writeSession } from '../record-store.js'
import { logCardFile } from '@openagt/agent-driver'
import { listedSessions } from './session-reads.js'

test('the session list reads the recorded coding account with the model and refreshes it from the live card', async () => {
  const git = nodeGitRunner()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-session-account-')))
  const id = '2026-12-03T16-41-27-724Z'
  const card = { id, startedAt: '2026-12-03T16:41:27.724Z', driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high' }
  const deps = { here: 'test', isAlive: () => true, agents: async () => [] }
  const read = async () => (await listedSessions(root, 'test', { ids: [id] }, deps))[0]
  try {
    await git(['init', '-b', 'main'], root)
    await git(['config', 'user.email', 'dev@example.com'], root)
    assert.equal((await writeSession(root, { ...card, status: 'done', account: 'Suleiman' }, [])).ok, true)
    assert.deepEqual((await read())?.agent, { id: 'claude-code', model: 'claude-opus-5-5', effort: 'high', account: 'Suleiman' })
    assert.equal((await read())?.status, 'done')

    const checkout = worktreePath(root, id)
    await mkdir(liveDir(checkout), { recursive: true })
    const live = join(liveDir(checkout), logCardFile(id))
    await writeFile(live, JSON.stringify({ ...card, status: 'running' }))
    assert.equal((await read())?.agent?.account, 'Suleiman')
    await writeFile(live, JSON.stringify({ ...card, status: 'running', account: 'Rom' }))
    assert.equal((await read())?.agent?.account, 'Rom')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
