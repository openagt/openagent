import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import computerResources from './module.js'

test('computer-resources is a plugin kept per computer', () => {
  assert.deepEqual([computerResources.name, computerResources.plugin?.scope, computerResources.plugin?.label], ['computer-resources', 'computer', 'Computer resources'])
})
