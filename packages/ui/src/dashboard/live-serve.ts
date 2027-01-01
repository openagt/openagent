import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import type { App } from '../app.js'
import { followChanges } from '../dashboard-rpc/changes.js'
import type { LiveRoom } from '../rpc.js'
import { liveRooms } from '../live/rooms.js'
import { liveRoomAt, type LivePerson } from '../live/protocol.js'
import { asCaller } from '../team/caller.js'
import type { TeamGate } from '../team/team-gate.js'
import { isExpectedHost, isSameOriginRequest } from './rpc-serve.js'

// The WebSockets' door: a page asks to turn its request into one, and is let in
// as every call to the dashboard is: from its own pages only, by its own name, and in Team mode
// signed in. Either to be told of changes (`/_rpc/changes`), or for a live room (`/_live`): the
// module whose room it is says whether the room is there and where it is kept.

/** The most one message may be: room for a large change, never a flood. */
const MESSAGE_MOST = 8 * 1024 * 1024

/** Where a page is told of changes. */
const CHANGES_PATH = '/_rpc/changes'

/** How often a page told of changes is pinged, so whatever passes its line on never takes it for idle. */
const STILL_THERE_MS = 25_000

/** Where a module's room is kept, as its live function answers (module-calls.ts): none for no such room. */
export type RoomOf = (projectId: string, pkg: string, name: string, room: string) => Promise<LiveRoom | undefined>

export interface LiveMount {
  /** Answer a request to turn into a WebSocket (the server's `upgrade`): one for the changes, one for a room, or turned away. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void
  /** Let every page go, and keep every room in its file. */
  close(): Promise<void>
}

/** Tell the page each time what it shows changes (changes.ts), until it goes away: it reads it again at once. */
function tellChanges(app: Pick<App, 'follow'>, page: WebSocket): void {
  const stop = followChanges(app, change => page.send(JSON.stringify(change)))
  const ping = setInterval(() => page.ping(), STILL_THERE_MS)
  page.on('error', () => page.terminate())
  page.on('close', () => {
    clearInterval(ping)
    stop()
  })
}

export function makeLiveMount(team: TeamGate | undefined, app: Pick<App, 'follow'>, roomOf: RoomOf): LiveMount {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MESSAGE_MOST })
  const rooms = liveRooms()
  const refuse = (socket: Duplex, status: string): void => {
    if (socket.writable) socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    socket.destroy()
  }
  const admit = async (req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const asked = liveRoomAt(url)
    if (!asked && url.pathname !== CHANGES_PATH) return refuse(socket, '404 Not Found')
    // A page of another site must not join (its browser sends its Origin), nor one that reached
    // this computer by a name of its own (DNS rebinding): as for every call (rpc-serve.ts).
    if (!isSameOriginRequest(req) || !isExpectedHost(req)) return refuse(socket, '403 Forbidden')
    const admission = team ? await team.admits(req) : { admitted: true as const, caller: undefined }
    if (!admission.admitted) return refuse(socket, '401 Unauthorized')
    if (!asked) return sockets.handleUpgrade(req, socket, head, page => tellChanges(app, page))
    const caller = admission.caller
    const room = await asCaller(caller, () => roomOf(asked.projectId, asked.pkg, asked.name, asked.room))
    if (!room) return refuse(socket, '404 Not Found')
    const you: LivePerson | undefined = caller && !caller.guest ? { login: caller.login, ...(caller.name ? { name: caller.name } : {}), ...(caller.avatar ? { avatar: caller.avatar } : {}) } : undefined
    sockets.handleUpgrade(req, socket, head, ws => {
      void rooms.join(JSON.stringify([asked.projectId, asked.pkg, asked.name, asked.room]), room.file, ws, you).catch(() => ws.terminate())
    })
  }
  return {
    upgrade(req, socket, head) {
      socket.on('error', () => socket.destroy())
      void admit(req, socket, head).catch(() => refuse(socket, '500 Internal Server Error'))
    },
    async close() {
      await rooms.close()
      for (const page of sockets.clients) page.terminate()
      sockets.close()
    },
  }
}
