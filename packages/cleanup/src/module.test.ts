import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import cleanup from './module.js'

test('cleanup is a plugin kept per computer', () => {
  assert.deepEqual([cleanup.name, cleanup.plugin?.scope, cleanup.plugin?.label], ['cleanup', 'computer', 'Cleanup'])
})
