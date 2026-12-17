import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import type { Security } from '@openagt/hooks'
import { ownUrl, vmAddress } from './vm-address.js'
import { changeSecurity } from '@openagt/hooks'

// The secure address once this computer has had a VM: a plain server stands in for the HTTPS one, and another for the VM's OpenAgent.

const listen = (server: Server): Promise<number> => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))

async function addresses(vm: () => Security['vm']) {
  const seen: { method?: string; url?: string; headers: IncomingHttpHeaders; body: string }[] = []
  const inVm = createServer((req, res) => {
    let body = ''
    req.on('data', c => (body += c))
    req.on('end', () => {
      seen.push({ ...(req.method ? { method: req.method } : {}), ...(req.url ? { url: req.url } : {}), headers: req.headers, body })
      res.writeHead(200, { 'content-type': 'text/plain', 'x-from': 'vm' }).end('the VM')
    })
  })
  const sockets = new WebSocketServer({ server: inVm })
  sockets.on('connection', ws => ws.on('message', said => ws.send(`VM heard ${String(said)}`)))
  const target = { host: '127.0.0.1', port: await listen(inVm) }
  const address = vmAddress(vm, target)
  const front = createServer((req, res) => void (address.handle(req, res) || res.end("this computer's")))
  front.on('upgrade', (req, socket, head) => void (address.upgrade(req, socket, head) || socket.destroy()))
  const port = await listen(front)
  const ask = (headers: Record<string, string> = {}, method = 'GET', path = '/', body = '') =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method, headers: { host: 'openagent.build', ...headers } }, res => {
        let said = ''
        res.on('data', c => (said += c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: said }))
      })
      req.on('error', reject)
      req.end(body)
    })
  const stopVm = () => {
    for (const client of sockets.clients) client.terminate()
    inVm.closeAllConnections()
    return new Promise(resolve => inVm.close(resolve))
  }
  const close = async () => {
    await stopVm().catch(() => {})
    front.closeAllConnections()
    await new Promise(resolve => front.close(resolve))
  }
  return { seen, target, port, ask, stopVm, close }
}

const PAGE = { 'sec-fetch-mode': 'navigate' }

test("with no VM the address is this computer's own; in the VM itself too", async () => {
  let vm: Security['vm']
  const at = await addresses(() => vm)
  try {
    assert.equal((await at.ask(PAGE)).body, "this computer's")
    vm = 'inside'
    assert.equal((await at.ask(PAGE)).body, "this computer's")
  } finally {
    await at.close()
  }
})

test("with the VM on, every request is the VM's, and a page of the address calls it as a page of its own; another site's stays another's", async () => {
  const at = await addresses(() => 'on')
  try {
    const own = `${at.target.host}:${at.target.port}`
    const answer = await at.ask({ origin: 'https://openagent.build', 'content-type': 'application/json' }, 'POST', '/_rpc/sendStart?x=1', '["go"]')
    assert.deepEqual([answer.status, answer.body, answer.headers['x-from']], [200, 'the VM', 'vm'])
    assert.deepEqual([at.seen[0]!.method, at.seen[0]!.url, at.seen[0]!.body, at.seen[0]!.headers.host, at.seen[0]!.headers.origin], ['POST', '/_rpc/sendStart?x=1', '["go"]', own, `http://${own}`])
    await at.ask({ origin: 'https://evil.example' }, 'POST')
    assert.equal(at.seen[1]!.headers.origin, 'https://evil.example')
  } finally {
    await at.close()
  }
})

test("the first page a browser opens there clears what this computer's dashboard had kept, once", async () => {
  const at = await addresses(() => 'on')
  try {
    const first = await at.ask(PAGE)
    assert.equal(first.headers['clear-site-data'], '"cache", "storage"')
    assert.match(String(first.headers['set-cookie']), /^openagent-vm=1; .*Secure; HttpOnly/)
    assert.equal((await at.ask({ ...PAGE, cookie: 'a=b; openagent-vm=1' })).headers['clear-site-data'], undefined)
    assert.equal((await at.ask({ 'sec-fetch-mode': 'cors' })).headers['clear-site-data'], undefined, "a page's own calls clear nothing")
  } finally {
    await at.close()
  }
})

test("while no VM answers, a person is led to this computer's own, and its dashboard is never served there again", async () => {
  let vm: Security['vm'] = 'on'
  const at = await addresses(() => vm)
  try {
    await at.stopVm()
    const starting = await at.ask(PAGE)
    assert.deepEqual([starting.status, starting.headers.location, starting.headers['cache-control']], [302, 'http://localhost:4200/secure', 'no-store'])
    for (const state of ['off', 'deleted'] as const) {
      vm = state
      const led = await at.ask(PAGE, 'GET', '/some/session')
      assert.deepEqual([led.status, led.headers.location, led.body], [302, 'http://localhost:4200', ''], state)
      assert.equal((await at.ask({ 'sec-fetch-mode': 'cors' }, 'POST', '/_rpc/onProjects')).status, 503, state)
    }
  } finally {
    await at.close()
  }
})

test('a WebSocket is passed on both ways, and refused while no VM answers', async () => {
  let vm: Security['vm'] = 'on'
  const at = await addresses(() => vm)
  const open = () =>
    new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${at.port}/_live`)
      ws.on('open', () => ws.send('hello'))
      ws.on('message', said => (resolve(String(said)), ws.close()))
      ws.on('error', reject)
    })
  try {
    assert.equal(await open(), 'VM heard hello')
    vm = 'off'
    await assert.rejects(open())
  } finally {
    await at.close()
  }
})

test("this computer's dashboard is opened at localhost once its secure address is the VM's, at that address before", () => {
  try {
    assert.equal(ownUrl(process.env, 4200, 'https://openagent.build'), 'https://openagent.build')
    changeSecurity({ vm: 'deleted' })
    assert.equal(ownUrl(process.env, 4200, 'https://openagent.build'), 'http://localhost:4200')
    assert.equal(ownUrl(process.env, 4200, undefined), undefined)
  } finally {
    changeSecurity({ vm: undefined })
  }
})
