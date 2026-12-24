import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { HashLink } from './hash-link.js'

// jsdom lays nothing out, so it has no `scrollIntoView`.
const intoView = vi.fn()
Element.prototype.scrollIntoView = intoView
afterEach(() => {
  cleanup()
  intoView.mockClear()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})
const scrolled = () => intoView.mock.contexts.map(at => (at as Element).id)

test('a press scrolls to the heading and names it in the address in place of the one shown, keeping what the entry holds; a Ctrl+click is the browser\'s', () => {
  window.history.replaceState({ kept: true }, '', '/settings/agent-profiles')
  render(<HashLink id="default">Default</HashLink>)
  const link = screen.getByRole('link', { name: 'Default' })
  expect(scrolled()).toEqual([])
  const steps = window.history.length
  expect(fireEvent.click(link, { ctrlKey: true })).toBe(true)
  expect(scrolled()).toEqual([])
  expect(fireEvent.click(link)).toBe(false)
  expect([window.location.pathname + window.location.hash, window.history.state, window.history.length]).toEqual(['/settings/agent-profiles#default', { kept: true }, steps])
  expect(scrolled()).toEqual(['default'])
})

test('a page opened at a heading scrolls to it, and again as what stands over it is drawn, until the person scrolls', () => {
  let drawn = () => {}
  vi.stubGlobal('ResizeObserver', class { constructor(seen: () => void) { drawn = seen } observe() {} disconnect() { drawn = () => {} } })
  window.history.replaceState(null, '', '/settings/agent-profiles#reviewer')
  render(
    <>
      <HashLink id="default">Default</HashLink>
      <HashLink id="reviewer">Reviewer</HashLink>
    </>,
  )
  expect(scrolled()).toEqual(['reviewer'])
  act(() => drawn())
  expect(scrolled()).toEqual(['reviewer', 'reviewer'])
  fireEvent.wheel(window)
  act(() => drawn())
  expect(scrolled()).toEqual(['reviewer', 'reviewer'])
})
