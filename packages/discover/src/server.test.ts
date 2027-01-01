import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rpcKind, type RpcComputerHost } from '@openagt/ui/rpc'
import { computerRpcHost } from '@openagt/ui/testing'
import { memorySettings } from '@openagt/plugins/testing'
import { OPENED, VISITED } from './seen.js'
import { openTip, seen, visitPage } from './server.js'

// What a person has seen of the tips, against settings kept in memory.

test('reading what was seen only reads; opening a tip or the page changes it', () => {
  assert.deepEqual([seen, openTip, visitPage].map(rpcKind), ['read', 'act', 'act'])
})

test('nothing is seen until the person opens it; a tip opened twice is kept once', async () => {
  const host = computerRpcHost()
  assert.deepEqual(await seen(host, {}), { opened: [], visited: false })
  assert.deepEqual(await openTip(host, { tip: 'team' }), { opened: ['team'], visited: false })
  assert.deepEqual(await openTip(host, { tip: 'team' }), { opened: ['team'], visited: false })
  assert.deepEqual(await visitPage(host, {}), { opened: ['team'], visited: true })
})

test('on a computer shared by a team, each person has their own', () => {
  assert.deepEqual([OPENED.perPerson, VISITED.perPerson], [true, true])
})

test('what is no tip is refused, and one that is no tip any more is passed over', async () => {
  const settings = memorySettings()
  const host: RpcComputerHost = { ...computerRpcHost(), settings }
  await assert.rejects(openTip(host, { tip: 'nothing' } as unknown as { tip: 'team' }), /no tip/)
  await settings.set(OPENED, ['gone', 'plugin-api'] as unknown as ['plugin-api'])
  assert.deepEqual((await seen(host, {})).opened, ['plugin-api'])
})
