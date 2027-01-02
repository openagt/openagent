import { afterEach, expect, test, vi } from 'vitest'
import { SESSIONS_ID } from '../../../../ui/src/project-address.js'
import { openEvents } from './open-events.js'

afterEach(() => void vi.unstubAllGlobals())

test('the lines a stream brings before anyone listens are handed over, in order, once someone does', async () => {
  // A session on another computer: the server has its first lines already, and sends them at once.
  const frames = ['{"kind":"driver","event":{"type":"start","prompt":"hi"}}', '{"kind":"session","agentProviderSessionId":"s"}']
  const body = new ReadableStream<Uint8Array>({
    start: controller => {
      for (const data of frames) controller.enqueue(new TextEncoder().encode(`data: ${data}\n\n`))
    },
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body)))
  const channel = await openEvents('p1', 'a1')
  await new Promise(resolve => setTimeout(resolve, 20))
  const got: unknown[] = []
  channel.listen(event => got.push(event))
  expect(got).toEqual(frames.map(data => JSON.parse(data)))
  channel.close()
})

test('the stream is asked for by the session, its project where it has one, and the first line the page holds', async () => {
  const fetched = vi.fn(async (_address: string) => new Response(new ReadableStream<Uint8Array>()))
  vi.stubGlobal('fetch', fetched)
  for (const channel of [await openEvents('p1', 'a1'), await openEvents('p1', 'a1', 600), await openEvents(SESSIONS_ID, 'a1')]) channel.close()
  expect(fetched.mock.calls.map(([address]) => address)).toEqual(['/_session-events?projectId=p1&sessionId=a1', '/_session-events?projectId=p1&sessionId=a1&from=600', '/_session-events?sessionId=a1'])
})
