import { afterEach, expect, test, vi } from 'vitest'

// A call that changes something (a message sent) goes out whatever the page does next: leaving it,
// a reload or a closed tab does not cancel it, and the page does not reload itself for a new build
// while one is on its way.

// The setup loads the page's transport already: this file's copy hears the builds here.
const heardBuild = vi.fn()
vi.resetModules()
vi.doMock('./build-watch.js', async () => ({ ...(await vi.importActual<typeof import('./build-watch.js')>('./build-watch.js')), heardBuild }))
const { rpc } = await import('./rpc.js')

afterEach(() => {
  vi.unstubAllGlobals()
  heardBuild.mockReset()
})

const answer = (): Response => new Response(JSON.stringify({ ret: { ok: true } }), { headers: { 'x-openagent-build': 'bbbb2222' } })

test('a call that changes something goes with keepalive, a read and one too big for it without', async () => {
  const fetchMock = vi.fn(async () => answer())
  vi.stubGlobal('fetch', fetchMock)
  localStorage.setItem('openagent:calls-each', '1')
  await rpc<(text: string) => Promise<unknown>>('sendMessage')('and make it blue')
  await rpc<(text: string) => Promise<unknown>>('sendMessage')('x'.repeat(40 * 1024))
  await rpc<() => Promise<unknown>>('onProjects')()
  localStorage.clear()
  const inits = fetchMock.mock.calls.map(call => (call as unknown as [string, RequestInit])[1])
  expect(inits.map(init => init.keepalive === true)).toEqual([true, false, false])
})

test('a new build heard while a change is on its way reloads the page only once it is answered', async () => {
  // Whether the page may reload, as each answer says the new build.
  const safeThen: boolean[] = []
  heardBuild.mockImplementation((_build: string | null, deps: { safe: () => boolean }) => void safeThen.push(deps.safe()))
  vi.stubGlobal('fetch', vi.fn(async () => answer()))
  // The send's own answer: the send is not done with yet.
  await rpc<(text: string) => Promise<unknown>>('sendMessage')('and make it blue')
  // The next answer, a read's, once it is.
  await rpc<() => Promise<unknown>>('onProjects')()
  expect(safeThen).toEqual([false, true])
})
