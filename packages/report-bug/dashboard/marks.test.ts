import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { COLOURS, drawsSomething, flattened, wrapped, type Mark } from './marks.js'
import { canvasOf, drawn, drawnBy, fakeCanvases } from './testing.js'

beforeEach(fakeCanvases)
afterEach(() => vi.restoreAllMocks())

const measure = (words: string) => words.length * 7

test('a note wraps at its spaces and keeps its own line ends; a word wider than a line stands alone', () => {
  expect(wrapped('The agent made a design here: its card is in the chat', 230, measure)).toEqual(['The agent made a design here:', 'its card is in the chat'])
  expect(wrapped('one\ntwo', 230, measure)).toEqual(['one', 'two'])
  expect(wrapped(`see ${'x'.repeat(40)} there`, 230, measure)).toEqual(['see', 'x'.repeat(40), 'there'])
})

test('a press that did not move draws nothing, and an empty note is none', () => {
  expect(drawsSomething({ kind: 'box', colour: COLOURS.Red, from: [10, 10], to: [11, 10] })).toBe(false)
  expect(drawsSomething({ kind: 'box', colour: COLOURS.Red, from: [10, 10], to: [40, 30] })).toBe(true)
  expect(drawsSomething({ kind: 'hide', from: [10, 10], to: [10, 10] })).toBe(false)
  expect(drawsSomething({ kind: 'arrow', colour: COLOURS.Red, from: [10, 10], to: [12, 11] })).toBe(false)
  expect(drawsSomething({ kind: 'arrow', colour: COLOURS.Red, from: [10, 10], to: [10, 40] })).toBe(true)
  expect(drawsSomething({ kind: 'pen', colour: COLOURS.Red, points: [[1, 1]] })).toBe(false)
  expect(drawsSomething({ kind: 'note', colour: COLOURS.Red, at: [1, 1], text: '  ' })).toBe(false)
})

test('marks are flattened where they were drawn at a pixel ratio of 2: over the picture, its pixels kept', () => {
  const picture = { canvas: canvasOf(800, 1040), ratio: 2 }
  const marks: Mark[] = [
    { kind: 'box', colour: COLOURS.Red, from: [220, 400], to: [20, 480] },
    { kind: 'hide', from: [300, 20], to: [380, 60] },
    { kind: 'note', colour: COLOURS.Blue, at: [100, 300], text: 'Empty though a design was made' },
  ]
  const flat = flattened(picture, marks, '500 13px sans-serif')
  expect([flat.width, flat.height]).toEqual([800, 1040])
  // The picture first, pixel for pixel; then every mark in CSS pixels, two of the picture's each.
  expect(drawnBy('drawImage', 'setTransform')).toEqual([
    ['setTransform', 1, 0, 0, 1, 0, 0],
    ['drawImage', picture.canvas, 0, 0],
    ['setTransform', 2, 0, 0, 2, 0, 0],
  ])
  expect(drawn.findIndex(([name]) => name === 'drawImage')).toBeLessThan(drawn.findIndex(([name]) => name === 'roundRect'))
  expect(drawnBy('roundRect')).toEqual([
    ['roundRect', 20, 400, 200, 80, 6],
    ['roundRect', 100, 300, 30 * 7 + 20, 18 + 12, 8],
  ])
  expect(drawnBy('fillRect')).toEqual([['fillRect', 300, 20, 80, 40]])
  expect(drawnBy('fillText')).toEqual([['fillText', 'Empty though a design was made', 110, 315]])
  expect(drawnBy('strokeStyle=').map(([, colour]) => colour)).toEqual([COLOURS.Red, COLOURS.Blue])
})

test('an arrow is its shaft and a head of two strokes at its end; the pen a line through its points', () => {
  flattened({ canvas: canvasOf(200, 200), ratio: 1 }, [
    { kind: 'arrow', colour: COLOURS.Red, from: [10, 100], to: [110, 100] },
    { kind: 'pen', colour: COLOURS.Black, points: [[5, 5], [6, 8], [9, 9]] },
  ])
  const lines = drawnBy('moveTo', 'lineTo').map(([name, x, y]) => [name, Math.round(x as number), Math.round(y as number)])
  expect(lines).toEqual([
    ['moveTo', 10, 100],
    ['lineTo', 110, 100],
    ['moveTo', 110, 100],
    ['lineTo', 99, 105],
    ['moveTo', 110, 100],
    ['lineTo', 99, 95],
    ['moveTo', 5, 5],
    ['lineTo', 6, 8],
    ['lineTo', 9, 9],
  ])
})
