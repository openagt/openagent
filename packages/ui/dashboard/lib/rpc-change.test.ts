import { afterEach, expect, test, vi } from 'vitest'
import { rpc } from './rpc.js'

// A call that changes something (a message sent) goes out whatever the page does next: leaving it,
// a reload or a closed tab does not cancel it.

afterEach(() => {
  vi.unstubAllGlobals()
})

const answer = (): Response => new Response(JSON.stringify({ ret: { ok: true } }), { headers: { 'x-openagent-build': 'bbbb2222' } })

test('a call that changes something goes with keepalive, a read and one too big for it without', async () => {
  const fetchMock = vi.fn(async () => answer())
  vi.stubGlobal('fetch', fetchMock)
  localStorage.setItem('openagent:calls-each', '1')
  await rpc<(ctx: never, text: string) => Promise<unknown>>('sendStartedAgain')('and make it blue')
  await rpc<(ctx: never, text: string) => Promise<unknown>>('sendStartedAgain')('x'.repeat(40 * 1024))
  await rpc<() => Promise<unknown>>('onProjects')()
  localStorage.clear()
  const inits = fetchMock.mock.calls.map(call => (call as unknown as [string, RequestInit])[1])
  expect(inits.map(init => init.keepalive === true)).toEqual([true, false, false])
})
