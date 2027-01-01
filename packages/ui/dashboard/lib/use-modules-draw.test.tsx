import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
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
