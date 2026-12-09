import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { BUILD_HEADER as SERVED_HEADER } from '../../src/dashboard/build-id.js'
import { BUILD_HEADER, heardBuild, isOutdated, missingFile, reloadWith, resetBuildWatch, useOutdatedPage } from './build-watch.js'

// An open page across an OpenAgent update (#2452), as Vike's deployment synchronization (#2637): it
// notices the build changed and goes on as it is; only a file of the old build found gone reloads it.

afterEach(() => resetBuildWatch())

test('the build is read from the header the server sends', () => {
  expect(BUILD_HEADER).toBe(SERVED_HEADER)
})

describe('a new build heard', () => {
  test("the first heard is the page's own; the same again or none: in sync; another: out of sync, with no reload", () => {
    const reload = vi.fn()
    reloadWith(reload)
    const { result } = renderHook(() => useOutdatedPage())
    heardBuild('aaaa1111')
    heardBuild('aaaa1111')
    heardBuild(null)
    expect(result.current).toBe(false)
    act(() => heardBuild('bbbb2222'))
    expect(result.current).toBe(true)
    expect(isOutdated()).toBe(true)
    heardBuild('bbbb2222')
    expect(reload).not.toHaveBeenCalled()
  })

  test("OpenAgent back on the page's own build: in sync again", () => {
    heardBuild('aaaa1111')
    heardBuild('bbbb2222')
    heardBuild('aaaa1111')
    expect(isOutdated()).toBe(false)
  })
})

describe('a file the page loads late did not load', () => {
  test('in sync: it is no old build gone, and nothing reloads', () => {
    const reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
    expect(missingFile()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  test('out of sync: the page reloads into the new build, once per build, so a file missing anyway loops no reload', () => {
    const reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
    heardBuild('bbbb2222')
    expect(missingFile()).toBe(true)
    expect(missingFile()).toBe(false)
    expect(reload).toHaveBeenCalledOnce()
  })
})
