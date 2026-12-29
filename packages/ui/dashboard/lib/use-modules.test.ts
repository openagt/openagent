import { afterEach, describe, expect, test } from 'vitest'
import { renderHook } from '@testing-library/react'
import { blockRender, blocksShownElsewhere, mountedOf, preloadModules, renderFor, steady, useListedPages, withoutBlocks, type MountedModules, type MountedView } from './use-modules.js'
import { useViewsAt } from '../components/Places.js'
import type { ViewPlace } from '../module/index.js'
import { SESSIONS_ID } from '../../src/project-address.js'

const modules = (loaded: boolean, pages: { id: string; label: string; projects: string[] }[] = []): MountedModules =>
  mountedOf({ views: { 'app.page': pages.map(page => ({ ...page, place: 'app.page' as const, View: () => null, package: 'a-package' })) }, loaded })

afterEach(() => localStorage.clear())

describe('the pages the sidebar lists', () => {
  test('on the next load, the last load\'s pages are listed from the first frame, until the modules are imported', () => {
    const logs = { id: 'logs', label: 'Logs', projects: ['p1'] }
    renderHook(() => useListedPages(modules(true, [logs]))).unmount()
    const { result, rerender } = renderHook(({ mounted }) => useListedPages(mounted), { initialProps: { mounted: modules(false) } })
    expect(result.current).toEqual([logs])
    rerender({ mounted: modules(true, [{ id: 'queue', label: 'Queue', projects: ['p1'] }]) })
    expect(result.current?.map(page => page.id)).toEqual(['queue'])
  })

  test('with nothing kept, not known until the modules are imported', () => {
    const { result, rerender } = renderHook(({ mounted }) => useListedPages(mounted), { initialProps: { mounted: modules(false) } })
    expect(result.current).toBeNull()
    rerender({ mounted: modules(true) })
    expect(result.current).toEqual([])
  })
})

describe('the modules of the last visit, before the page is drawn', () => {
  const links = () => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]')].map(link => link.getAttribute('href'))
  afterEach(() => document.head.replaceChildren())

  test('each is fetched and compiled ahead; a browser that kept no list, or something else in its place, fetches none', () => {
    preloadModules()
    localStorage.setItem('openagent:read:modules', JSON.stringify({ at: Date.now(), value: null }))
    preloadModules()
    expect(links()).toEqual([])
    localStorage.setItem('openagent:read:modules', JSON.stringify({ at: Date.now(), value: [{ package: '@openagt/logs', url: '/_computer-modules/logs/dashboard.js?v=1' }, { package: '@openagt/sessions-ui', url: '/_computer-modules/sessions/dashboard.js?v=2' }] }))
    preloadModules()
    expect(links()).toEqual(['/_computer-modules/logs/dashboard.js?v=1', '/_computer-modules/sessions/dashboard.js?v=2'])
  })
})

describe('how a kind of content looks, as the modules draw it', () => {
  const Card = () => null
  const Diagram = () => null
  const mounted = mountedOf({
    renders: [
      { kind: 'question', Render: Card, package: 'ask', projects: ['p1'], sessions: true },
      { kind: 'question', Render: () => null, package: 'another-ask', projects: ['p1', 'p2'] },
      { kind: 'await-choices', package: 'ask', projects: ['p1'] },
      { kind: 'mermaid', Render: Diagram, package: 'mermaid', projects: ['p2'] },
    ],
  })

  test("a question is drawn by the first module on in the run's project that draws one; a session with no project's, by one on for those sessions", () => {
    expect(renderFor(mounted, 'question', 'p1')?.package).toBe('ask')
    expect(renderFor(mounted, 'question', 'p2')?.package).toBe('another-ask')
    expect(renderFor(mounted, 'question', 'p3')).toBeUndefined()
    expect(renderFor(mounted, 'question', SESSIONS_ID)?.Render).toBe(Card)
  })

  test('a fenced block is drawn by the module that names its language; one it shows elsewhere, and one nothing names, are code', () => {
    expect(blockRender(mounted, 'mermaid')?.Render).toBe(Diagram)
    expect(blockRender(mounted, 'await-choices')).toMatchObject({ package: 'ask' })
    expect(blockRender(mounted, 'await-choices')?.Render).toBeUndefined()
    // A block fenced as a kind drawn from props is code: no text draws a question's card.
    expect(blockRender(mounted, 'question')).toBeUndefined()
    expect(blockRender(mounted, 'ts')).toBeUndefined()
    expect(blocksShownElsewhere(mounted)).toEqual(['await-choices'])
  })

  test('a text without the blocks shown elsewhere: closed ones, and one still being written', () => {
    const block = '```await-choices\n{ "title": "Which?" }\n```'
    expect(withoutBlocks(`a\n${block}\nb`, ['await-choices'])).toBe('a\n\nb')
    expect(withoutBlocks('Pick one.\n\n```await-choices\n{ "title": "Whi', ['await-choices'])).toBe('Pick one.')
    // Another language's block stays, and nothing is left out where no module shows one elsewhere.
    expect(withoutBlocks('```ts\nx\n```', ['await-choices'])).toBe('```ts\nx\n```')
    expect(withoutBlocks(` ${block} `, [])).toBe(block)
  })
})

describe('what is mounted as the modules come in one by one, and as their list is read again', () => {
  const repos = async () => ({ repos: [] })
  const where = (projects: string[]) => ({ place: 'composer.where' as const, id: 'repos', label: 'Here', repos, package: 'projects', projects })
  const card = { place: 'overview.card' as const, id: 'card', label: 'Card', View: () => null, package: 'tickets', projects: ['p1'] }

  test('a place whose entries did not change keeps its list, so what is read off it is not read again', () => {
    const first = mountedOf({ options: { 'composer.where': [where(['p1'])] }, loaded: false })
    // Another module came in, and the list it was mounted from was read again: the same projects, in a new array.
    const next = steady(first, mountedOf({ options: { 'composer.where': [where(['p1'])] }, views: { 'overview.card': [card] }, loaded: false }))
    expect(next.options['composer.where']).toBe(first.options['composer.where'])
    expect(next.views['overview.card']).toEqual([card])
  })

  test('nothing changed at all: what was mounted, as it was', () => {
    const first = mountedOf({ options: { 'composer.where': [where(['p1'])] } })
    expect(steady(first, mountedOf({ options: { 'composer.where': [where(['p1'])] } }))).toBe(first)
  })

  test('a place whose entries changed is the new list: another project has the module now', () => {
    const first = mountedOf({ options: { 'composer.where': [where(['p1'])] } })
    const next = steady(first, mountedOf({ options: { 'composer.where': [where(['p1', 'p2'])] } }))
    expect(next.options['composer.where'][0]?.projects).toEqual(['p1', 'p2'])
    expect(steady(first, mountedOf({ options: { 'composer.where': [where(['p1'])] }, loaded: false })).loaded).toBe(false)
  })
})

test('a place a package declares: nothing is there until a module fills it, and a module that fills it is a change', () => {
  const place = 'acme.shelf' as ViewPlace
  const none = mountedOf()
  const { result } = renderHook(() => useViewsAt(place, 'p1'))
  expect(result.current).toEqual([])
  const view = { place, id: 'book', View: () => null, package: '@acme/book', projects: ['p1'] } as unknown as MountedView<ViewPlace>
  const filled = mountedOf({ views: { [place]: [view] } })
  expect(steady(none, filled).views[place]).toEqual([view])
  expect(steady(filled, mountedOf({ views: { [place]: [{ ...view }] } }))).toBe(filled)
  expect(steady(filled, none).views[place]).toBeUndefined()
})
