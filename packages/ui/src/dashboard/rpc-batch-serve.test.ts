import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { after, before, test } from 'node:test'
import { createServer, type Server } from 'node:http'
import { makeRpcMount } from './rpc-serve.js'
import { RPC_HANDLERS } from '../dashboard-rpc/index.js'
import { testDashboardContext } from '../dashboard-rpc/test-context.js'
import { parseBatchLine } from '../rpc-batch.js'

// The reads a page asks together come as one request (`rpc-batch.ts`): each is answered on a line
// of its own the moment it is ready, so a slow one keeps no other waiting, through the gzip a
// browser takes too.

let url = ''
let server: Server | undefined
/** Lets the slow read answer. */
let release: () => void = () => {}

before(async () => {
  Object.assign(RPC_HANDLERS, {
    onSlowForTest: () => new Promise(resolve => (release = () => resolve('slow'))),
    onFastForTest: (_ctx: unknown, n: number) => ({ n }),
    onThrowsForTest: () => {
      throw new Error('no such project')
    },
  })
  const mount = makeRpcMount(testDashboardContext())
  server = createServer((req, res) => void mount(req, res))
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
})
after(async () => {
  for (const name of ['onSlowForTest', 'onFastForTest', 'onThrowsForTest']) delete RPC_HANDLERS[name]
  await new Promise<void>(resolve => server!.close(() => resolve()))
})

const batch = (calls: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${url}/_rpc/_batch`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(calls) })

test('each call is answered on its line as soon as it is ready, with the time it took on the daemon, gzipped, a refusal as it would have been alone', async () => {
  // fetch asks for gzip and unpacks it: the lines are flushed through it one by one.
  const res = await batch([
    ['onSlowForTest', []],
    ['onFastForTest', [7]],
    ['onNothingLikeThis', []],
    ['onThrowsForTest', []],
  ])
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-encoding'), 'gzip')
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const lines = async (count: number): Promise<string[]> => {
    for (;;) {
      const got = text.split('\n').slice(0, -1)
      if (got.length >= count) return got
      const { done, value } = await reader.read()
      if (done) return got
      text += decoder.decode(value, { stream: true })
    }
  }
  // The three that are ready come while the slow one is still out.
  const ready = (await lines(3)).map(line => parseBatchLine(line)!)
  assert.deepEqual(
    ready.map(({ ms: _ms, ...answer }) => answer).sort((a, b) => a.at - b.at),
    [
      { at: 1, status: 200, body: '{"ret":{"n":7}}' },
      { at: 2, status: 404, body: '{"error":"no such RPC: onNothingLikeThis"}' },
      { at: 3, status: 500, body: '{"error":"no such project"}' },
    ],
  )
  const heldFor = 80
  await new Promise(resolve => setTimeout(resolve, heldFor))
  release()
  const slow = parseBatchLine((await lines(4))[3]!)!
  assert.deepEqual({ at: slow.at, status: slow.status, body: slow.body }, { at: 0, status: 200, body: '{"ret":"slow"}' })
  // Each line says how long its call took on the daemon: the slow one was held, the others were not.
  assert.ok(slow.ms >= heldFor - 5, `the slow call's ${slow.ms} ms`)
  assert.ok(ready.every(answer => answer.ms < slow.ms), JSON.stringify(ready.map(answer => answer.ms)))
  assert.equal((await reader.read()).done, true)
})

test('a batch that is not a list of [name, arguments] is refused whole', async () => {
  for (const calls of [{ name: 'onFastForTest' }, [['onFastForTest', 7]], Array.from({ length: 201 }, () => ['onFastForTest', [1]])]) {
    const res = await batch(calls)
    assert.equal(res.status, 400, JSON.stringify(calls).slice(0, 40))
    assert.match(((await res.json()) as { error: string }).error, /a batch is a JSON array/)
  }
  const plain = await fetch(`${url}/_rpc/_batch`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '[]' })
  assert.equal(plain.status, 415)
})
