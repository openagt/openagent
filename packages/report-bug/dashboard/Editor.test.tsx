import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Editor } from './Editor.js'
import { OWN } from './capture.js'
import { COLOURS, type Mark } from './marks.js'
import { canvasOf, drawnBy, fakeCanvases } from './testing.js'

beforeEach(fakeCanvases)
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const mount = () => {
  const on = { onAttach: vi.fn<(marks: Mark[]) => void>(), onAgain: vi.fn() }
  // An area of 400 by 520 taken at a pixel ratio of 2.
  render(<Editor picture={{ canvas: canvasOf(800, 1040), ratio: 2 }} label="Area" {...on} />)
  return on
}
const editor = () => screen.getByRole('alertdialog', { name: 'Draw on the picture' })
const picture = () => screen.getByLabelText('The picture')
const tool = (name: string | RegExp) => within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole('button', { name })
const drag = (...points: [number, number][]) => {
  const [first, ...rest] = points
  fireEvent.pointerDown(picture(), { button: 0, clientX: first![0], clientY: first![1] })
  for (const [clientX, clientY] of rest) fireEvent.pointerMove(picture(), { clientX, clientY })
  fireEvent.pointerUp(picture())
}
const attached = (on: ReturnType<typeof mount>) => {
  fireEvent.click(screen.getByRole('button', { name: 'Attach to the report' }))
  return on.onAttach.mock.calls.at(-1)![0]
}

test("the editor says how the picture was taken and its size, and that the repository is public; it starts on the box, in red", () => {
  mount()
  expect(editor().textContent).toContain('Area400 × 520')
  expect(editor().textContent).toContain('Hide blacks out what must not be shown: openagt/openagent is public.')
  expect(tool('Box').getAttribute('aria-pressed')).toBe('true')
  expect(within(screen.getByRole('toolbar', { name: 'Colour' })).getByRole('button', { name: 'Red' }).getAttribute('aria-pressed')).toBe('true')
  expect(editor().hasAttribute(OWN)).toBe(true)
  // The picture is on its canvas, pixel for pixel.
  expect([picture().getAttribute('width'), picture().getAttribute('height')]).toEqual(['800', '1040'])
  expect(drawnBy('drawImage').length).toBeGreaterThan(0)
})

test('each tool draws its mark in the colour picked: a box, an arrow, a line by hand, and a black box that has no colour', () => {
  const on = mount()
  drag([20, 30], [120, 90])
  fireEvent.click(tool('Arrow'))
  fireEvent.click(screen.getByRole('button', { name: 'Blue' }))
  drag([10, 10], [60, 60])
  fireEvent.click(tool('Pen'))
  drag([5, 5], [6, 8], [9, 9])
  fireEvent.click(tool(/^Hide/))
  drag([200, 100], [260, 140])
  expect(attached(on)).toEqual([
    { kind: 'box', colour: COLOURS.Red, from: [20, 30], to: [120, 90] },
    { kind: 'arrow', colour: COLOURS.Blue, from: [10, 10], to: [60, 60] },
    { kind: 'pen', colour: COLOURS.Blue, points: [[5, 5], [6, 8], [9, 9]] },
    { kind: 'hide', from: [200, 100], to: [260, 140] },
  ])
})

test('a note is typed where the picture was pressed: Enter keeps it, Esc drops it, and an empty one is none', () => {
  const on = mount()
  fireEvent.click(tool('Note'))
  fireEvent.pointerDown(picture(), { button: 0, clientX: 100, clientY: 300 })
  const note = screen.getByRole('textbox', { name: 'Note' })
  expect(document.activeElement).toBe(note)
  fireEvent.change(note, { target: { value: 'The agent made a design here' } })
  for (const key of ['Enter', 'Escape']) fireEvent.keyDown(note, { key, isComposing: true })
  expect(screen.queryByRole('textbox', { name: 'Note' }), 'a key pressed to compose a character ends no note').not.toBeNull()
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'Enter' })
  expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull()

  fireEvent.pointerDown(picture(), { button: 0, clientX: 10, clientY: 10 })
  fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'dropped' } })
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'Escape' })
  fireEvent.pointerDown(picture(), { button: 0, clientX: 20, clientY: 20 })
  fireEvent.blur(screen.getByRole('textbox', { name: 'Note' }))
  expect(attached(on)).toEqual([{ kind: 'note', colour: COLOURS.Red, at: [100, 300], text: 'The agent made a design here' }])
})

test('Undo takes the last mark back, by its press and by Ctrl+Z; a press that did not move draws nothing', () => {
  const on = mount()
  const undo = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' })
  expect(undo().disabled).toBe(true)
  drag([20, 30], [20, 30])
  expect(undo().disabled).toBe(true)
  drag([20, 30], [120, 90])
  drag([40, 40], [90, 70])
  drag([50, 50], [80, 60])
  fireEvent.click(undo())
  fireEvent.keyDown(editor(), { key: 'z', ctrlKey: true })
  expect(attached(on)).toEqual([{ kind: 'box', colour: COLOURS.Red, from: [20, 30], to: [120, 90] }])
})

test('"Take it again" keeps nothing; Esc does not close the editor on what was drawn', () => {
  const on = mount()
  drag([20, 30], [120, 90])
  fireEvent.keyDown(editor(), { key: 'Escape' })
  expect(editor()).toBeTruthy()
  expect(on.onAgain).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Take it again' }))
  expect(on.onAgain).toHaveBeenCalledTimes(1)
  expect(on.onAttach).not.toHaveBeenCalled()
})
