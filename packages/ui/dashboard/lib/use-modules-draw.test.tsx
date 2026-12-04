import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { forgetRemembered } from './use-async.js'

// A page opened again has every module's code in the browser's cache: it comes in all at once, and
// the page is drawn with all of it in one go, not once per module (twenty draws of a run's page held
// the answers that had come in meanwhile for half a second).

const onModules = vi.hoisted(() => vi.fn())
vi.mock('../rpc/modules.js', () => ({ onModules }))
const { useModules } = await import('./use-modules.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.unstubAllGlobals()
})

/** The address of a module's browser part with one Overview card. */
function moduleUrl(name: string): string {
  return `data:text/javascript,${encodeURIComponent(`export default { name: '${name}', hooks: { 'ui.view': [{ place: 'overview.card', id: '${name}', label: '${name}', View: () => null }] } }`)}`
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
