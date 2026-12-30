import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { COMPUTER } from '@openagt/local-data'
import { memoryStore } from '@openagt/local-data/testing'
import { readHistory } from './history.js'

test('nothing is kept at first, and a file that cannot be read counts as none', async () => {
  const store = memoryStore()
  assert.deepEqual(await readHistory(store), {})
  await store.save(COMPUTER, async () => ({ 'cleanup.json': '{ half' }))
  assert.deepEqual(await readHistory(store), {})
})
