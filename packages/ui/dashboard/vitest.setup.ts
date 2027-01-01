import { createElement } from 'react'
import { configure } from '@testing-library/react'
import { beforeEach, vi } from 'vitest'
import { forgetRemembered } from './lib/use-async.js'

// Testing Library's async queries (`findBy*`, `waitFor`) give up after 1s by default, which is
// not enough on a loaded computer (#886). Several components here assert through a Base UI menu,
// which portals and then positions itself, so the element under assertion arrives a frame or two
// after the click. That takes ~40ms idle, and CI ran 39 suites at once and blew past the second:
// `PreviewBar.test.tsx:43` failed with "Unable to find an element with the text: api" at 1079ms,
// turning main red for a component that works.
//
// The timeout is a ceiling, not a delay: a passing query still returns as soon as it matches, so
// this costs nothing when things are healthy and only buys patience when the computer is starved.
configure({ asyncUtilTimeout: 5000 })

// The answers `use-async` remembers per key live for the page's life, which in a test run is the
// whole file, and the ones it stores live in the browser's storage: forget both before each test,
// so one test's answer is never another's first frame.
beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
})

// A test's page has no OpenAgent to be told of changes by (lib/sessions-changed.ts): jsdom's own `WebSocket`
// would look for one on port 3000 of this computer. A test of what is told brings its own.
globalThis.WebSocket = undefined as never

// jsdom has no `matchMedia`: a test sees the page as a reader who asked for less motion does, with nothing moving over frames.
const media = (query: string, matches: boolean) => ({ matches, media: query, addEventListener: () => {}, removeEventListener: () => {}, onchange: null, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }) as MediaQueryList
const matchMedia = window.matchMedia?.bind(window)
window.matchMedia = (query: string) => (query.includes('prefers-reduced-motion') ? media(query, true) : matchMedia ? matchMedia(query) : media(query, false))

// jsdom has no `IntersectionObserver`: here nothing ever comes into view, and a test of what does
// brings its own.
window.IntersectionObserver = class {
  root = null
  rootMargin = ''
  scrollMargin = ''
  thresholds = []
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}

// A tooltip opens once the pointer has rested on its trigger a moment (ui/tooltip.tsx), and a
// test's pointer never rests: it only arrives. Here every tooltip opens as the pointer comes.
vi.mock('@base-ui/react/tooltip', async importOriginal => {
  const { Tooltip } = await importOriginal<typeof import('@base-ui/react/tooltip')>()
  const Trigger = (props: Record<string, unknown>) => createElement(Tooltip.Trigger, { ...props, delay: 0 })
  return { Tooltip: { ...Tooltip, Trigger } }
})
