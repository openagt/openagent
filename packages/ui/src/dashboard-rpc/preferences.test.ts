import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { savePreferences, patchPreferences, pinSession } from './preferences.js'
import type { PreferencesStore } from '../registry.js'
import { testDashboardContext } from './test-context.js'

/** A store whose every method works, with only the ones a test cares about overridden. */
function store(over: Partial<PreferencesStore> = {}): PreferencesStore {
  return {
    read: async () => ({}),
    save: async () => {},
    patch: async patch => patch,
    pin: async () => ({}),
    unpinDeleted: async () => {},
    ...over,
  }
}

// One dashboard host wires the store on every request (D3), so there is no not-enabled case left
// to degrade to. What is still worth asserting is a store whose write *fails*: that reports the
// typed error rather than rejecting the RPC, so the client renders it instead of losing the save.

test('savePreferences returns the typed error when the store write fails, not a rejection', async () => {
  const ctx = testDashboardContext({
    preferences: store({
      save: async () => {
        throw new Error('disk full')
      },
    }),
  })
  const result = await savePreferences(ctx, { showThinking: true })
  assert.deepEqual(result, { ok: false, error: 'failed to save preferences' })
})

test('patchPreferences hands back what the store merged (#1148)', async () => {
  const ctx = testDashboardContext({
    preferences: store({
      patch: async patch => ({ theme: 'dark', ...patch }),
    }),
  })

  // The merged result is the point: the caller adopts it, which is how a stale tab converges.
  assert.deepEqual(await patchPreferences(ctx, { recentsSort: 'name' }), {
    ok: true,
    preferences: { theme: 'dark', recentsSort: 'name' },
  })
})

test('patchPreferences returns the typed error when the merge write fails (#1148)', async () => {
  const ctx = testDashboardContext({
    preferences: store({
      patch: async () => {
        throw new Error('disk full')
      },
    }),
  })
  assert.deepEqual(await patchPreferences(ctx, { theme: 'dark' }), { ok: false, error: 'failed to save preferences' })
})

test('pinSession answers with what is stored, refuses what names no session, and says a failed write', async () => {
  const ctx = testDashboardContext({ preferences: store({ pin: async (session, pinned) => ({ pinnedSessions: pinned ? ['a', session] : ['a'] }) }) })
  assert.deepEqual(await pinSession(ctx, 'b', true), { ok: true, preferences: { pinnedSessions: ['a', 'b'] } })
  assert.deepEqual(await pinSession(ctx, '../../etc', true), { ok: false, error: 'unknown session' })
  const full = testDashboardContext({
    preferences: store({
      pin: async () => {
        throw new Error('disk full')
      },
    }),
  })
  assert.deepEqual(await pinSession(full, 'b', true), { ok: false, error: 'failed to save preferences' })
})
