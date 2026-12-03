import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { BUILD_HEADER as SERVED_HEADER } from '../../src/dashboard/build-id.js'
import { OutdatedPage } from '../components/OutdatedPage.js'
import { BUILD_HEADER, heardBuild, resetBuildWatch, safeToReload, useOutdatedPage } from './build-watch.js'

// An open page across an OpenAgent update (#2452): it notices the build changed, and reloads when nothing would be lost.

afterEach(() => {
  resetBuildWatch()
  document.body.innerHTML = ''
})

test('the build is read from the header the server sends', () => {
  expect(BUILD_HEADER).toBe(SERVED_HEADER)
})

describe('a reload is safe', () => {
  test('with nothing typed and nothing open', () => {
    document.body.innerHTML = '<textarea></textarea><input type="text" value="  "><input type="checkbox" checked>'
    expect(safeToReload()).toBe(true)
  })

  test('not with words in a box, a field or an editable', () => {
    document.body.innerHTML = '<textarea>half a message</textarea>'
    expect(safeToReload()).toBe(false)
    document.body.innerHTML = '<input type="search" value="parser">'
    expect(safeToReload()).toBe(false)
    document.body.innerHTML = '<div contenteditable="true">notes</div>'
    expect(safeToReload()).toBe(false)
  })

  test('not with a dialog open; a hint, a closing one, or a panel of the page is none', () => {
    document.body.innerHTML = '<div data-overlay="dialog"></div>'
    expect(safeToReload()).toBe(false)
    document.body.innerHTML = '<div data-overlay="hint"></div><div data-overlay="panel" data-closed></div><div role="dialog" aria-label="Session setup"></div>'
    expect(safeToReload()).toBe(true)
  })

  test("a control's hidden form value is no box typed in", () => {
    document.body.innerHTML = '<input tabindex="-1" aria-hidden="true" value="none"><input type="text" readonly value="a1b2c3">'
    expect(safeToReload()).toBe(true)
  })
})

describe('a new build heard', () => {
  test("the first heard is the page's own; the same again: nothing; another, with nothing to lose: the page reloads", () => {
    const reload = vi.fn()
    const deps = { safe: () => true, reload }
    heardBuild('aaaa1111', deps)
    heardBuild('aaaa1111', deps)
    heardBuild(null, deps)
    expect(reload).not.toHaveBeenCalled()
    heardBuild('bbbb2222', deps)
    expect(reload).toHaveBeenCalledOnce()
  })

  test('another while something would be lost: one line says so, and the next answer that finds it safe reloads', () => {
    const reload = vi.fn()
    let safe = false
    const deps = { safe: () => safe, reload }
    heardBuild('aaaa1111', deps)
    const { result } = renderHook(() => useOutdatedPage())
    expect(result.current).toBe(false)
    act(() => heardBuild('bbbb2222', deps))
    expect(result.current).toBe(true)
    expect(reload).not.toHaveBeenCalled()
    safe = true
    heardBuild('bbbb2222', deps)
    expect(reload).toHaveBeenCalledOnce()
  })
})

test('the line says the page is old and its Reload press reloads', () => {
  const reload = vi.fn()
  render(<OutdatedPage pinned={false} reload={reload} />)
  expect(screen.getByRole('status').textContent).toContain('OpenAgent was updated: reload this page to use the new version.')
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
  expect(reload).toHaveBeenCalledOnce()
})
