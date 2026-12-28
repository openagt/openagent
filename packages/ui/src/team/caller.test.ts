import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { TeamCaller } from '@openagt/hooks'
import { asCaller, currentCaller } from './caller.js'

// Who a request is for reaches what it calls.

const SULEIMAN: TeamCaller = { login: 'suleimansh', owner: false, owners: ['nitedani'] }

test('the caller reaches what the request calls, now or later, and nothing outside it', async () => {
  assert.equal(currentCaller(), undefined)
  const seen = await asCaller(SULEIMAN, async () => {
    await new Promise(resolve => setTimeout(resolve, 1))
    return currentCaller()
  })
  assert.deepEqual(seen, SULEIMAN)
  assert.equal(currentCaller(), undefined)
})
