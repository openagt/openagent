import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { Dialog } from '../components/ui/dialog.js'
import { workAroundVimiumEscape } from './vimium-escape.js'

// What Vimium does with an Esc in a text field: the field loses the keyboard to nothing, and the page
// never gets the key. The workaround presses it again on the field (#2804).

let undo: () => void
let fine = true
const matchMedia = window.matchMedia

beforeEach(() => {
  fine = true
  window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: query === '(pointer: fine)' ? fine : matchMedia(query).matches })) as typeof window.matchMedia
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  undo = workAroundVimiumEscape()
})

afterEach(() => {
  undo()
  cleanup()
  window.matchMedia = matchMedia
  vi.restoreAllMocks()
})

function Searching({ disableOnBlur = false, stays = false }: { disableOnBlur?: boolean; stays?: boolean }) {
  const [open, setOpen] = useState(true)
  const [disabled, setDisabled] = useState(false)
  return (
    <>
      <input aria-label="On the page" />
      <Dialog open={open} onOpenChange={next => stays || setOpen(next)} title="Add one">
        <input aria-label="Search" disabled={disabled} onBlur={() => disableOnBlur && setDisabled(true)} />
      </Dialog>
    </>
  )
}

/** Vimium's Esc in the field that has the keyboard: it leaves it, and keeps the key. */
async function vimiumEscape(field: HTMLElement) {
  field.focus()
  await act(async () => {
    field.blur()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
}

describe('the Esc Vimium keeps from the page', () => {
  test("closes the popup whose field it took the keyboard from, as one Esc that reached it does", async () => {
    render(<Searching />)
    await vimiumEscape(await screen.findByRole('textbox', { name: 'Search' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  test("is no Esc for a field on the page, outside any popup", async () => {
    render(<input aria-label="On the page" />)
    const pressed = vi.fn()
    addEventListener('keydown', pressed, true)
    await vimiumEscape(screen.getByRole('textbox', { name: 'On the page' }))
    removeEventListener('keydown', pressed, true)
    expect(pressed).not.toHaveBeenCalled()
  })

  test('is pressed again in a field on the page beside an open popup that leaves the caret outside it: Session setup opened by a click (#2983)', async () => {
    render(
      <>
        <input aria-label="On the page" />
        <div data-overlay="panel" data-caret-outside />
      </>,
    )
    const pressed = vi.fn((event: KeyboardEvent) => event.key)
    addEventListener('keydown', pressed, true)
    await vimiumEscape(screen.getByRole('textbox', { name: 'On the page' }))
    await waitFor(() => expect(pressed).toHaveReturnedWith('Escape'))
    removeEventListener('keydown', pressed, true)
  })

  test('is not pressed again when the field left for a press, another window, or a phone hiding its keyboard', async () => {
    render(<Searching />)
    const field = await screen.findByRole('textbox', { name: 'Search' })
    fireEvent.pointerDown(field)
    await vimiumEscape(field)
    fireEvent.pointerUp(field)
    vi.mocked(document.hasFocus).mockReturnValue(false)
    await vimiumEscape(field)
    vi.mocked(document.hasFocus).mockReturnValue(true)
    fine = false
    await vimiumEscape(field)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  test('is not pressed again after an Esc that did reach the page: that Esc was the press', async () => {
    render(<Searching stays />)
    const field = await screen.findByRole('textbox', { name: 'Search' })
    field.focus()
    fireEvent.keyDown(field, { key: 'Escape' })
    const pressed = vi.fn()
    addEventListener('keydown', pressed, true)
    await vimiumEscape(field)
    removeEventListener('keydown', pressed, true)
    expect(pressed).not.toHaveBeenCalled()
  })

  test('is not pressed again for a field the page disabled as it left', async () => {
    render(<Searching disableOnBlur />)
    await vimiumEscape(await screen.findByRole('textbox', { name: 'Search' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})
