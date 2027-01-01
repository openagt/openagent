import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import { readSyncMessage, writeSyncStep1, writeUpdate } from 'y-protocols/sync'
import * as Y from 'yjs'
import { LIVE_AWARENESS, LIVE_SYNC, LIVE_YOU, livePath, type LivePerson } from '../../src/live/protocol.js'

// A page's side of a live room (`/_live`, src/live/rooms.ts): the room's document, kept in step
// with the server's both ways, and who else is in the room and where (Yjs's awareness). A line that
// drops is made again, a little later each time, and the room caught up on what it missed.

export type { LivePerson }

/** A live room the page is in: what a module's `host.live` answers. */
export interface LiveConnection {
  /** The room's document, shared with every page in the room. */
  readonly doc: Y.Doc
  /** Who is in the room and where: this page's own state is set with `setLocalStateField`. */
  readonly awareness: Awareness
  /** Who this page is, as the server knows them: undefined until it says, null on a computer of one person (no Team mode). */
  you(): LivePerson | null | undefined
  /** Whether the page is in the room now: false while the line is down. */
  connected(): boolean
  /** Hear when who this page is, or whether it is connected, changes. Answers how to stop hearing. */
  onStatus(listener: () => void): () => void
  /** Leave the room. */
  close(): void
}

/** The longest wait before the line is made again. */
const RETRY_MOST_MS = 10_000

/** Join room `room` of package `pkg`'s live function `name`, in one project. */
export function joinLive(pkg: string, name: string, projectId: string, room: string): LiveConnection {
  const doc = new Y.Doc()
  const awareness = new Awareness(doc)
  // Nothing of this page's is said until the page says it (a cursor), and only once the server says who it is.
  awareness.setLocalState(null)
  const listeners = new Set<() => void>()
  const told = (): void => listeners.forEach(listener => listener())
  let you: LivePerson | null | undefined
  let socket: WebSocket | undefined
  let open = false
  let closed = false
  let tries = 0
  let retry: ReturnType<typeof setTimeout> | undefined

  const send = (message: Uint8Array): void => {
    if (open && socket?.readyState === WebSocket.OPEN) socket.send(message as Uint8Array<ArrayBuffer>)
  }
  const onUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === socket) return
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, LIVE_SYNC)
    writeUpdate(encoder, update)
    send(encoding.toUint8Array(encoder))
  }
  const onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown): void => {
    if (origin === socket) return
    const changed = [...added, ...updated, ...removed]
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, LIVE_AWARENESS)
    encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, changed))
    send(encoding.toUint8Array(encoder))
  }
  doc.on('update', onUpdate)
  awareness.on('update', onAwareness)
  // A page closed or reloaded leaves at once, not when the server gives up on it.
  const leaving = (): void => removeAwarenessStates(awareness, [doc.clientID], 'leaving')
  window.addEventListener('pagehide', leaving)

  const heard = (line: WebSocket, data: Uint8Array): void => {
    const decoder = decoding.createDecoder(data)
    const kind = decoding.readVarUint(decoder)
    if (kind === LIVE_YOU) {
      you = JSON.parse(decoding.readVarString(decoder)) as LivePerson | null
      told()
    } else if (kind === LIVE_SYNC) {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, LIVE_SYNC)
      readSyncMessage(decoder, encoder, doc, line)
      if (encoding.length(encoder) > 1) send(encoding.toUint8Array(encoder))
    } else if (kind === LIVE_AWARENESS) {
      applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), line)
    }
  }

  const connect = (): void => {
    const address = new URL(livePath(projectId, pkg, name, room), window.location.href)
    address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:'
    const line = new WebSocket(address)
    line.binaryType = 'arraybuffer'
    socket = line
    line.onopen = () => {
      open = true
      tries = 0
      told()
      // What the server lacks of this page's document, and where this page is.
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, LIVE_SYNC)
      writeSyncStep1(encoder, doc)
      send(encoding.toUint8Array(encoder))
      if (awareness.getLocalState() !== null) onAwareness({ added: [], updated: [doc.clientID], removed: [] }, null)
    }
    line.onmessage = event => {
      if (event.data instanceof ArrayBuffer) heard(line, new Uint8Array(event.data))
    }
    line.onclose = () => {
      if (socket !== line) return
      const was = open
      open = false
      socket = undefined
      // The others are not known to be there while the line is down: their cursors go.
      removeAwarenessStates(awareness, [...awareness.getStates().keys()].filter(id => id !== doc.clientID), line)
      if (was) told()
      if (closed) return
      retry = setTimeout(connect, Math.min(RETRY_MOST_MS, 500 * 2 ** tries++))
    }
  }
  connect()

  return {
    doc,
    awareness,
    you: () => you,
    connected: () => open,
    onStatus(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close() {
      if (closed) return
      closed = true
      clearTimeout(retry)
      leaving()
      window.removeEventListener('pagehide', leaving)
      socket?.close()
      socket = undefined
      awareness.destroy()
      doc.destroy()
    },
  }
}
