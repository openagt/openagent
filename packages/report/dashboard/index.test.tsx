import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { domToCanvas } from 'modern-screenshot'
import { OWN, type Draw } from './capture.js'
import report from './index.js'
import { ReportPress } from './ReportPress.js'
import { canvasOf, drawn, drawnBy, fakeCanvases } from './testing.js'

// The press as the rail holds it: its view mounted all along, open or not.
vi.mock('modern-screenshot', () => ({ domToCanvas: vi.fn() }))
const draw = vi.mocked(domToCanvas as unknown as Draw)

/** The rail's part: a press that opens the view and closes it, the view mounted either way. */
function Rail() {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  return (
    <nav aria-label="Projects">
      <button ref={opener} type="button" aria-label="Report a bug" onClick={() => setOpen(was => !was)} />
      <ReportPress open={open} onClose={() => setOpen(false)} opener={opener} />
    </nav>
  )
}

const mount = () => renderWithHost(<Rail />, fakeHost('@openagt/report'))
const press = () => screen.getByRole('button', { name: 'Report a bug' })
const panel = () => screen.getByRole('dialog', { name: 'Report a bug' })
const attached = () => within(panel()).queryAllByRole('listitem').map(item => item.textContent)
const pictures = () => [...panel().querySelectorAll('img')].map(img => img.getAttribute('src'))
const pick = async (way: string) => {
  fireEvent.click(within(panel()).getByRole('button', { name: 'Capture' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(`^${way}`) }))
}
const editor = () => screen.findByRole('alertdialog', { name: 'Draw on the picture' })
/** Take a picture of the page and attach it as it is. */
const capture = async (way: 'Page') => {
  await pick(way)
  fireEvent.click(within(await editor()).getByRole('button', { name: 'Attach to the report' }))
}

beforeEach(() => {
  fakeCanvases()
  draw.mockReset()
  draw.mockImplementation(async () => canvasOf(1024, 768))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('the module adds one press on the rail, a bug named "Report a bug"', () => {
  const views = report.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['rail.press report'])
  expect(views[0]?.place === 'rail.press' && views[0].label).toBe('Report a bug')
})

test('pressed, the panel opens with the keyboard in its title; its X and Esc close it and give the keyboard back to the press', () => {
  mount()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(press())
  expect(panel().textContent).toContain('to openagt/openagent')
  expect(document.activeElement).toBe(within(panel()).getByRole('textbox', { name: 'Title' }))
  fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }))
  expect([screen.queryByRole('dialog'), document.activeElement]).toEqual([null, press()])
  fireEvent.click(press())
  fireEvent.keyDown(within(panel()).getByRole('textbox', { name: 'What is wrong' }), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the draft outlasts a close: the title, the text and what was captured', async () => {
  mount()
  fireEvent.click(press())
  fireEvent.change(within(panel()).getByRole('textbox', { name: 'Title' }), { target: { value: 'The Designs tab is empty' } })
  fireEvent.change(within(panel()).getByRole('textbox', { name: 'What is wrong' }), { target: { value: 'It says no design.' } })
  await capture('Page')
  await waitFor(() => expect(attached()).toEqual(['Page']))
  fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }))
  fireEvent.click(press())
  expect(within(panel()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('The Designs tab is empty')
  expect(within(panel()).getByRole<HTMLTextAreaElement>('textbox', { name: 'What is wrong' }).value).toBe('It says no design.')
  expect(attached()).toEqual(['Page'])
})

test('Page takes the page at once, without the panel in it, and opens it in the editor; a report holds any number of pictures, each removable', async () => {
  mount()
  fireEvent.click(press())
  expect(panel().textContent).toContain('A picture goes with the report')
  await pick('Page')
  // The picture opens in the editor first, and is attached from there.
  expect((await editor()).textContent).toContain('Page1024 × 768')
  expect(screen.queryByRole('dialog', { name: 'Report a bug' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Attach to the report' }))
  await waitFor(() => expect(attached()).toEqual(['Page']))
  expect(draw.mock.calls[0]![1].filter!(panel())).toBe(false)
  expect(panel().hasAttribute(OWN)).toBe(true)
  await capture('Page')
  await waitFor(() => expect(attached()).toEqual(['Page', 'Page']))
  expect(pictures()).toEqual(['blob:picture-1', 'blob:picture-2'])
  fireEvent.click(within(panel()).getByRole('button', { name: 'Remove picture 1, Page' }))
  expect(pictures()).toEqual(['blob:picture-2'])
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:picture-1')
})

test('Area: the panel steps out of the way for the picker; the area taken is attached, and Esc goes back with nothing taken', async () => {
  mount()
  fireEvent.click(press())
  await pick('Area')
  const picker = await screen.findByRole('dialog', { name: 'Capture an area' })
  expect(screen.queryByRole('dialog', { name: 'Report a bug' })).toBeNull()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(attached()).toEqual([])
  expect(draw).not.toHaveBeenCalled()

  await pick('Area')
  const again = await screen.findByRole('dialog', { name: 'Capture an area' })
  expect(again).not.toBe(picker)
  const dragOut = (on: HTMLElement) => {
    fireEvent.pointerDown(on, { button: 0, clientX: 100, clientY: 50 })
    fireEvent.pointerMove(on, { clientX: 500, clientY: 350 })
    fireEvent.pointerUp(on)
    fireEvent.keyDown(window, { key: 'Enter' })
  }
  dragOut(again)
  expect((await editor()).textContent).toContain('Area400 × 300')
  expect(screen.queryByRole('dialog', { name: 'Capture an area' })).toBeNull()

  // "Take it again" goes back to the bar, with nothing attached; the next one is attached.
  fireEvent.click(screen.getByRole('button', { name: 'Take it again' }))
  dragOut(await screen.findByRole('dialog', { name: 'Capture an area' }))
  fireEvent.click(within(await editor()).getByRole('button', { name: 'Attach to the report' }))
  await waitFor(() => expect(attached()).toEqual(['Area']))
  expect(draw).toHaveBeenCalledTimes(2)
})

test('what is drawn on the picture is in the PNG attached, and the picture taken is not changed', async () => {
  const taken = canvasOf(1024, 768)
  draw.mockResolvedValue(taken)
  mount()
  fireEvent.click(press())
  await pick('Page')
  const picture = within(await editor()).getByLabelText('The picture')
  fireEvent.pointerDown(picture, { button: 0, clientX: 20, clientY: 30 })
  fireEvent.pointerMove(picture, { clientX: 120, clientY: 90 })
  fireEvent.pointerUp(picture)
  drawn.length = 0
  fireEvent.click(screen.getByRole('button', { name: 'Attach to the report' }))
  await waitFor(() => expect(attached()).toEqual(['Page']))
  expect(drawnBy('drawImage', 'roundRect')).toEqual([
    ['drawImage', taken, 0, 0],
    ['roundRect', 20, 30, 100, 60, 6],
  ])
})

test('a picture that cannot be taken is said in the panel, and the draft stays', async () => {
  draw.mockRejectedValue(new Error('the page is too large'))
  mount()
  fireEvent.click(press())
  fireEvent.change(within(panel()).getByRole('textbox', { name: 'Title' }), { target: { value: 'Kept' } })
  await pick('Page')
  expect((await within(panel()).findByRole('alert')).textContent).toBe('The picture could not be taken: the page is too large')
  expect(within(panel()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('Kept')
})
