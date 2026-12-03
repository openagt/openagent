import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { setDashboardContext } from './context.js'
import { testDashboardContext } from './test-context.js'
import { onCheckoutUpdate, onKeepLatest, setKeepLatest, startCheckoutUpdate } from './update.js'
import { handDownTestDistribution } from '../test-distribution.js'
import { asCaller } from '../team/caller.js'
import type { CheckoutUpdater, UpdateStep } from '../update/updater.js'

// The update's RPCs (#2452): read by anyone who may see the dashboard, started by the machine's owner alone.

handDownTestDistribution()

function updater(): CheckoutUpdater & { asked: number } {
  let state: UpdateStep = { step: 'idle' }
  const one = {
    asked: 0,
    read: async () => ({ commit: 'a'.repeat(40), state }),
    update: async () => {
      one.asked++
      state = { step: 'checking' }
      return state
    },
  }
  return one
}

test('an install from npm has no update of a checkout: both answer null', async () => {
  setDashboardContext(testDashboardContext())
  assert.equal(await onCheckoutUpdate(), null)
  assert.equal(await startCheckoutUpdate(), null)
})

test('the owner, or anyone on a machine with no team, starts the update; a teammate is refused and nothing starts', async () => {
  const checkoutUpdate = updater()
  setDashboardContext(testDashboardContext({ checkoutUpdate }))
  const teammate = { login: 'rom', owner: false, teamOwner: 'dan' }
  await assert.rejects(asCaller(teammate, () => startCheckoutUpdate()), /Only the machine's owner updates OpenAgent/)
  assert.equal(checkoutUpdate.asked, 0)
  assert.deepEqual(await asCaller({ login: 'dan', owner: true, teamOwner: 'dan' }, () => startCheckoutUpdate()), { step: 'checking' })
  assert.deepEqual(await startCheckoutUpdate(), { step: 'checking' })
  assert.equal(checkoutUpdate.asked, 2)
  assert.deepEqual(await asCaller(teammate, () => onCheckoutUpdate()), { commit: 'a'.repeat(40), state: { step: 'checking' } })
})

test('keeping the machine on the latest main: off until its owner switches it, null for an install from npm, and no teammate switches it', async () => {
  setDashboardContext(testDashboardContext())
  assert.equal(await onKeepLatest(), null)
  setDashboardContext(testDashboardContext({ checkoutUpdate: updater() }))
  assert.equal(await onKeepLatest(), false)
  const teammate = { login: 'rom', owner: false, teamOwner: 'dan' }
  await assert.rejects(asCaller(teammate, () => setKeepLatest(true)), /Only the machine's owner updates OpenAgent/)
  assert.equal(await onKeepLatest(), false)
  await asCaller({ login: 'dan', owner: true, teamOwner: 'dan' }, () => setKeepLatest(true))
  assert.equal(await asCaller(teammate, () => onKeepLatest()), true, "the machine's, the same for all")
  await setKeepLatest(false)
  assert.equal(await onKeepLatest(), false)
})
