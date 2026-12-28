import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { capWords, capsUnder, CONTEXT_CAPS, holdsFullWindow } from './context-cap.js'

test('a cap in words, as a person picks it', () => {
  assert.deepEqual([200_000, 500_000, 1_000_000, 1_500_000, 250_000].map(capWords), ['200k', '500k', '1M', '1.5M', '250k'])
})

test("the caps offered follow the model's window (#2598): the ones under it, all of them where it is not known", () => {
  assert.deepEqual(capsUnder(undefined), [...CONTEXT_CAPS])
  assert.deepEqual(capsUnder(1_000_000), [200_000, 500_000])
  assert.deepEqual(capsUnder(272_000), [200_000])
  assert.deepEqual(capsUnder(200_000), [])
  assert.deepEqual(capsUnder(2_000_000), [200_000, 500_000, 1_000_000])
})

test("a cap at or above the model's window is its full window", () => {
  assert.equal(holdsFullWindow('full', undefined), true)
  assert.equal(holdsFullWindow(500_000, undefined), false)
  assert.equal(holdsFullWindow(500_000, 1_000_000), false)
  assert.equal(holdsFullWindow(1_000_000, 1_000_000), true)
  assert.equal(holdsFullWindow(500_000, 200_000), true)
})
