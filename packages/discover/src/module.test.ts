import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import discover from './module.js'

test('discover is a plugin kept per person, named as a person reads it', () => {
  assert.equal(discover.name, 'discover')
  assert.deepEqual([discover.plugin?.scope, discover.plugin?.label], ['person', 'Discover'])
})
