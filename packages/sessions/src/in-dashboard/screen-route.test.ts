import '../../../../scripts/only-by-test-node.mjs'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { PROJECTS } from '@openagt/plugins'
import { memorySettings } from '@openagt/plugins/testing'
import type { SessionRef } from '../engine/host.js'
import { pluginsWithSessions } from '../testing.js'
import { fakeApp } from '@openagt/ui/testing'
import { inDashboard } from './in-dashboard.js'
import { SCREEN_ROUTE } from './screen-address.js'
import { screenCallAddress, screenRoute } from './screen-route.js'

// A screen as a command of the agent's serves it (a browser's process), faked: `/stream` writes
// what it is told and stays open, `/input` records what it is sent. And OpenAgent's own routes, a
// bare server over the real handler.

async function listen(t: TestContext, handle: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; url: string }> {
  const server = createServer(handle)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

async function fakeScreen(t: TestContext) {
  const inputs: unknown[] = []
  const asked: string[] = []
  let watching = 0
  let write: ((bytes: string) => void) | undefined
  const { url } = await listen(t, (req, res) => {
    const at = new URL(req.url ?? '/', 'http://127.0.0.1')
    asked.push(`${req.method} ${at.pathname}`)
    if (at.searchParams.get('t') !== 'view') return void res.writeHead(403).end()
    if (at.pathname === '/stream') {
      // Whatever the screen says it is, it is answered as bytes.
      res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'a=b' })
      res.write('<script>alert(1)</script>')
      watching++
      write = bytes => void res.write(bytes)
      req.on('close', () => watching--)
      return
    }
    let body = ''
    req.setEncoding('utf8').on('data', chunk => (body += chunk))
    req.on('end', () => {
      const input = JSON.parse(body) as { type?: string }
      inputs.push(input)
      res.writeHead(input.type === 'bogus' ? 400 : 204).end(input.type === 'bogus' ? 'what the screen says about it' : undefined)
    })
  })
  return { screen: `${url}/?t=view`, inputs, asked, watching: () => watching, write: (bytes: string) => write!(bytes) }
}

/** OpenAgent's `/_screen` route on a computer with the project `p`, finding a session's screen by `screenOf`. */
async function openSession(t: TestContext, screenOf: (session: SessionRef) => Promise<string | undefined>, now?: () => number) {
  const settings = memorySettings()
  await settings.set(PROJECTS, [{ id: 'p', path: '/work/p', addedAt: '2026-01-01T00:00:00.000Z' }])
  const app = fakeApp({ settings, plugins: pluginsWithSessions({ screen: screenOf }) })
  const route = screenRoute(now)
  return listen(t, (req, res) => void route.handle(req, res, app))
}

const local = (screen: string | undefined) => async () => screen
const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(check(), 'waited two seconds')
}

test('what a screen shows is passed on as bytes no browser runs, for as long as someone watches', async t => {
  const screen = await fakeScreen(t)
  const { url } = await openSession(t, local(screen.screen))
  const watching = new AbortController()
  const answer = await fetch(`${url}${SCREEN_ROUTE}/stream?project=p&session=r`, { signal: watching.signal })
  assert.equal(answer.status, 200)
  assert.equal(answer.headers.get('content-type'), 'application/octet-stream')
  assert.equal(answer.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(answer.headers.get('content-security-policy'), "sandbox; default-src 'none'")
  assert.equal(answer.headers.get('set-cookie'), null, 'no header of the screen\'s is passed on')
  const reader = answer.body!.getReader()
  assert.equal(new TextDecoder().decode((await reader.read()).value), '<script>alert(1)</script>')
  screen.write('more')
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'more')
  assert.equal(screen.watching(), 1)
  watching.abort()
  await until(() => screen.watching() === 0)
})

test('what the person did is passed on as JSON, and answered with a status and nothing else', async t => {
  const screen = await fakeScreen(t)
  const { url } = await openSession(t, local(screen.screen))
  const send = (body: string) => fetch(`${url}${SCREEN_ROUTE}/input?project=p&session=r`, { method: 'POST', body })
  const taken = await send(JSON.stringify({ type: 'click', x: 1, y: 2 }))
  assert.equal(taken.status, 204)
  assert.deepEqual(screen.inputs, [{ type: 'click', x: 1, y: 2 }])
  const refused = await send(JSON.stringify({ type: 'bogus' }))
  assert.equal(refused.status, 400)
  assert.equal(await refused.text(), '', 'what the screen says about it stays there')
  assert.equal((await send('not json')).status, 400)
  // The longest text a person can paste, each of its characters three bytes.
  const pasted = { type: 'text', text: '\u20ac'.repeat(32_768) }
  assert.equal((await send(JSON.stringify(pasted))).status, 204)
  assert.deepEqual(screen.inputs.at(-1), pasted)
  // More than that is not read to its end: refused, or the connection cut.
  assert.notEqual(await send(JSON.stringify({ text: 'x'.repeat(300_000) })).then(answer => answer.status, () => 'cut'), 204)
  assert.equal(screen.inputs.length, 3)
})

test('only the two calls of a screen are passed on, each by its own method', async t => {
  const screen = await fakeScreen(t)
  const { url } = await openSession(t, local(screen.screen))
  const at = (path: string) => `${url}${SCREEN_ROUTE}/${path}?project=p&session=r`
  assert.equal((await fetch(at('command'), { method: 'POST', body: '{}' })).status, 404)
  assert.equal((await fetch(at('stream/..%2fcommand'))).status, 404)
  assert.equal((await fetch(at(''))).status, 404)
  assert.equal((await fetch(at('stream'), { method: 'POST', body: '{}' })).status, 405)
  assert.equal((await fetch(at('input'))).status, 405)
  assert.equal((await fetch(`${url}${SCREEN_ROUTE}/stream?session=r`)).status, 400)
  assert.equal((await fetch(`${url}${SCREEN_ROUTE}/stream?project=p&session=${encodeURIComponent('../r')}`)).status, 400, 'only what can name a session is looked for')
  assert.deepEqual(screen.asked, [], 'the screen was asked nothing')
})

test('a session with no screen, and a screen that is gone', async t => {
  const none = await openSession(t, local(undefined))
  assert.equal((await fetch(`${none.url}${SCREEN_ROUTE}/stream?project=p&session=r`)).status, 404)
  assert.equal((await fetch(`${none.url}${SCREEN_ROUTE}/input?project=p&session=r`, { method: 'POST', body: '{}' })).status, 404)

  const closed = await listen(t, () => {})
  closed.server.close()
  const gone = await openSession(t, local(`${closed.url}/?t=view`))
  assert.equal((await fetch(`${gone.url}${SCREEN_ROUTE}/stream?project=p&session=r`)).status, 502)
  assert.equal((await fetch(`${gone.url}${SCREEN_ROUTE}/input?project=p&session=r`, { method: 'POST', body: '{}' })).status, 502)
})

test('only a screen on this computer\'s own loopback is called, at its own two paths', () => {
  assert.equal(screenCallAddress('http://127.0.0.1:5123/?t=abc', 'stream'), 'http://127.0.0.1:5123/stream?t=abc')
  assert.equal(screenCallAddress('http://127.0.0.1:5123/?t=abc', 'input'), 'http://127.0.0.1:5123/input?t=abc')
  for (const elsewhere of [
    'https://127.0.0.1:5123/?t=abc',
    'http://example.com/?t=abc',
    'http://localhost:5123/?t=abc',
    'http://127.0.0.1/?t=abc',
    'http://127.0.0.1:5123/_rpc/onProjects?t=abc',
    'http://127.0.0.1:5123@example.com/?t=abc',
    'http://user:pass@127.0.0.1:5123/?t=abc#x',
    'file:///etc/passwd',
    'not an address',
  ]) {
    const call = screenCallAddress(elsewhere, 'stream')
    // An address with a name and a password still names the loopback: the call carries neither.
    if (elsewhere.startsWith('http://user:pass@')) assert.equal(call, 'http://127.0.0.1:5123/stream?t=abc')
    else assert.equal(call, undefined, elsewhere)
  }
})

test("where a session's screen answers is asked of this computer's sessions, in its project, or in none; a project that is not listed has none", async t => {
  const screen = await fakeScreen(t)
  const asked: SessionRef[] = []
  const { url } = await openSession(t, async session => (asked.push(session), screen.screen))
  const input = async (project: string, session: string) => (await fetch(`${url}${SCREEN_ROUTE}/input?project=${project}&session=${session}`, { method: 'POST', body: '{}' })).status
  assert.equal(await input('p', 'r1'), 204)
  assert.equal(await input('session', 'r2'), 204)
  assert.equal(await input('no-such-project', 'r3'), 404)
  assert.deepEqual(asked, [{ id: 'r1', project: { id: 'p', dir: '/work/p' } }, { id: 'r2' }])
})

test("where a session's screen answers is asked once in a while, not at every click, and once for all who ask together", async t => {
  const screen = await fakeScreen(t)
  const asked: string[] = []
  let clock = 0
  let there = true
  const { url } = await openSession(t, async ({ id }) => (asked.push(id), there ? screen.screen : undefined), () => clock)
  const click = async (session: string) => (await fetch(`${url}${SCREEN_ROUTE}/input?project=p&session=${session}`, { method: 'POST', body: '{}' })).status
  assert.deepEqual(await Promise.all([click('r'), click('r')]), [204, 204])
  await click('r')
  await click('other')
  assert.deepEqual(asked, ['r', 'other'])
  clock = 2_001
  await click('r')
  assert.deepEqual(asked, ['r', 'other', 'r'])
  // A session with no screen is asked about again at once: its browser may open at any moment.
  there = false
  assert.equal(await click('none'), 404)
  there = true
  assert.equal(await click('none'), 204)
})

test("only the dashboard's own page may ask for a screen, not the address bar: the module gives it as such a route", () => {
  assert.equal(inDashboard().routes!.find(route => route.path === SCREEN_ROUTE)?.pageOnly, true)
})
