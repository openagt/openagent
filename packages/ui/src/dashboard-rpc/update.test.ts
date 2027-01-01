import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { testDashboardContext } from './test-context.js'
import { checkOpenAgentUpdate, followUpdateBranch, onOpenAgentUpdate, onUpdateAutomatically, onUpdateList, setUpdateAutomatically, startOpenAgentUpdate, updateChanges } from './update.js'
import { handDownTestDistribution } from '../test-distribution.js'
import { asCaller } from '../team/caller.js'
import type { Updater, UpdateStep } from '../update/updater.js'

// The update's RPCs (#2452): read by anyone who may see the dashboard, started by the computer's owner alone.

handDownTestDistribution()

function updater(): Updater & { asked: number; looked: number; followed: string[] } {
  let state: UpdateStep = { step: 'idle' }
  const one = {
    asked: 0,
    looked: 0,
    followed: [] as string[],
    read: async () => ({ from: 'checkout' as const, running: 'a'.repeat(40), state }),
    check: async () => {
      one.looked++
      state = { step: 'available', to: 'b'.repeat(40), behind: 3, at: '2026-12-04T09:00:00Z' }
      return state
    },
    update: async () => {
      one.asked++
      state = { step: 'checking' }
      return state
    },
    changes: async (from: string, to: string) => [{ id: to, title: `from ${from.slice(0, 7)}` }],
    list: async () => ({ running: { id: 'a'.repeat(40), title: 'what runs' }, coming: false, changes: [{ id: 'a'.repeat(40), title: 'what runs' }] }),
    follow: async (branch: string) => {
      one.followed.push(branch)
    },
    plan: () => {},
  }
  return one
}

test('an OpenAgent run with no package has nothing to update: every read answers null', async () => {
  const ctx = testDashboardContext()
  assert.equal(await updateChanges(ctx, 'a'.repeat(40), 'b'.repeat(40)), null)
  assert.equal(await onOpenAgentUpdate(ctx), null)
  assert.equal(await checkOpenAgentUpdate(ctx), null)
  assert.equal(await startOpenAgentUpdate(ctx), null)
  assert.equal(await onUpdateList(ctx), null)
})

test('what changed and what Settings lists are read by anyone who may see the dashboard', async () => {
  const ctx = testDashboardContext({ openAgentUpdate: updater() })
  const teammate = { login: 'rom', owner: false, owners: ['dan', 'kim'] }
  assert.deepEqual(await asCaller(teammate, () => updateChanges(ctx, 'a'.repeat(40), 'b'.repeat(40))), [{ id: 'b'.repeat(40), title: 'from aaaaaaa' }])
  assert.deepEqual(await asCaller(teammate, () => onUpdateList(ctx)), { running: { id: 'a'.repeat(40), title: 'what runs' }, coming: false, changes: [{ id: 'a'.repeat(40), title: 'what runs' }] })
})

test('anyone who may see the dashboard looks for an update: it only looks, and answers with what runs and what is out', async () => {
  const openAgentUpdate = updater()
  const ctx = testDashboardContext({ openAgentUpdate })
  const teammate = { login: 'rom', owner: false, owners: ['dan', 'kim'] }
  assert.deepEqual(await asCaller(teammate, () => checkOpenAgentUpdate(ctx)), { from: 'checkout', running: 'a'.repeat(40), state: { step: 'available', to: 'b'.repeat(40), behind: 3, at: '2026-12-04T09:00:00Z' } })
  assert.equal(openAgentUpdate.looked, 1)
  assert.equal(openAgentUpdate.asked, 0, 'nothing is built')
})

test('an owner, or anyone on a computer with no team, starts the update; a teammate is refused and nothing starts', async () => {
  const openAgentUpdate = updater()
  const ctx = testDashboardContext({ openAgentUpdate })
  const teammate = { login: 'rom', owner: false, owners: ['dan', 'kim'] }
  await assert.rejects(asCaller(teammate, () => startOpenAgentUpdate(ctx)), /Only @dan or @kim can update OpenAgent on this computer/)
  assert.equal(openAgentUpdate.asked, 0)
  assert.deepEqual(await asCaller({ login: 'dan', owner: true, first: true, owners: ['dan'] }, () => startOpenAgentUpdate(ctx)), { step: 'checking' })
  assert.deepEqual(await asCaller({ login: 'kim', owner: true, owners: ['dan', 'kim'] }, () => startOpenAgentUpdate(ctx)), { step: 'checking' }, 'an owner who is not the first')
  assert.deepEqual(await startOpenAgentUpdate(ctx), { step: 'checking' })
  assert.equal(openAgentUpdate.asked, 3)
  assert.deepEqual(await asCaller(teammate, () => onOpenAgentUpdate(ctx)), { from: 'checkout', running: 'a'.repeat(40), state: { step: 'checking' } })
})

test('the owner picks the branch a checkout follows (#2855), trimmed, and it updates to it at once; a teammate is refused and nothing changes', async () => {
  const openAgentUpdate = updater()
  const ctx = testDashboardContext({ openAgentUpdate })
  const teammate = { login: 'rom', owner: false, owners: ['dan', 'kim'] }
  await assert.rejects(asCaller(teammate, () => followUpdateBranch(ctx, 'agent-secure-mode')), /Only @dan or @kim can update OpenAgent on this computer/)
  assert.deepEqual(openAgentUpdate.followed, [])
  assert.equal(openAgentUpdate.asked, 0)
  assert.deepEqual(await asCaller({ login: 'dan', owner: true, first: true, owners: ['dan'] }, () => followUpdateBranch(ctx, ' agent-secure-mode ')), { step: 'checking' })
  assert.deepEqual(openAgentUpdate.followed, ['agent-secure-mode'])
  assert.equal(openAgentUpdate.asked, 1)
  const none = testDashboardContext()
  assert.equal(await followUpdateBranch(none, 'main'), null)
})

test('updating automatically: on until the owner switches it off, null with nothing to update, and no teammate switches it', async () => {
  const none = testDashboardContext()
  assert.equal(await onUpdateAutomatically(none), null)
  const ctx = testDashboardContext({ openAgentUpdate: updater() })
  assert.equal(await onUpdateAutomatically(ctx), true)
  const teammate = { login: 'rom', owner: false, owners: ['dan', 'kim'] }
  await assert.rejects(asCaller(teammate, () => setUpdateAutomatically(ctx, false)), /Only @dan or @kim can update OpenAgent on this computer/)
  assert.equal(await onUpdateAutomatically(ctx), true)
  await asCaller({ login: 'dan', owner: true, first: true, owners: ['dan'] }, () => setUpdateAutomatically(ctx, false))
  assert.equal(await asCaller(teammate, () => onUpdateAutomatically(ctx)), false, "the computer's, the same for all")
  await setUpdateAutomatically(ctx, true)
  assert.equal(await onUpdateAutomatically(ctx), true)
})
