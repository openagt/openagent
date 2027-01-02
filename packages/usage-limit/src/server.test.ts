import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { settingsIn } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import type { RpcComputerHost } from '@openagt/ui/rpc'
import { limits, saveLimits } from './server.js'

const host = (): RpcComputerHost => ({ settings: settingsIn(memoryStore()) }) as RpcComputerHost
const left = { on: true, at: 30 } as const
const speed = { on: false, at: 'slow-down-a-little' } as const

test('each change is kept beside the others, also those saved at the same moment', async () => {
  const on = host()
  assert.deepEqual(await limits(on, {}), {})
  await Promise.all([saveLimits(on, { scope: 'claude', limits: { left } }), saveLimits(on, { scope: 'claude', limits: { speed } }), saveLimits(on, { scope: 'claude:own', limits: { left } })])
  assert.deepEqual(await limits(on, {}), { claude: { left, speed }, 'claude:own': { left } })
})

test('what is no limit, or on no accounts, is refused, and the next change is saved all the same', async () => {
  const on = host()
  for (const input of [{ scope: 'gemini', limits: { left } }, { scope: 'claude', limits: {} }, { scope: 'claude', limits: { left: { on: true, at: 33 } } }] as Parameters<typeof saveLimits>[1][]) await assert.rejects(async () => saveLimits(on, input), /these are no limits on accounts/)
  await saveLimits(on, { scope: 'all', limits: { left } })
  assert.deepEqual(await limits(on, {}), { all: { left } })
})
