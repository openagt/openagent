import { afterEach, describe, expect, test, vi } from 'vitest'
import { CHANGE_BACK_MS, READ_MOST_MS, isUnreachable, knowModuleReads, openEvents, rpc } from './rpc.js'

// What reaches the daemon for an optional argument left out. JSON writes a trailing `undefined` as
// `null`, and the launcher's check, asked with no coding agent picked, ran `--driver null`.

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** The argument list the daemon would parse, for one call. */
async function sent(call: () => Promise<unknown>): Promise<unknown> {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ret: null })))
  vi.stubGlobal('fetch', fetchMock)
  await call()
  const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
  return JSON.parse(init.body as string)
}

const check = rpc<(projectId: string, agentId?: string) => Promise<null>>('onSessionMenu')

test('a trailing argument left out is not sent', async () => {
  expect(await sent(() => check('p1', undefined))).toEqual(['p1'])
})

test('a trailing argument given is sent', async () => {
  expect(await sent(() => check('p1', 'a1'))).toEqual(['p1', 'a1'])
})

test('the lines a stream brings before anyone listens are handed over, in order, once someone does', async () => {
  // A run on another computer: the server has its first lines already, and sends them at once.
  const frames = ['{"kind":"driver","event":{"type":"start","prompt":"hi"}}', '{"kind":"session","sessionId":"s"}']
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

test("a request that never reached OpenAgent (it restarts, say) is told apart from a refusal; one the caller gave up on stays the caller's", async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
  const failed = await check('p1').catch((err: unknown) => err)
  expect(isUnreachable(failed)).toBe(true)
  expect((failed as Error).message).toBe('Can’t reach OpenAgent: it may be restarting. Try again in a moment.')
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'no such project' }), { status: 404 })))
  expect(isUnreachable(await check('p1').catch((err: unknown) => err))).toBe(false)
  const ask = new AbortController()
  ask.abort()
  vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new DOMException('aborted', 'AbortError'))))
  const given = await rpc<() => Promise<null>>('onProjects', { signal: ask.signal })().catch((err: unknown) => err)
  expect(isUnreachable(given)).toBe(false)
})

test('a read sent on a connection that went away without a word is given up after a while as OpenAgent not answering, so its poll goes on; a call that changes something is never cut short', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const unanswered = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_answer, refuse) => init.signal?.addEventListener('abort', () => refuse(new DOMException('aborted', 'AbortError')))))
    vi.stubGlobal('fetch', unanswered)
    const read = check('p1').catch((err: unknown) => err)
    const two = Promise.all([check('p2').catch((err: unknown) => err), rpc<() => Promise<null>>('onProjects')().catch((err: unknown) => err)])
    await vi.advanceTimersByTimeAsync(READ_MOST_MS - 1)
    let settled = false
    void read.then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(isUnreachable(await read)).toBe(true)
    // Asked together, in one request: each is given up the same way.
    expect((await two).map(isUnreachable)).toEqual([true, true])
    const change = rpc<() => Promise<null>>('sendStartedAgain')()
    await vi.advanceTimersByTimeAsync(READ_MOST_MS * 2)
    const init = (unanswered.mock.calls.at(-1) as unknown as [string, RequestInit])[1]
    expect(init.signal ?? null).toBeNull()
    void change.catch(() => {})
  } finally {
    vi.useRealTimers()
  }
})

test('a change that meets OpenAgent restarting is made again until OpenAgent is back, and is given up after CHANGE_BACK_MS, at once on a device that is offline (#3097)', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const change = rpc<() => Promise<string>>('sendStartedAgain')
    // Back after two asks: the third is answered, and the press never fails.
    let asks = 0
    vi.stubGlobal('fetch', vi.fn(async () => (++asks < 3 ? Promise.reject(new TypeError('Failed to fetch')) : new Response(JSON.stringify({ ret: 'done' })))))
    const done = change()
    await vi.advanceTimersByTimeAsync(4_000)
    expect(await done).toBe('done')
    expect(asks).toBe(3)
    // Never back: said after CHANGE_BACK_MS, not before.
    const gone = vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')))
    vi.stubGlobal('fetch', gone)
    let failed: unknown
    void change().catch((err: unknown) => (failed = err))
    await vi.advanceTimersByTimeAsync(CHANGE_BACK_MS - 4_000)
    expect(failed).toBeUndefined()
    await vi.advanceTimersByTimeAsync(4_000)
    expect(isUnreachable(failed)).toBe(true)
    // Offline: nothing says when the device is back, so the press says it at once.
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    gone.mockClear()
    expect(isUnreachable(await change().catch((err: unknown) => err))).toBe(true)
    expect(gone).toHaveBeenCalledTimes(1)
  } finally {
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})

test("a gateway's 502, 503 or 504 in OpenAgent's place (it restarts for an update) is OpenAgent not answering; one OpenAgent itself said is its refusal", async () => {
  for (const status of [502, 503, 504]) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status })))
    expect(isUnreachable(await check('p1').catch((err: unknown) => err))).toBe(true)
  }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'the store is down' }), { status: 503, headers: { 'x-openagent-build': 'b1' } })))
  const refused = await check('p1').catch((err: unknown) => err)
  expect(isUnreachable(refused)).toBe(false)
  expect((refused as Error).message).toBe('the store is down')
})

test("a refusal that says no reason is said in words, never by the call's name", async () => {
  const read = rpc<() => Promise<null>>('%40openagt%2Ftickets/list')
  for (const [status, said] of [
    [500, 'OpenAgent ran into an error (500)'],
    [404, 'OpenAgent does not know this request: reload the page (404)'],
    [403, 'OpenAgent refused the request (403)'],
  ] as const) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>no</html>', { status, headers: { 'x-openagent-build': 'b1' } })))
    expect(((await read().catch((err: unknown) => err)) as Error).message).toBe(said)
  }
})

describe('a question the parts of a page each ask at once is asked once', () => {
  /** A fetch that answers only when told, each request with its own number; each call sent on its own (the batches are rpc-batch.test.ts'). */
  function held() {
    localStorage.setItem('openagent:calls-each', '1')
    const answers: (() => void)[] = []
    let asked = 0
    const fetchMock = vi.fn(
      (_url: string, _init: RequestInit) =>
        new Promise<Response>(resolve => {
          const n = asked++
          answers.push(() => resolve(new Response(JSON.stringify({ ret: { n, list: [n] } }))))
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    return { fetchMock, answerAll: () => answers.splice(0).forEach(answer => answer()) }
  }
  const projects = rpc<() => Promise<{ n: number; list: number[] }>>('onProjects')
  const agents = rpc<(projectId: string) => Promise<{ n: number; list: number[] }>>('onRun')
  const stop = rpc<(projectId: string, agentId: string) => Promise<unknown>>('sendStartedAgain')
  const repos = rpc<(projectId: null, input: object) => Promise<unknown>>(`${encodeURIComponent('@openagt/projects')}/repos`)
  const addProject = rpc<(projectId: null, input: object) => Promise<unknown>>(`${encodeURIComponent('@openagt/projects')}/addProject`)

  test('a read asked while the same one is on its way waits for its answer, each caller with a copy of its own', async () => {
    const { fetchMock, answerAll } = held()
    const asked = [projects(), projects(), agents('p1'), agents('p2')]
    answerAll()
    const [one, two, ...rest] = await Promise.all(asked)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(one).toEqual(two)
    expect(one).not.toBe(two)
    expect(rest.map(answer => answer.n)).toEqual([1, 2])
    // Answered: the next one asks again.
    const again = projects()
    answerAll()
    expect((await again).n).toBe(3)
  })

  test('a call that changes something is never shared, and a read asked after it starts is asked anew', async () => {
    const { fetchMock, answerAll } = held()
    const before = projects()
    const stops = [stop('p1', 'a1'), stop('p1', 'a1')]
    const after = projects()
    answerAll()
    await Promise.all([before, after, ...stops])
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  test("a module's function is shared only where the module list says it only reads", async () => {
    knowModuleReads([{ package: '@openagt/projects', reads: ['repos'] }])
    const { fetchMock, answerAll } = held()
    const asked = [repos(null, {}), repos(null, {}), addProject(null, { path: '/a' }), addProject(null, { path: '/a' })]
    answerAll()
    await Promise.all(asked)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/_rpc/%40openagt%2Fprojects/repos', '/_rpc/%40openagt%2Fprojects/addProject', '/_rpc/%40openagt%2Fprojects/addProject'])
  })
})
