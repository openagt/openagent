import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createServer, type IncomingMessage } from 'node:http'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { WebSocket } from 'ws'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { readSyncMessage, writeSyncStep1, writeUpdate } from 'y-protocols/sync'
import * as Y from 'yjs'
import type { AppChange } from '../plugin.js'
import type { TeamGate } from '../team/team-gate.js'
import { LIVE_AWARENESS, LIVE_SYNC, LIVE_YOU, livePath, type LivePerson } from '../live/protocol.js'
import { makeLiveMount, type RoomOf } from './live-serve.js'

// The live rooms' door and the rooms behind it (live-serve.ts, live/rooms.ts), over a real
// WebSocket: what one page changes and where it points reach the other page in the room, the room
// is kept in its file and read from it again, and a page the dashboard would not answer is turned away.

/** A server with just the live door, its rooms kept in `dir`: a module's room is any name but "gone". `following` are the pages told of changes. */
async function serving(dir: string, team?: TeamGate, following = new Set<(change: AppChange) => void>()): Promise<{ port: number; close: () => Promise<void> }> {
  const follow = (listener: (change: AppChange) => void) => (following.add(listener), () => void following.delete(listener))
  const roomOf: RoomOf = async (projectId, pkg, name, room) => (room === 'gone' ? undefined : { file: join(dir, projectId, pkg, name, `${room}.yjs`) })
  const mount = makeLiveMount(team, { follow }, roomOf)
  const server = createServer((_req, res) => res.writeHead(404).end())
  server.on('upgrade', mount.upgrade)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    port: typeof address === 'object' && address ? address.port : 0,
    close: async () => {
      await mount.close()
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

/** A page in a room, speaking as the dashboard's page does (dashboard/lib/live.ts). */
interface Page {
  doc: Y.Doc
  awareness: Awareness
  you: Promise<LivePerson | null>
  synced: Promise<void>
  /** Closed by the server, or by the page: with which code. */
  closed: Promise<number>
  socket: WebSocket
  close: () => void
}

function page(port: number, room: string, headers: Record<string, string> = {}): Promise<Page> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${livePath('p1', '@openagt/designs', 'room', room)}`, { headers })
  const doc = new Y.Doc()
  const awareness = new Awareness(doc)
  awareness.setLocalState(null)
  let said!: (you: LivePerson | null) => void
  const you = new Promise<LivePerson | null>(resolve => (said = resolve))
  let caughtUp!: () => void
  const synced = new Promise<void>(resolve => (caughtUp = resolve))
  const send = (message: Uint8Array) => socket.readyState === socket.OPEN && socket.send(message)
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === socket) return
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, LIVE_SYNC)
    writeUpdate(encoder, update)
    send(encoding.toUint8Array(encoder))
  })
  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === socket) return
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, LIVE_AWARENESS)
    encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]))
    send(encoding.toUint8Array(encoder))
  })
  socket.on('message', (data: Buffer) => {
    const decoder = decoding.createDecoder(new Uint8Array(data))
    const kind = decoding.readVarUint(decoder)
    if (kind === LIVE_YOU) said(JSON.parse(decoding.readVarString(decoder)) as LivePerson | null)
    else if (kind === LIVE_SYNC) {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, LIVE_SYNC)
      const step = readSyncMessage(decoder, encoder, doc, socket)
      if (encoding.length(encoder) > 1) send(encoding.toUint8Array(encoder))
      // The server's answer to this page's "what do you have" (step 2): caught up.
      if (step === 1) caughtUp()
    } else if (kind === LIVE_AWARENESS) applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), socket)
  })
  return new Promise((resolve, reject) => {
    socket.once('open', () => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, LIVE_SYNC)
      writeSyncStep1(encoder, doc)
      send(encoding.toUint8Array(encoder))
      const closed = new Promise<number>(gone => socket.once('close', code => gone(code)))
      resolve({ doc, awareness, you, synced, closed, socket, close: () => (socket.close(), awareness.destroy()) })
    })
    const fail = (err: Error): void => {
      awareness.destroy()
      reject(err)
    }
    socket.once('unexpected-response', (_req, res: IncomingMessage) => fail(new Error(String(res.statusCode))))
    socket.once('error', fail)
  })
}

/** Whether joining is refused, and with which status: a page let in by mistake is closed, so the test ends. */
async function refused(joining: Promise<Page>): Promise<string> {
  try {
    ;(await joining).close()
    return 'let in'
  } catch (err) {
    return (err as Error).message
  }
}

/** Wait until `check` holds, asking again each few milliseconds. */
async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 3_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`never: ${what}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('what one page changes and where it points reach the other page in the room, and not a page in another room', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'live-'))
  const { port, close } = await serving(dir)
  try {
    const a = await page(port, 'cart')
    const b = await page(port, 'cart')
    const elsewhere = await page(port, 'checkout')
    await Promise.all([a.synced, b.synced, elsewhere.synced])
    a.doc.getMap('notes').set('n1', 'Smaller')
    await until(() => b.doc.getMap('notes').get('n1') === 'Smaller', 'the change reached the other page')
    a.awareness.setLocalState({ pointer: { at: [10, 20] } })
    await until(() => (b.awareness.getStates().get(a.doc.clientID) as { pointer?: unknown } | undefined)?.pointer !== undefined, 'the pointer reached the other page')
    assert.deepEqual(b.awareness.getStates().get(a.doc.clientID), { pointer: { at: [10, 20] } })
    // A page that leaves is gone from the others' at once.
    a.close()
    await until(() => !b.awareness.getStates().has(a.doc.clientID), 'the page that left is gone')
    assert.equal(elsewhere.doc.getMap('notes').size, 0)
    assert.equal(elsewhere.awareness.getStates().size, 0)
    b.close()
    elsewhere.close()
  } finally {
    await close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('a room is kept in its file once its last page leaves, and a page that joins later is given it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'live-'))
  const file = join(dir, 'p1', '@openagt/designs', 'room', 'cart.yjs')
  const first = await serving(dir)
  try {
    const a = await page(first.port, 'cart')
    await a.synced
    a.doc.getMap('notes').set('n1', 'Smaller')
    a.close()
    // Kept when the last page left, not only after the wait for changes to settle.
    const deadline = Date.now() + 3_000
    while (!(await stat(file).catch(() => undefined)) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
    assert.ok(await stat(file), 'the room is kept in its file')
  } finally {
    await first.close()
  }
  // Another start of OpenAgent: the room is read from its file.
  const again = await serving(dir)
  try {
    const b = await page(again.port, 'cart')
    await b.synced
    await until(() => b.doc.getMap('notes').get('n1') === 'Smaller', 'the kept room reached the page')
    b.close()
  } finally {
    await again.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('a page is told who it is: nobody on a computer of one person, its GitHub sign-in in Team mode', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'live-'))
  const alone = await serving(dir)
  const signedIn: TeamGate = {
    admits: async () => ({ admitted: true, caller: { login: 'rom', name: 'Rom', avatar: 'https://avatars.example/rom', owner: false, owners: ['sul'] } }),
    handle: async () => {},
  }
  const team = await serving(dir, signedIn)
  try {
    const one = await page(alone.port, 'cart')
    assert.equal(await one.you, null)
    one.close()
    const rom = await page(team.port, 'cart')
    assert.deepEqual(await rom.you, { login: 'rom', name: 'Rom', avatar: 'https://avatars.example/rom' })
    rom.close()
  } finally {
    await alone.close()
    await team.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('a page is turned away from a room that is not there, from another site, and in Team mode signed out', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'live-'))
  const signedOut: TeamGate = { admits: async () => ({ admitted: false }), handle: async () => {} }
  const open = await serving(dir)
  const team = await serving(dir, signedOut)
  try {
    assert.equal(await refused(page(open.port, 'gone')), '404')
    assert.equal(await refused(page(open.port, 'cart', { origin: 'https://evil.example' })), '403')
    assert.equal(await refused(page(open.port, 'cart', { host: 'evil.example' })), '403')
    assert.equal(await refused(page(team.port, 'cart')), '401')
  } finally {
    await open.close()
    await team.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test("a cursor's name is who its page signed in as, whatever the page says; a page that speaks for another page's cursor is let go", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'live-'))
  const people: Record<string, { login: string; name: string }> = { rom: { login: 'rom', name: 'Rom' }, sam: { login: 'sam', name: 'Sam' } }
  const gate: TeamGate = {
    admits: async req => ({ admitted: true, caller: { ...people[String(req.headers['x-who'])]!, owner: false, owners: ['sul'] } }),
    handle: async () => {},
  }
  const team = await serving(dir, gate)
  const alone = await serving(dir)
  // Every page closed at the end, also when a check fails: an open page keeps the test running.
  const opened: Page[] = []
  const enter = async (port: number, headers: Record<string, string> = {}) => {
    const joined = await page(port, 'cart', headers)
    opened.push(joined)
    return joined
  }
  try {
    const rom = await enter(team.port, { 'x-who': 'rom' })
    const sam = await enter(team.port, { 'x-who': 'sam' })
    await Promise.all([rom.synced, sam.synced])
    rom.awareness.setLocalState({ person: { login: 'rom' }, pointer: { at: [1, 1] } })
    // Sam's page says it is Rom.
    sam.awareness.setLocalState({ person: { login: 'rom', name: 'Rom' }, pointer: { at: [5, 5] } })
    const said = (id: number) => rom.awareness.getStates().get(id) as { person?: { login: string; name?: string }; pointer?: unknown } | undefined
    await until(() => said(sam.doc.clientID) !== undefined, "Sam's cursor reaches Rom")
    assert.deepEqual(said(sam.doc.clientID), { person: { login: 'sam', name: 'Sam' }, pointer: { at: [5, 5] } })

    // A page speaking for Rom's cursor is let go, and Rom's cursor stays his.
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, LIVE_AWARENESS)
    const update = encoding.createEncoder()
    encoding.writeVarUint(update, 1)
    encoding.writeVarUint(update, rom.doc.clientID)
    encoding.writeVarUint(update, 999)
    encoding.writeVarString(update, JSON.stringify({ pointer: { at: [0, 0] } }))
    encoding.writeVarUint8Array(encoder, encoding.toUint8Array(update))
    sam.socket.send(encoding.toUint8Array(encoder))
    assert.equal(await sam.closed, 1003)
    const fromSam = await enter(team.port, { 'x-who': 'sam' })
    await fromSam.synced
    await until(() => fromSam.awareness.getStates().has(rom.doc.clientID), "Rom's cursor reaches a page that joins")
    assert.deepEqual(fromSam.awareness.getStates().get(rom.doc.clientID), { person: { login: 'rom', name: 'Rom' }, pointer: { at: [1, 1] } })

    // On a computer of one person a page names nobody.
    const one = await enter(alone.port)
    const two = await enter(alone.port)
    await Promise.all([one.synced, two.synced])
    one.awareness.setLocalState({ person: { login: 'rom' }, pointer: null })
    await until(() => two.awareness.getStates().has(one.doc.clientID), 'the state reaches the other page')
    assert.deepEqual(two.awareness.getStates().get(one.doc.clientID), { pointer: null })
  } finally {
    for (const each of opened) each.close()
    await team.close()
    await alone.close()
    await rm(dir, { recursive: true, force: true })
  }
})


/** A page told of changes (dashboard/lib/sessions-changed.ts), once it is let in; refused, the status it was answered. */
function told(port: number, headers: Record<string, string> = {}): Promise<WebSocket | number> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/_rpc/changes`, { headers })
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve(socket))
    socket.once('unexpected-response', (_req, res: IncomingMessage) => resolve(res.statusCode!))
    socket.once('error', reject)
  })
}

test('a page is told of each change over its WebSocket until it goes, or OpenAgent stops; one from another site, and in Team mode one signed out, is turned away', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'live-'))
  const following = new Set<(change: AppChange) => void>()
  const open = await serving(dir, undefined, following)
  const team = await serving(dir, { admits: async () => ({ admitted: false }), handle: async () => {} })
  try {
    assert.equal(await told(open.port, { origin: 'https://evil.example' }), 403)
    assert.equal(await told(open.port, { host: 'evil.example' }), 403)
    assert.equal(await told(team.port), 401)
    assert.equal(following.size, 0)
    const [stays, goes] = (await Promise.all([told(open.port, { origin: `http://127.0.0.1:${open.port}` }), told(open.port)])) as [WebSocket, WebSocket]
    const said = (page: WebSocket) => new Promise(resolve => page.once('message', data => resolve(JSON.parse(String(data)))))
    const heard = Promise.all([said(stays), said(goes)])
    for (const tell of following) tell({ kind: 'sessions', projectId: 'p1' })
    assert.deepEqual(await heard, [{ kind: 'sessions', projectId: 'p1' }, { kind: 'sessions', projectId: 'p1' }])
    goes.close()
    await until(() => following.size === 1, 'the page that went is told no more')
    const closed = new Promise(resolve => stays.once('close', resolve))
    await open.close()
    await closed
    await until(() => following.size === 0, 'nobody is told once OpenAgent stops')
  } finally {
    await open.close()
    await team.close()
    await rm(dir, { recursive: true, force: true })
  }
})
