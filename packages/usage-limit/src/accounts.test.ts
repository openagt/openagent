import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { UsageWindow } from '@openagt/agent-driver'
import { accountWindows, whyNotOn } from './accounts.js'

const NOW = Date.parse('2026-09-16T14:01:00.000Z')
const HOUR = 60 * 60_000
const DAY = 24 * HOUR

/** A week four days from its reset, the boundary at 3/7 (43%), `percentUsed` of it gone. */
const week = (percentUsed: number): UsageWindow => ({ window: 'seven_day', percentUsed, resetsAt: NOW + 4 * DAY })

/** The line on the boundary. */
const ON_BOUNDARY = { now: NOW, offset: 0 }

test("a reading's windows by the words a person knows them by; one whose reset has passed is empty again until its next", () => {
  assert.deepEqual(
    accountWindows([
      { window: 'five_hour', percentUsed: 40, resetsAt: NOW + HOUR },
      { window: 'seven_day', percentUsed: 61, resetsAt: NOW + 4 * DAY },
      { window: 'seven_day_opus', percentUsed: 12 },
      { window: 'overage', percentUsed: 3, resetsAt: NOW + DAY },
    ], NOW),
    [
      { label: 'Current session', kind: 'session', percentUsed: 40, resetsAt: NOW + HOUR },
      { label: 'Current week (all models)', kind: 'week', percentUsed: 61, resetsAt: NOW + 4 * DAY },
      { label: 'Current week (Opus)', kind: 'week-model', percentUsed: 12 },
      { label: 'overage', kind: 'unknown', percentUsed: 3, resetsAt: NOW + DAY },
    ],
  )
  assert.deepEqual(accountWindows([{ window: 'five_hour', percentUsed: 100, resetsAt: NOW - HOUR }, { window: 'seven_day', percentUsed: 97, resetsAt: NOW - DAY }], NOW), [
    { label: 'Current session', kind: 'session', percentUsed: 0, resetsAt: NOW + 4 * HOUR },
    { label: 'Current week (all models)', kind: 'week', percentUsed: 0, resetsAt: NOW + 6 * DAY },
  ])
  // A month keeps its own length.
  assert.deepEqual(accountWindows([{ window: 'thirty_day', percentUsed: 80, resetsAt: NOW - DAY }], NOW), [{ label: 'Current month', kind: 'unknown', percentUsed: 0, resetsAt: NOW + 29 * DAY }])
})

test('an account has room under the line: below 0 the line stops short of the boundary, above 0 it borrows from the days ahead', () => {
  assert.equal(whyNotOn([week(10)], ON_BOUNDARY), undefined)
  assert.match(whyNotOn([week(60)], ON_BOUNDARY)!, /^Current week \(all models\) has 40% left: on day 4 of the week automations stop at 57% left$/)
  assert.equal(whyNotOn([week(60)], { now: NOW, offset: 20 }), undefined)
  assert.match(whyNotOn([week(40)], { now: NOW, offset: -10 })!, / automations stop at 67% left \(-10 points on the week's pace\)$/)
})

test("the week of the run's own model counts too, and no other model's", () => {
  const windows = [week(10), { window: 'seven_day_opus', percentUsed: 90 }]
  assert.match(whyNotOn(windows, { ...ON_BOUNDARY, model: 'claude-opus-5-6' })!, /^Current week \(Opus\) has 10% left/)
  assert.equal(whyNotOn(windows, { ...ON_BOUNDARY, model: 'claude-sonnet-5-6' }), undefined)
})

test('an account with no week, only a month, has room until the month is used up', () => {
  const month = (percentUsed: number): UsageWindow[] => [{ window: 'thirty_day', percentUsed, resetsAt: NOW + 20 * DAY }]
  assert.equal(whyNotOn(month(99), ON_BOUNDARY), undefined)
  assert.equal(whyNotOn(month(100), ON_BOUNDARY), 'Current month is used up')
})

test('with no reading, or a week whose reset nobody knows, nothing starts: there is no telling what is spare', () => {
  const unread = 'the quota could not be read, so there is no way to tell what is spare'
  assert.equal(whyNotOn(undefined, ON_BOUNDARY), unread)
  assert.equal(whyNotOn([{ window: 'seven_day', percentUsed: 10 }], ON_BOUNDARY), unread)
})
