import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { planOf } from './plans.js'

test('a plan by the name its login gives it, sized beside the other plans', () => {
  assert.deepEqual(planOf('claude', 'Ultra'), { label: 'Ultra', capacity: 20 })
  assert.equal(planOf('claude', 'Max').capacity / planOf('claude', 'Ultra').capacity, 1 / 4)
  assert.deepEqual(planOf('codex', 'pro'), { label: 'Pro 200', capacity: 20 })
  assert.equal(planOf('codex', 'plus').capacity, planOf('claude', 'Pro').capacity)
})

test('a plan not known goes by its own name, and one the login does not name by none', () => {
  assert.deepEqual(planOf('claude', 'enterprise'), { label: 'Enterprise', capacity: 1 })
  assert.deepEqual(planOf('codex', undefined), { capacity: 1 })
})
