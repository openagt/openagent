import { afterEach, expect, test, vi } from 'vitest'
import { isUnreachable, knowModuleReads, rpc } from './rpc.js'

// The reads a page asks in the same task go to OpenAgent as one request, and each is handed its
// answer the moment its line comes (`src/rpc-batch.ts`).

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

const read = (name: string) => rpc<(ctx: never, ...args: unknown[]) => Promise<unknown>>(name)

/** A body whose pieces are sent one at a time, as the test says. */
function lines(): { body: ReadableStream<Uint8Array>; send: (line: string) => void; end: () => void } {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: c => void (controller = c) })
  return { body, send: line => controller.enqueue(new TextEncoder().encode(line)), end: () => controller.close() }
}

test('reads asked together are one request, named in its address; each is answered as its line comes, whatever the order', async () => {
  knowModuleReads([{ package: '@openagt/github-ui', reads: ['home'] }])
  const stream = lines()
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(stream.body))
  vi.stubGlobal('fetch', fetchMock)
  const projects = read('onProjects')()
  const agents = read('onModuleAgents')('p1')
  const module = read('%40openagt%2Fgithub-ui/home')('p1', {})
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  const [url, init] = fetchMock.mock.calls[0]!
  expect(url).toBe('/_rpc/_batch?onProjects&onModuleAgents&%40openagt%2Fgithub-ui/home')
  expect(JSON.parse(init!.body as string)).toEqual([
    ['onProjects', []],
    ['onModuleAgents', ['p1']],
    ['%40openagt%2Fgithub-ui/home', ['p1', {}]],
  ])
  // The second comes first: it is answered without waiting for the others.
  stream.send('1 200 12 {"ret":["a1"]}\n0 20')
  expect(await agents).toEqual(['a1'])
  // A line cut across two pieces of the stream is read whole.
  stream.send('0 15 {"ret":[]}\n')
  expect(await projects).toEqual([])
  // One that never comes: OpenAgent did not answer it.
  stream.end()
  expect(isUnreachable(await module.catch((err: unknown) => err))).toBe(true)
})

test("a call's refusal is its own: it fails as it would have alone, and the others are answered", async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('0 500 3 {"error":"no such project"}\n1 200 4 {"ret":1}\n')))
  const [failed, answered] = await Promise.allSettled([read('onModuleAgents')('nope'), read('onProjects')()])
  expect(failed).toMatchObject({ status: 'rejected', reason: { message: 'no such project' } })
  expect(answered).toEqual({ status: 'fulfilled', value: 1 })
})

test('a read asked alone, a call that changes something, and every call while the batches are off, go on their own', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ret: null })))
  vi.stubGlobal('fetch', fetchMock)
  await read('onProjects')()
  await Promise.all([read('sendStartedAgain')('p1', 'a1'), read('onModuleAgents')('p1')])
  localStorage.setItem('openagent:calls-each', '1')
  await Promise.all([read('onProjects')(), read('onModuleAgents')('p1')])
  expect(fetchMock.mock.calls.map(call => (call as unknown as [string])[0])).toEqual(['/_rpc/onProjects', '/_rpc/sendStartedAgain', '/_rpc/onModuleAgents', '/_rpc/onProjects', '/_rpc/onModuleAgents'])
})

test('a batch refused whole (signed out, say) answers each call as the request was', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Sign in first.' }), { status: 403 })))
  const both = await Promise.allSettled([read('onModuleAgents')('p1'), read('onProjects')()])
  expect(both).toMatchObject([
    { status: 'rejected', reason: { message: 'Sign in first.' } },
    { status: 'rejected', reason: { message: 'Sign in first.' } },
  ])
})

test("a gateway's 502 in OpenAgent's place, as it restarts for an update, is OpenAgent not answering, for each call of the batch", async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })))
  const both = await Promise.allSettled([read('onModuleAgents')('p1'), read('onProjects')()])
  expect(both.map(one => one.status === 'rejected' && isUnreachable(one.reason))).toEqual([true, true])
})
