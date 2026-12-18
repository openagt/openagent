import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RpcComputerHost } from '@openagt/hooks/rpc'
import { readSafety } from './safety.js'
import { remove, resize, setSafeMode, setUp, start, stop } from './server.js'

test("on a machine shared by a team, only its owner switches Safe Mode and sets up, starts, stops, resizes or deletes the VM", async () => {
  const member = { caller: { login: 'bob', owner: false, teamOwner: 'ann' } } as unknown as RpcComputerHost
  const size = { cpus: 2, memory: 4, disk: 20 }
  const before = readSafety()
  const answers = await Promise.all([setSafeMode(member, { on: !before.safeMode }), setUp(member, { size, password: 'x' }), start(member, {}), stop(member, {}), resize(member, { size }), remove(member, {})])
  for (const answer of answers) assert.deepEqual(answer, { ok: false, error: 'Only @ann changes this.' })
  assert.deepEqual(readSafety(), before, 'nothing was changed')
})
