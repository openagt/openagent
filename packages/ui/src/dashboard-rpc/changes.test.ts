import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { AppChange } from '../plugin.js'
import { followChanges } from './changes.js'

test('the page is told what changed, once for changes that come together, and no more once it stops listening', async () => {
  const listeners = new Set<(change: AppChange) => void>()
  const changed = (change: AppChange): void => listeners.forEach(listener => listener(change))
  const together = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 300))
  const told: AppChange[] = []
  const stop = followChanges({ follow: listener => (listeners.add(listener), () => void listeners.delete(listener)) }, change => told.push(change))
  changed({ kind: 'sessions', projectId: 'app' })
  changed({ kind: 'sessions', projectId: 'app' })
  changed({ kind: 'sessions', projectId: 'session' })
  changed({ kind: 'prs' })
  changed({ kind: 'prs' })
  await together()
  assert.deepEqual(told, [{ kind: 'sessions', projectId: 'app' }, { kind: 'sessions', projectId: 'session' }, { kind: 'prs' }])
  changed({ kind: 'prs' })
  stop()
  await together()
  assert.deepEqual([told.length, listeners.size], [3, 0])
})
