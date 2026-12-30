import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { AGENT_ID_ENV } from '@openagt/sessions/folder'
import { pluginsWithSessions } from '@openagt/sessions/testing'
import { computerRpcHost, fakeApp } from '@openagt/ui/testing'
import { rpcKind } from '@openagt/ui/rpc'
import { readEarlier } from './history.js'
import { measuring, monitor } from './lifecycle.js'
import type { Look } from './monitor.js'
import { now, past, pointsOf } from './server.js'

// The server part over the plugin's own life: on this computer, a process of a session's spinning.

const look = (at: number, given: Partial<Look> = {}): Look => ({ at, agents: 0.5, other: 0.25, runnable: 6, cpus: 4, memory: { total: 100, used: 60 }, agentsMemory: 20, sessions: new Map(), ...given })

test('a point is half a minute of looks, on average; the last is the last look alone, as the figures beside the graph are', () => {
  assert.deepEqual(pointsOf([look(0), look(5_000, { agents: 0.25, runnable: 2 }), look(30_000, { runnable: 0 }), look(35_000, { agents: 0.1 })]), [
    { at: 5_000, agents: 1.5, other: 1, waiting: 1, agentsMemory: 20, otherMemory: 40 },
    { at: 30_000, agents: 2, other: 1, waiting: 0, agentsMemory: 20, otherMemory: 40 },
    { at: 35_000, agents: 0.4, other: 1, waiting: 2, agentsMemory: 20, otherMemory: 40 },
  ])
  assert.deepEqual(pointsOf([]), [])
})

test('both only read; off, or before the first look, there is nothing to say', async () => {
  assert.deepEqual([now, past].map(rpcKind), ['read', 'read'])
  assert.deepEqual([await now(computerRpcHost(), {}), await past(computerRpcHost(), {})], [null, null])
})

test('on, it measures: a session at work is named, one this dashboard does not know is counted, and the days before come from the logs', { skip: process.platform !== 'linux' && 'whose a process is, is known on Linux alone' }, async () => {
  const [known, unknown] = ['2026-12-30T10-00-00-000Z', '2026-12-30T11-00-00-000Z']
  const dir = join(tmpdir(), 'shop')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'README.md'), '# shop\n')
  const project = { id: 'p1', name: 'shop', dir }
  const plugins = pluginsWithSessions({
    list: async (of, wanted) => (of?.id === 'p1' && (wanted?.ids?.includes(known) ?? true) ? [{ id: known, status: 'working', startedAt: '2026-12-30T10:00:00.000Z', prompt: 'spin', title: 'Spin', computer: hostname() }] : []),
  })
  const spinning = [known, unknown].map(id => spawn(process.execPath, ['-e', 'while (true);'], { env: { ...process.env, [AGENT_ID_ENV]: id }, stdio: 'ignore' }))
  const stop = new AbortController()
  const app = fakeApp({ projects: async () => [project], plugins, signal: stop.signal })
  const life = measuring({ earlierAfterMs: 0 })
  try {
    await life.started!(app)
    const host = computerRpcHost({ projects: async () => [project], plugins })
    let seen = await now(host, {})
    for (const until = Date.now() + 20_000; seen === null && Date.now() < until; seen = await now(host, {})) await wait(200)
    assert.ok(seen, 'the first look came')
    assert.deepEqual(seen.sessions.map(({ id, projectId, projectName, name }) => ({ id, projectId, projectName, name })), [{ id: known, projectId: 'p1', projectName: 'shop', name: 'Spin' }])
    assert.ok(seen.more.sessions >= 1)
    // Each spins on a CPU of its own; a busy computer may give it less.
    assert.ok(seen.sessions[0]!.cpu > 0.2 / seen.cpus && seen.sessions[0]!.cpu < 1.2 / seen.cpus, `${seen.sessions[0]!.cpu * seen.cpus} of a CPU`)
    assert.ok(seen.sessions[0]!.memory > 1024 ** 2)
    assert.ok(seen.disk && seen.disk.total > 0)
    assert.equal(seen.verdict.enough, undefined)
    const months = await past(host, {})
    assert.equal(months?.cpus, seen.cpus)
    for (const until = Date.now() + 5_000; (await readEarlier()) === undefined && Date.now() < until; ) await wait(50)
    assert.deepEqual(await readEarlier(), {}, 'counted once; the session here has no log')
  } finally {
    for (const one of spinning) one.kill('SIGKILL')
    stop.abort()
    await life.stopping!({ pause: false }, app)
  }
  assert.equal(monitor(), undefined)
})
