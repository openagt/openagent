import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { FocusHome } from './focus-home.js'
import { keysUntaken, useRoute } from './use-route.js'
import { heardBuild, reloadWith, resetBuildWatch } from './build-watch.js'
import { projectAddresses } from '../../src/project-address.js'

// F1: this used to mock Vike's `usePageContext` and `navigate`. There is nothing to mock now —
// the hook reads `window.location` and writes through `history`, both of which jsdom implements,
// so these drive the real thing.

const at = (path: string): void => window.history.replaceState(null, '', path)

const projects = projectAddresses(['my-repo-a1'], ['logs'])

describe('useRoute', () => {
  beforeEach(() => {
    at('/')
  })

  it('reads the route from the live URL', () => {
    at('/my-repo/1-run')
    expect(renderHook(() => useRoute(projects)).result.current.route).toEqual({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' })
  })

  it('tells the keyboard a control was given, as the one that had it went, from one the person moved', async () => {
    const page = (gone: boolean) => createElement(FocusHome, null, gone ? null : createElement('button', { id: 'gone' }), createElement('button', { id: 'near' }), createElement('button', { id: 'far' }))
    const { rerender } = render(page(false))
    document.getElementById('gone')!.focus()
    rerender(page(true))
    const near = document.getElementById('near')!
    await waitFor(() => expect(document.activeElement).toBe(near))
    expect(keysUntaken()).toBe(true)
    act(() => document.getElementById('far')!.focus())
    expect(keysUntaken()).toBe(false)
    cleanup()
  })

  it('tells the keyboard left where the page was opened from, from one the person moved since', () => {
    const [link, other] = [document.createElement('button'), document.createElement('button')]
    document.body.append(link, other)
    const { result } = renderHook(() => useRoute(projects))
    expect(keysUntaken()).toBe(true)
    link.focus()
    expect(keysUntaken()).toBe(false)
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    expect(keysUntaken()).toBe(true)
    other.focus()
    expect(keysUntaken()).toBe(false)
    link.remove()
    other.remove()
    expect(keysUntaken()).toBe(true)
  })

  it('navigates to a route, and the hook re-reads it', () => {
    const { result } = renderHook(() => useRoute(projects))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    expect(window.location.pathname).toBe('/my-repo/1-run')
    expect(result.current.route).toEqual({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' })
  })

  it('a navigation is a history entry, so Back returns to where you were', () => {
    const { result } = renderHook(() => useRoute(projects))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: null, scope: 'my-repo-a1' }))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    expect(window.history.length).toBeGreaterThan(1)
    expect(window.location.pathname).toBe('/my-repo/1-run')
  })

  it('an adjust replaces the history entry, rather than adding one', () => {
    const { result } = renderHook(() => useRoute(projects))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    const entries = window.history.length
    act(() => result.current.adjust({ projectId: 'my-repo-a1', sessionId: null, scope: 'my-repo-a1' }))
    expect(window.location.pathname).toBe('/my-repo/new')
    expect(window.history.length).toBe(entries)
  })

  it('does not add a history entry for where it already is', () => {
    at('/my-repo/new')
    const { result } = renderHook(() => useRoute(projects))
    const entries = window.history.length
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: null, scope: 'my-repo-a1' }))
    expect(window.history.length).toBe(entries)
  })

  it('follows Back and Forward, which the browser drives', () => {
    const { result } = renderHook(() => useRoute(projects))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    // jsdom dispatches popstate asynchronously for back(), so drive the event the way it would.
    act(() => {
      window.history.replaceState(null, '', '/my-repo/new')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(result.current.route).toEqual({ projectId: 'my-repo-a1', sessionId: null, scope: 'my-repo-a1' })
  })

  it('Back to a page that scrolled comes back to its place, once the page is tall enough to have it again', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(800)
    const tall = vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(0)
    let grown = (): void => {}
    vi.stubGlobal('ResizeObserver', class { constructor(seen: () => void) { grown = seen } observe() {} disconnect() {} })
    try {
      const { result } = renderHook(() => useRoute(projects))
      act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
      // The new page opened at its top.
      expect(scrollTo).toHaveBeenCalledWith(0, 0)
      scrollTo.mockClear()
      scrollY.mockReturnValue(0)
      // Back: the entry left kept its place, and the lists that fill the page have not shown yet.
      await act(async () => {
        const back = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }))
        window.history.back()
        await back
      })
      expect(window.location.pathname).toBe('/')
      expect(scrollTo).not.toHaveBeenCalled()
      tall.mockReturnValue(800 + window.innerHeight)
      grown()
      expect(scrollTo).toHaveBeenCalledWith(0, 800)
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })

  it('a new page opens at its top, its own page, another project\'s and Settings alike; a change of the query alone leaves the page where it was scrolled', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      at('/my-repo/logs')
      const { result, rerender } = renderHook(() => useRoute(projects))
      act(() => result.current.go({ projectId: null, sessionId: null, page: 'logs' }))
      expect(scrollTo).toHaveBeenCalledWith(0, 0)
      scrollTo.mockClear()
      act(() => result.current.go({ projectId: null, sessionId: null, page: 'accounts' }))
      expect(scrollTo).toHaveBeenCalledWith(0, 0)
      scrollTo.mockClear()
      act(() => result.current.go({ projectId: null, sessionId: null, settings: 'general' }))
      expect(scrollTo).toHaveBeenCalledWith(0, 0)
      act(() => result.current.go({ projectId: null, sessionId: null, page: 'logs' }))
      scrollTo.mockClear()
      at('/logs?q=races')
      rerender()
      act(() => result.current.go({ projectId: null, sessionId: null, page: 'logs' }))
      expect(window.location.search).toBe('')
      expect(scrollTo).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('reads the picked project off the address, and a change of it alone is a navigation (#1513)', () => {
    at('/my-repo/logs')
    const { result } = renderHook(() => useRoute(projects))
    expect(result.current.route).toEqual({ projectId: null, sessionId: null, page: 'logs', pagePath: [], scope: 'my-repo-a1' })
    act(() => result.current.go({ projectId: null, sessionId: null, page: 'logs' }))
    expect(window.location.pathname + window.location.search).toBe('/logs')
    expect(result.current.route).toEqual({ projectId: null, sessionId: null, page: 'logs', pagePath: [] })
  })

  it('reads the address again when the projects it names change', () => {
    at('/my-repo/new')
    const { result, rerender } = renderHook(({ named }) => useRoute(named), { initialProps: { named: projectAddresses([], []) } })
    expect(result.current.route).toEqual({ projectId: 'my-repo', sessionId: null, scope: 'my-repo' })
    rerender({ named: projects })
    expect(result.current.route).toEqual({ projectId: 'my-repo-a1', sessionId: null, scope: 'my-repo-a1' })
  })

  it("on a project's session page the project is picked, and `?all` is every project", () => {
    at('/my-repo/new')
    const { result } = renderHook(() => useRoute(projects))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run' }))
    expect(window.location.pathname + window.location.search).toBe('/my-repo/1-run?all')
    expect(result.current.route).toEqual({ projectId: 'my-repo-a1', sessionId: '1-run' })
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    expect(window.location.pathname + window.location.search).toBe('/my-repo/1-run')
  })

  it("a project's New agent session page picks its project, from every project too (#2865)", () => {
    at('/session')
    const { result } = renderHook(() => useRoute(projects))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: null }))
    expect(window.location.pathname + window.location.search).toBe('/my-repo/new')
    expect(result.current.route).toEqual({ projectId: 'my-repo-a1', sessionId: null, scope: 'my-repo-a1' })
  })
})

describe('a page OpenAgent was updated under (#2637)', () => {
  let reload = vi.fn()
  beforeEach(() => {
    at('/')
    reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
  })
  afterEach(() => resetBuildWatch())

  it('moves in the page as any while in sync', () => {
    const { result } = renderHook(() => useRoute(projects))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    expect(result.current.route.sessionId).toBe('1-run')
    expect(reload).not.toHaveBeenCalled()
  })

  it('stays as it is when the new build is heard, and its next move writes the entry and loads it anew', () => {
    const { result } = renderHook(() => useRoute(projects))
    act(() => heardBuild('bbbb2222'))
    expect(reload).not.toHaveBeenCalled()
    const entries = window.history.length
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    expect(window.location.pathname).toBe('/my-repo/1-run')
    expect(window.history.length).toBe(entries + 1)
    expect(reload).toHaveBeenCalledOnce()
    // Not drawn by the old build: the page loading anew draws it.
    expect(result.current.route.sessionId).toBe(null)
  })

  it('Back or Forward loads the address reached anew', () => {
    const { result } = renderHook(() => useRoute(projects))
    act(() => result.current.go({ projectId: 'my-repo-a1', sessionId: '1-run', scope: 'my-repo-a1' }))
    heardBuild('bbbb2222')
    act(() => {
      window.history.replaceState(null, '', '/my-repo/new')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(reload).toHaveBeenCalledOnce()
    expect(result.current.route.sessionId).toBe('1-run')
  })

  it("a move that replaces the entry (Settings' entries) loads anew; a correction of the address does not", () => {
    const { result } = renderHook(() => useRoute(projects))
    heardBuild('bbbb2222')
    act(() => result.current.adjust({ projectId: 'my-repo-a1', sessionId: null, scope: 'my-repo-a1' }))
    expect(reload).not.toHaveBeenCalled()
    act(() => result.current.adjust({ projectId: null, sessionId: null, settings: 'updates' }, '', { move: true }))
    expect(window.location.pathname).toBe('/settings/updates')
    expect(reload).toHaveBeenCalledOnce()
  })
})
