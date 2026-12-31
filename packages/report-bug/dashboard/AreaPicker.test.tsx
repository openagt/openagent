import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AreaPicker, areaBetween } from './AreaPicker.js'
import { OWN } from './capture.js'

afterEach(cleanup)

const picker = () => screen.getByRole('dialog', { name: 'Capture an area' })
const drag = (from: [number, number], to: [number, number], on: Element = picker()) => {
  fireEvent.pointerDown(on, { button: 0, clientX: from[0], clientY: from[1] })
  fireEvent.pointerMove(picker(), { clientX: to[0], clientY: to[1] })
  fireEvent.pointerUp(picker())
}
const area = () => {
  const { left, top, width, height } = screen.getByTestId('report-bug-area').style
  return [left, top, width, height].map(parseFloat)
}
const mount = (sharing = true) => {
  const on = { onTake: vi.fn(), onPage: vi.fn(), onScreen: vi.fn(), onRecord: vi.fn(), onLeave: vi.fn() }
  render(<AreaPicker {...on} sharing={sharing} />)
  return on
}

test('the rectangle between two points is the same whichever way it is dragged, and stays inside the window', () => {
  const within = { width: 1280, height: 800 }
  expect(areaBetween([880, 48], [1280, 568], within)).toEqual({ x: 880, y: 48, width: 400, height: 520 })
  expect(areaBetween([1280, 568], [880, 48], within)).toEqual({ x: 880, y: 48, width: 400, height: 520 })
  expect(areaBetween([1200, 700], [1400, 900], within)).toEqual({ x: 1200, y: 700, width: 80, height: 100 })
})

test('an area dragged out shows its size; Enter takes it, and so does Capture', () => {
  const on = mount()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Capture' }).disabled).toBe(true)
  drag([100, 50], [500, 350])
  expect(area()).toEqual([100, 50, 400, 300])
  expect(screen.getByTestId('report-bug-area').textContent).toBe('400 × 300')
  fireEvent.keyDown(window, { key: 'Enter' })
  fireEvent.click(screen.getByRole('button', { name: 'Capture' }))
  expect(on.onTake.mock.calls).toEqual([[{ x: 100, y: 50, width: 400, height: 300 }], [{ x: 100, y: 50, width: 400, height: 300 }]])
})

test('a corner dragged resizes the area from the opposite corner; a drag beside it starts another', () => {
  mount()
  drag([100, 50], [500, 350])
  const corners = screen.getByTestId('report-bug-area').querySelectorAll('.report-bug-handle')
  drag([500, 350], [300, 250], corners[3]!)
  expect(area()).toEqual([100, 50, 200, 200])
  drag([100, 50], [50, 20], corners[0]!)
  expect(area()).toEqual([50, 20, 250, 230])
  drag([600, 400], [700, 450])
  expect(area()).toEqual([600, 400, 100, 50])
})

test('a press that barely moves picks no area, and Enter then takes nothing', () => {
  const on = mount()
  drag([100, 50], [102, 51])
  expect(screen.queryByTestId('report-bug-area')).toBeNull()
  fireEvent.keyDown(window, { key: 'Enter' })
  expect(on.onTake).not.toHaveBeenCalled()
})

test('Esc and the X leave; Page takes the whole page instead; a press on the bar starts no area', () => {
  const on = mount()
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(on.onLeave).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Page' }))
  expect(on.onPage).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Area' }).getAttribute('aria-pressed')).toBe('true')
  drag([10, 10], [300, 300], screen.getByRole('toolbar', { name: 'Capture' }))
  expect(screen.queryByTestId('report-bug-area')).toBeNull()
})

test("the bar's Screen and Record take the screen or a video instead; off, saying why, where the page may not ask to share", () => {
  const on = mount()
  fireEvent.click(screen.getByRole('button', { name: 'Screen' }))
  fireEvent.click(screen.getByRole('button', { name: 'Record' }))
  expect([on.onScreen.mock.calls.length, on.onRecord.mock.calls.length]).toEqual([1, 1])
  cleanup()
  mount(false)
  const off = ['Screen', 'Record'].map(name => screen.getByRole<HTMLButtonElement>('button', { name }))
  expect(off.map(button => [button.disabled, button.title])).toEqual([[true, 'Needs https or localhost, and a desktop browser'], [true, 'Needs https or localhost, and a desktop browser']])
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Page' }).disabled).toBe(false)
})

test('the picker is not in the picture it takes', () => {
  mount()
  expect(picker().hasAttribute(OWN)).toBe(true)
})
