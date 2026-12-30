import { expect, test } from 'vitest'
import { planOf } from './plans.js'

test('a plan by the name its login gives it, sized beside the other plans', () => {
  expect(planOf('claude', 'Ultra')).toEqual({ label: 'Ultra', capacity: 20 })
  expect(planOf('claude', 'Max').capacity / planOf('claude', 'Ultra').capacity).toBe(1 / 4)
  expect(planOf('codex', 'pro')).toEqual({ label: 'Pro 200', capacity: 20 })
  expect(planOf('codex', 'plus').capacity).toBe(planOf('claude', 'Pro').capacity)
})

test('a plan not known goes by its own name, and one the login does not name by none', () => {
  expect(planOf('claude', 'enterprise')).toEqual({ label: 'Enterprise', capacity: 1 })
  expect(planOf('codex', undefined)).toEqual({ capacity: 1 })
})
