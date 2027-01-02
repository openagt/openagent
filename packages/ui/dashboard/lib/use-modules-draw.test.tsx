import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { heardBuild, reloadWith, resetBuildWatch } from './build-watch.js'
import { tellPluginsSwitched } from './plugins-switched.js'
import { forgetRemembered } from './use-async.js'

// A page opened again has every module's code in the browser's cache: it comes in all at once, and
// the page is drawn with all of it in one go, not once per module (twenty draws of a session's page held
// the answers that had come in meanwhile for half a second).

const onModules = vi.hoisted(() => vi.fn())
vi.mock('../rpc/modules.js', () => ({ onModules }))
const { useModules } = await import('./use-modules.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  resetBuildWatch()
  vi.unstubAllGlobals()
})

/** The address of a module's browser part with one view: an Overview card, unless said. */
function moduleUrl(name: string, view = `{ place: 'overview.card', id: '${name}', label: '${name}', View: () => null }`): string {
  return `data:text/javascript,${encodeURIComponent(`export default { name: '${name}', hooks: { 'ui.view': [${view}] } }`)}`
}

test("the modules whose code comes in together are drawn together: no frame has some of them and not the others", async () => {
  onModules.mockResolvedValue(['a', 'b', 'c'].map(name => ({ package: `@x/${name}`, url: moduleUrl(name), projects: ['p1'], reads: [] })))
  // The page sheet: answered empty, as one that did not load is left out.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
  const drawn: number[] = []
  function Page() {
    const cards = useModules().views['overview.card'].length
    if (drawn.at(-1) !== cards) drawn.push(cards)
    return null
  }
  render(<Page />)
  await waitFor(() => expect(drawn.at(-1)).toBe(3))
  expect(drawn).toEqual([0, 3])
})

test("a part of Settings › Updates is a module of this computer's alone: a project's package has its other parts of Settings, and not that one", async () => {
  const part = (page: string) => `{ place: 'settings.section', in: '${page}', id: '${page}', title: '${page}', View: () => null }`
  onModules.mockResolvedValue([
    { package: '@x/computer', url: moduleUrl('computer', part('updates')), projects: ['p1'], computer: true, reads: [] },
    { package: '@x/project', url: moduleUrl('project', `${part('updates')}, ${part('accounts')}`), projects: ['p1'], reads: [] },
  ])
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
  let drawn: string[] = []
  function Page() {
    drawn = useModules().views['settings.section'].map(section => `${section.package} ${section.id}`)
    return null
  }
  render(<Page />)
  await waitFor(() => expect(drawn).toEqual(['@x/computer updates', '@x/project accounts']))
})

// The modules of a new build call what the shell of an old page lacks: a card said "host.sessionHref is not a function" (#3466).
describe('a page OpenAgent was updated under', () => {
  const listed = (name: string) => [{ package: '@x/card', url: moduleUrl(name), projects: ['p1'], reads: [] }]
  /** The Overview's cards as the page draws them. */
  function drawnCards(): { now: string[] } {
    const drawn = { now: [] as string[] }
    function Page() {
      drawn.now = useModules().views['overview.card'].map(card => card.id)
      return null
    }
    render(<Page />)
    return drawn
  }

  test('keeps the modules it has, and does not reload; on the same build, it takes a new version of one', async () => {
    const reload = vi.fn()
    reloadWith(reload)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    heardBuild('aaaa1111')
    onModules.mockResolvedValue(listed('first'))
    const drawn = drawnCards()
    await waitFor(() => expect(drawn.now).toEqual(['first']))
    onModules.mockResolvedValue(listed('second'))
    act(() => tellPluginsSwitched())
    await waitFor(() => expect(drawn.now).toEqual(['second']))

    onModules.mockClear()
    onModules.mockImplementation(async () => {
      heardBuild('bbbb2222')
      return listed('third')
    })
    act(() => tellPluginsSwitched())
    await waitFor(() => expect(onModules).toHaveBeenCalled())
    await act(() => new Promise(resolve => setTimeout(resolve, 100)))
    expect(drawn.now).toEqual(['second'])
    expect(reload).not.toHaveBeenCalled()
  })

  test('before it has any, loads anew', async () => {
    const reload = vi.fn()
    reloadWith(reload)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    heardBuild('aaaa1111')
    onModules.mockImplementation(async () => {
      heardBuild('bbbb2222')
      return listed('new')
    })
    const drawn = drawnCards()
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(drawn.now).toEqual([])
  })
})
