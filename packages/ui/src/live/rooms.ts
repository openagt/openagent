import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import type { WebSocket } from 'ws'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import { readSyncMessage, writeSyncStep1, writeUpdate } from 'y-protocols/sync'
import * as Y from 'yjs'
import { LIVE_AWARENESS, LIVE_SYNC, LIVE_YOU, type LivePerson } from './protocol.js'

// The live rooms (`/_live`): every page open on the same thing (a design) is in one room, which
// holds the state they share as a Yjs document and passes each change, and where each one's cursor
// is (Yjs's awareness), on to the others. Who a cursor is, the server says: the person the page
// signed in as, whatever the page claimed. A room is loaded from its file when the first page
// joins, kept there a moment after each change, and let go when the last one leaves.

/** How long after a change the room is kept in its file: changes that come close together are kept once. */
export const KEEP_AFTER_MS = 2_000

/** How often a page is asked whether it is still there; one that has not answered since is let go. */
const PING_MS = 30_000

interface Room {
  doc: Y.Doc
  awareness: Awareness
  /** The pages in the room: who each is, and the awareness clients it said it is. */
  pages: Map<WebSocket, Page>
  file: string
  keep: NodeJS.Timeout | undefined
  /** Kept in its file as it is: no change since the last write. */
  kept: boolean
}

interface Page {
  you: LivePerson | undefined
  clients: Set<number>
}

export interface LiveRooms {
  /**
   * Take page `socket` into the room `key`, kept in `file`, as `you` (none: a page on a computer of
   * one person, which shows no cursor). The room is read from its file first when no page is in it.
   */
  join(key: string, file: string, socket: WebSocket, you: LivePerson | undefined): Promise<void>
  /** Let every page go and keep every room in its file. */
  close(): Promise<void>
}

export function liveRooms(): LiveRooms {
  const rooms = new Map<string, Promise<Room>>()

  const keepNow = async (room: Room): Promise<void> => {
    clearTimeout(room.keep)
    room.keep = undefined
    if (room.kept) return
    room.kept = true
    await keepFile(room.file, Y.encodeStateAsUpdate(room.doc)).catch(() => {
      room.kept = false
    })
  }

  const open = async (file: string): Promise<Room> => {
    const doc = new Y.Doc()
    const saved = await readFile(file).catch(() => undefined)
    if (saved) Y.applyUpdate(doc, new Uint8Array(saved))
    const awareness = new Awareness(doc)
    // The server is in no room itself: it has no cursor.
    awareness.setLocalState(null)
    const room: Room = { doc, awareness, pages: new Map(), file, keep: undefined, kept: true }
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, LIVE_SYNC)
      writeUpdate(encoder, update)
      sendAll(room, encoding.toUint8Array(encoder), origin)
      room.kept = false
      clearTimeout(room.keep)
      room.keep = setTimeout(() => void keepNow(room), KEEP_AFTER_MS)
    })
    awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      const changed = [...added, ...updated, ...removed]
      const said = origin instanceof Object ? room.pages.get(origin as WebSocket)?.clients : undefined
      if (said) {
        for (const id of added) said.add(id)
        for (const id of removed) said.delete(id)
      }
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, LIVE_AWARENESS)
      encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, changed))
      sendAll(room, encoding.toUint8Array(encoder))
    })
    return room
  }

  const leave = async (key: string, room: Room, socket: WebSocket): Promise<void> => {
    const said = room.pages.get(socket)
    if (!said) return
    room.pages.delete(socket)
    removeAwarenessStates(room.awareness, [...said.clients], null)
    if (room.pages.size > 0) return
    rooms.delete(key)
    await keepNow(room)
    room.awareness.destroy()
    room.doc.destroy()
  }

  return {
    async join(key, file, socket, you) {
      // Heard from the start: what the page says while its room is read from its file waits for it.
      const early: Uint8Array[] = []
      let room: Room | undefined
      const hear = (message: Uint8Array): void => {
        try {
          heard(room!, socket, message)
        } catch {
          // A page that says what no page says is let go.
          socket.close(1003)
        }
      }
      socket.on('message', (data: Buffer, isBinary: boolean) => {
        if (!isBinary) return
        if (room) hear(new Uint8Array(data))
        else early.push(new Uint8Array(data))
      })
      let opening = rooms.get(key)
      if (!opening) rooms.set(key, (opening = open(file)))
      room = await opening
      if (socket.readyState !== socket.OPEN) {
        if (room.pages.size === 0 && rooms.get(key) === opening) {
          rooms.delete(key)
          room.awareness.destroy()
          room.doc.destroy()
        }
        return
      }
      const joined = room
      joined.pages.set(socket, { you, clients: new Set() })
      let alive = true
      const ping = setInterval(() => {
        if (!alive) return socket.terminate()
        alive = false
        socket.ping()
      }, PING_MS)
      socket.on('pong', () => (alive = true))
      socket.on('close', () => {
        clearInterval(ping)
        void leave(key, joined, socket)
      })
      // Who the page is, then the room as it is, and who else is in it.
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, LIVE_YOU)
      encoding.writeVarString(encoder, JSON.stringify(you ?? null))
      send(socket, encoding.toUint8Array(encoder))
      const sync = encoding.createEncoder()
      encoding.writeVarUint(sync, LIVE_SYNC)
      writeSyncStep1(sync, joined.doc)
      send(socket, encoding.toUint8Array(sync))
      const others = [...joined.awareness.getStates().keys()]
      if (others.length > 0) {
        const present = encoding.createEncoder()
        encoding.writeVarUint(present, LIVE_AWARENESS)
        encoding.writeVarUint8Array(present, encodeAwarenessUpdate(joined.awareness, others))
        send(socket, encoding.toUint8Array(present))
      }
      for (const message of early.splice(0)) hear(message)
    },
    async close() {
      const open = await Promise.all(rooms.values())
      for (const room of open) for (const socket of room.pages.keys()) socket.terminate()
      await Promise.all(open.map(keepNow))
      rooms.clear()
    },
  }
}

/** What a page said: a change of the document, or of where it is. */
function heard(room: Room, socket: WebSocket, message: Uint8Array): void {
  const decoder = decoding.createDecoder(message)
  const kind = decoding.readVarUint(decoder)
  if (kind === LIVE_SYNC) {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, LIVE_SYNC)
    readSyncMessage(decoder, encoder, room.doc, socket)
    // An answer to the page's "what do you have": what it lacks.
    if (encoding.length(encoder) > 1) send(socket, encoding.toUint8Array(encoder))
  } else if (kind === LIVE_AWARENESS) {
    applyAwarenessUpdate(room.awareness, stamped(room, socket, decoding.readVarUint8Array(decoder)), socket)
  } else throw new Error(`no such message: ${kind}`)
}

/**
 * A page's awareness update as the room takes it: each state's `person` the one the page signed in
 * as (none on a computer of one person), whoever it said; a client another page is, refused.
 */
function stamped(room: Room, socket: WebSocket, update: Uint8Array): Uint8Array {
  const page = room.pages.get(socket)!
  const decoder = decoding.createDecoder(update)
  const encoder = encoding.createEncoder()
  const count = decoding.readVarUint(decoder)
  encoding.writeVarUint(encoder, count)
  for (let at = 0; at < count; at++) {
    const client = decoding.readVarUint(decoder)
    const clock = decoding.readVarUint(decoder)
    const state: unknown = JSON.parse(decoding.readVarString(decoder))
    for (const [other, its] of room.pages) if (other !== socket && its.clients.has(client)) throw new Error(`client ${client} is another page's`)
    encoding.writeVarUint(encoder, client)
    encoding.writeVarUint(encoder, clock)
    encoding.writeVarString(encoder, JSON.stringify(personOf(state, page.you)))
  }
  return encoding.toUint8Array(encoder)
}

/** A state with its `person` the page's own, or none; a state that is no object (a page leaving) as it is. */
function personOf(state: unknown, you: LivePerson | undefined): unknown {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return state
  const { person: _claimed, ...rest } = state as Record<string, unknown>
  return you ? { ...rest, person: you } : rest
}

/** Send every page of the room `message`, but the one it came from. */
function sendAll(room: Room, message: Uint8Array, from?: unknown): void {
  for (const socket of room.pages.keys()) if (socket !== from) send(socket, message)
}

function send(socket: WebSocket, message: Uint8Array): void {
  if (socket.readyState === socket.OPEN) socket.send(message)
}

/** Write a room's state to its file whole: a reader never meets it half written. */
async function keepFile(file: string, state: Uint8Array): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const partial = `${file}.${process.pid}.partial`
  await writeFile(partial, state)
  await rename(partial, file)
}
