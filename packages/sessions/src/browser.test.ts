import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { importsNoBrowserHas } from '../../../scripts/browser-entry.mjs'

test('what browser-side code imports of sessions leads to nothing of Node', async () => {
  assert.deepEqual(await importsNoBrowserHas(new URL('./browser.js', import.meta.url)), [])
})
