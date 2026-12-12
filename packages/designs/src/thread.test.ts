import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { MARK_COLOURS, marksOf, marksSvg, owed, stateOf } from './thread.js'

test('an ask owes an answer until the agent has the last word; a note owes none', () => {
  const by = { name: 'Ana' }
  const at = '2026-12-12T10:00:00.000Z'
  assert.equal(owed({ kind: 'ask', replies: [] }), true)
  assert.equal(owed({ kind: 'ask', replies: [{ by, at, text: 'Done', agent: true }] }), false)
  assert.equal(owed({ kind: 'ask', replies: [{ by, at, text: 'Done', agent: true }, { by, at, text: 'Greener' }] }), true, 'the person spoke again')
  assert.equal(owed({ kind: 'note', replies: [] }), false)
})

test('a mark keeps the width it was drawn with, in the board\'s pixels; a line is a shape too', () => {
  const marks = marksOf([
    { kind: 'line', colour: '#3b82f6', width: 12.345, from: [0, 0], to: [40, 0] },
    { kind: 'pen', colour: '#3b82f6', width: -1, points: [[0, 0]] },
    { kind: 'box', colour: '#3b82f6', width: 9999, from: [0, 0], to: [9, 9] },
  ])
  assert.deepEqual(marks, [
    { kind: 'line', colour: '#3b82f6', width: 12.3, from: [0, 0], to: [40, 0] },
    { kind: 'pen', colour: '#3b82f6', points: [[0, 0]] },
    { kind: 'box', colour: '#3b82f6', width: 200, from: [0, 0], to: [9, 9] },
  ])
  const svg = marksSvg(marks, 3)
  assert.match(svg, /<path [^>]*stroke-width="12.3"[^>]*d="M0,0 L40,0"\/>/)
  assert.match(svg, /stroke-width="3"[^>]*d="M0,0"/, 'unsaid: the width it is drawn at')
})

test('marks are checked as they come from the page: known kinds and colours, numbers for points', () => {
  const marks = marksOf([
    { kind: 'pen', colour: '#3b82f6', points: [[1, 2], [3, 4], ['x', 1]] },
    { kind: 'box', colour: 'hotpink', from: [0, 0], to: [10, 10] },
    { kind: 'arrow', from: [0, 0] },
    { kind: 'script', from: [0, 0], to: [1, 1] },
    'nope',
  ])
  assert.deepEqual(marks, [
    { kind: 'pen', colour: '#3b82f6', points: [[1, 2], [3, 4]] },
    { kind: 'box', colour: MARK_COLOURS[0], from: [0, 0], to: [10, 10] },
  ])
  assert.deepEqual(marksOf('nope'), [])
  const svg = marksSvg([...marks, { kind: 'circle', colour: '#18181b', from: [10, 10], to: [0, 0] }, { kind: 'arrow', colour: '#18181b', from: [0, 0], to: [10, 0] }])
  assert.match(svg, /<path [^>]*d="M1,2 L3,4"/)
  assert.match(svg, /<rect [^>]*x="0" y="0" width="10" height="10"/)
  assert.match(svg, /<ellipse [^>]*cx="5" cy="5" rx="5" ry="5"/)
  assert.equal(stateOf(''), undefined)
  assert.equal(stateOf(3), undefined)
  assert.equal(stateOf('a-240'), 'a-240')
})
