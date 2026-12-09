import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { setDashboardContext } from './context.js'
import { testDashboardContext } from './test-context.js'
import { checkCheckoutUpdate, onCheckoutUpdate, onKeepLatest, setKeepLatest, startCheckoutUpdate, updateCommits } from './update.js'
import { handDownTestDistribution } from '../test-distribution.js'
import { asCaller } from '../team/caller.js'
import type { CheckoutUpdater, UpdateStep } from '../update/updater.js'

// The update's RPCs (#2452): read by anyone who may see the dashboard, started by the machine's owner alone.

handDownTestDistribution()

function updater(): CheckoutUpdater & { asked: number; looked: number } {
  let state: UpdateStep = { step: 'idle' }
  const one = {
    asked: 0,
    looked: 0,
    read: async () => ({ commit: 'a'.repeat(40), state }),
    check: async () => {
      one.looked++
      state = { step: 'available', commit: 'b'.repeat(40), behind: 3, at: '2026-12-04T09:00:00Z' }
      return state
    },
    update: async () => {
      one.asked++
      state = { step: 'checking' }
      return state
    },
    commits: async (from: string, to: string) => [{ hash: to, title: `from ${from.slice(0, 7)}` }],
  }
  return one
}

test('an install from npm has no update of a checkout: both answer null', async () => {
  setDashboardContext(testDashboardContext())
  assert.equal(await updateCommits('a'.repeat(40), 'b'.repeat(40)), null)
  assert.equal(await onCheckoutUpdate(), null)
  assert.equal(await checkCheckoutUpdate(), null)
  assert.equal(await startCheckoutUpdate(), null)
})

test('anyone who may see the dashboard looks at origin’s main: it only fetches, and answers with what runs and what is out', async () => {
  const checkoutUpdate = updater()
  setDashboardContext(testDashboardContext({ checkoutUpdate }))
  const teammate = { login: 'rom', owner: false, teamOwner: 'dan' }
  assert.deepEqual(await asCaller(teammate, () => checkCheckoutUpdate()), { commit: 'a'.repeat(40), state: { step: 'available', commit: 'b'.repeat(40), behind: 3, at: '2026-12-04T09:00:00Z' } })
  assert.equal(checkoutUpdate.looked, 1)
  assert.equal(checkoutUpdate.asked, 0, 'nothing is built')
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
