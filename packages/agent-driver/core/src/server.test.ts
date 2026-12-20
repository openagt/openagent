import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import filesystem from '@openagt/store-filesystem/module'
import { rpcKind } from '@openagt/hooks/rpc'
import { computerRpcHost } from '@openagt/hooks/testing'
import { callerFromEnv, chainStore, PICKED_AGENT, PICKED_PROFILE, PROFILES, readCallersWith, settingsIn, type TeamCaller } from '@openagt/hooks'
import * as server from './server.js'

test('the server part reads with reads and changes with acts; the accounts change through the command', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(server).map(([name, fn]) => [name, rpcKind(fn)])), {
    agents: 'read',
    picked: 'read',
    defaults: 'read',
    pick: 'act',
    naming: 'read',
    setNaming: 'act',
    list: 'read',
    usage: 'read',
    adding: 'read',
    recheck: 'act',
    states: 'read',
    install: 'act',
    updates: 'read',
    update: 'act',
    keepImage: 'act',
    limitStop: 'read',
    goOn: 'act',
    leftRunning: 'read',
    stopLeftRunning: 'act',
    lowDisk: 'read',
  })
})

test('the pick for every next run is saved as the setting reads it, a part that is no word left out; naming is a switch', async () => {
  const host = computerRpcHost()
  assert.deepEqual(await server.picked(host, {}), {})
  assert.deepEqual(await server.pick(host, { driver: 'codex', model: 'gpt-5', effort: 'not a level' }), { driver: 'codex', model: 'gpt-5' })
  assert.deepEqual(await server.picked(host, {}), { driver: 'codex', model: 'gpt-5' })
  // A run on a profile that names an agent is on the profile's: the one picked for every next run, or the one named.
  await host.settings.set(PROFILES, [{ id: 'reviewer', name: 'Reviewer', options: { 'agent-driver': { driver: 'claude-code', effort: 'high', claude: ['Work'] } } }, { id: 'plain', name: 'Plain', options: {} }])
  await host.settings.set(PICKED_PROFILE, 'reviewer')
  assert.deepEqual(await server.picked(host, {}), { driver: 'claude-code', effort: 'high' })
  assert.deepEqual(await server.picked(host, { profile: 'plain' }), { driver: 'codex', model: 'gpt-5' }, 'a profile that names no agent: the one picked for every next run')
  assert.equal(await server.naming(host, {}), true)
  await server.setNaming(host, { on: false })
  assert.equal(await server.naming(host, {}), false)
})

test("the first switch keeps the active agent's picks made before per-agent settings existed", async () => {
  const host = computerRpcHost()
  const opus = { driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high' }
  await host.settings.set(PICKED_AGENT, opus)
  assert.deepEqual(await server.pick(host, { driver: 'codex', restore: true }), { driver: 'codex' })
  assert.deepEqual(await server.pick(host, { driver: 'claude-code', restore: true }), opus)
})

test("each teammate's launcher keeps their model and effort across a restart, including an override of the active profile", async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-agent-picks-'))
  const callers = new AsyncLocalStorage<TeamCaller>()
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = root
  readCallersWith(() => callers.getStore())
  try {
    const host = () => computerRpcHost({ settings: settingsIn(chainStore([filesystem.hooks['store.backend']!])) })
    const before = host()
    const rom = { login: 'rom', owner: true, first: true as const, owners: ['rom'] }
    const suleiman = { login: 'suleimansh', owner: false, owners: ['rom'] }
    const fable = { driver: 'claude-code', model: 'fable', effort: 'medium' }
    const opus = { driver: 'claude-code', model: 'opus', effort: 'high' }
    await before.settings.set(PROFILES, [{ id: 'review', name: 'Review', options: { 'agent-driver': fable } }])
    await callers.run(suleiman, () => before.settings.set(PICKED_PROFILE, 'review'))
    await Promise.all([
      callers.run(suleiman, () => server.pick(before, opus)),
      callers.run(rom, () => server.pick(before, fable)),
    ])

    const sol = { driver: 'codex', model: 'gpt-6.2-sol', effort: 'high' }
    await callers.run(suleiman, () => server.pick(before, sol))
    await callers.run(rom, () => server.pick(before, { driver: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }))

    const after = host()
    assert.deepEqual(await callers.run(rom, () => server.pick(after, { driver: 'claude-code', restore: true })), fable)
    assert.deepEqual(await callers.run(suleiman, () => server.pick(after, { driver: 'claude-code', restore: true })), opus)
    assert.deepEqual(await callers.run(suleiman, () => server.picked(after, {})), opus)
    assert.deepEqual(await callers.run(rom, () => server.picked(after, { profile: 'review' })), fable)
    assert.deepEqual(await callers.run(suleiman, () => server.pick(after, { driver: 'codex', restore: true })), sol)

    await callers.run(suleiman, () => server.pick(after, { driver: 'codex' }))
    await callers.run(suleiman, () => server.pick(after, { driver: 'claude-code', restore: true }))
    assert.deepEqual(await callers.run(suleiman, () => server.pick(after, { driver: 'codex', restore: true })), { driver: 'codex' }, 'clearing a model also clears it from the agent’s saved pick')
  } finally {
    readCallersWith(callerFromEnv)
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(root, { recursive: true, force: true })
  }
})
