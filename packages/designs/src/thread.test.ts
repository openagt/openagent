import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { asksOf, MARK_COLOUR, marksOf, marksSvg, owed, stateOf, type Comment } from './thread.js'

test('an ask owes an answer until the agent has the last word; a note owes none', () => {
  const by = { name: 'Ana' }
  const at = '2026-12-12T10:00:00.000Z'
  assert.equal(owed({ kind: 'ask', replies: [] }), true)
  assert.equal(owed({ kind: 'ask', replies: [{ by, at, text: 'Done', agent: true }] }), false)
  assert.equal(owed({ kind: 'ask', replies: [{ by, at, text: 'Done', agent: true }, { by, at, text: 'Greener' }] }), true, 'the person spoke again')
  assert.equal(owed({ kind: 'note', replies: [] }), false)
  assert.equal(owed({ kind: 'ask', replies: [], resolved: { by, at } }), false, 'resolved, it waits on nobody')
})

test('a mark keeps the width it was drawn with, as it looks on the screen; a line is a shape too', () => {
  const marks = marksOf([
    { kind: 'line', colour: '#3b82f6', width: 12.345, from: [0, 0], to: [40, 0] },
    { kind: 'pen', colour: '#3b82f6', width: -1, points: [[0, 0]] },
    { kind: 'box', colour: '#3b82f6', width: 9999, from: [0, 0], to: [9, 9] },
  ])
  assert.deepEqual(marks, [
    { kind: 'line', colour: '#3b82f6', width: 12.3, from: [0, 0], to: [40, 0] },
    { kind: 'pen', colour: '#3b82f6', points: [[0, 0]] },
    { kind: 'box', colour: '#3b82f6', width: 40, from: [0, 0], to: [9, 9] },
  ])
  const svg = marksSvg(marks, 3)
  assert.match(svg, /<path [^>]*stroke-width="12.3"[^>]*d="M0,0 L40,0"\/>/)
  assert.match(svg, /stroke-width="3"[^>]*d="M0,0"/, 'unsaid: the width it is drawn at')
  // Over a board drawn at a quarter of its size, as wide on the screen: four times as wide in its pixels.
  assert.match(marksSvg([{ kind: 'line', colour: '#3b82f6', width: 2, from: [0, 0], to: [40, 0] }], 2, 0.25), /stroke-width="8"/)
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
    { kind: 'box', colour: MARK_COLOUR, from: [0, 0], to: [10, 10] },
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

test('a mark may be dashed or dotted, and a line or an arrow bent: drawn as a curve through its bend', () => {
  const marks = marksOf([
    { kind: 'arrow', colour: '#30a46c', style: 'dashed', from: [0, 0], to: [100, 0], bend: [50, 40] },
    { kind: 'box', colour: '#8e4ec6', style: 'wavy', from: [0, 0], to: [10, 10], bend: [5, 5] },
    { kind: 'pen', colour: '#d6409f', style: 'dotted', points: [[0, 0], [4, 4]] },
  ])
  assert.deepEqual(marks, [
    { kind: 'arrow', colour: '#30a46c', style: 'dashed', from: [0, 0], to: [100, 0], bend: [50, 40] },
    // No such line, and a box bends not.
    { kind: 'box', colour: '#8e4ec6', from: [0, 0], to: [10, 10] },
    { kind: 'pen', colour: '#d6409f', style: 'dotted', points: [[0, 0], [4, 4]] },
  ])
  const svg = marksSvg(marks, 2)
  // Through (50, 40) halfway: its control point is twice as far out.
  assert.match(svg, /d="M0,0 Q50,80 100,0" stroke-dasharray="6 5"|stroke-dasharray="6 5" d="M0,0 Q50,80 100,0"/)
  assert.match(svg, /stroke-dasharray="0 4" d="M0,0 L4,4"/)
  // The arrow's head is solid, its line dashed.
  assert.equal(svg.match(/stroke-dasharray/g)!.length, 2)
})

test("a thread's asks: the comment, then each word a person sent after it, each with the agent's answer to it; a note has none", () => {
  const ana = { name: 'Ana' }
  const agent = { name: 'Agent' }
  const thread: Comment = {
    id: 'c1',
    kind: 'ask',
    at: [0, 0],
    marks: [],
    by: ana,
    made: '2026-12-12T10:00:00.000Z',
    text: 'Make it green',
    kept: 'comments/c1/0',
    replies: [
      { by: agent, at: '2026-12-12T10:01:00.000Z', text: 'Green now', agent: true },
      { by: ana, at: '2026-12-12T10:02:00.000Z', text: 'Try this a different way.', rethink: true, kept: 'comments/c1/1' },
      { by: agent, at: '2026-12-12T10:03:00.000Z', text: 'Teal now', agent: true },
      { by: ana, at: '2026-12-12T10:04:00.000Z', text: 'Darker', kept: 'comments/c1/2' },
    ],
  }
  assert.deepEqual(
    asksOf(thread).map(each => [each.word, each.text, each.kept, each.rethink ?? false, each.answer?.at, each.answer?.reply.text]),
    [
      [-1, 'Make it green', 'comments/c1/0', false, 0, 'Green now'],
      [1, 'Try this a different way.', 'comments/c1/1', true, 2, 'Teal now'],
      [3, 'Darker', 'comments/c1/2', false, undefined, undefined],
    ],
  )
  assert.deepEqual(asksOf({ ...thread, kind: 'note' }), [])
})
