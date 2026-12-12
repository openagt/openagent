// What a page and the live rooms (`/_live`, rooms.ts) say to each other, each message one binary
// frame, its kind first: Yjs's own sync and awareness messages (y-protocols), as y-websocket says
// them, and who the page is, which the server says first.

/** A change of the room's document, or a step of catching up on it (y-protocols/sync). */
export const LIVE_SYNC = 0
/** Where each one in the room is, and who (y-protocols/awareness). */
export const LIVE_AWARENESS = 1
/** Who the page is, as the server knows them: JSON, a {@link LivePerson} or null. */
export const LIVE_YOU = 2

/** Where the live rooms are: `/_live/<project id>/<package>/<function>?room=<name>`, each segment encoded. */
export const LIVE_PREFIX = '/_live'

/** Someone in a room, as the server knows them: in Team mode only, from their GitHub sign-in. */
export interface LivePerson {
  login: string
  name?: string
  /** Their picture: an https address. */
  avatar?: string
}

/** The path of a module's room: its live function `name` of package `pkg`, room `room`, in one project. */
export function livePath(projectId: string, pkg: string, name: string, room: string): string {
  return `${LIVE_PREFIX}/${[projectId, pkg, name].map(encodeURIComponent).join('/')}?room=${encodeURIComponent(room)}`
}

/** The project, package, function and room a path names; undefined for any other. */
export function liveRoomAt(url: URL): { projectId: string; pkg: string; name: string; room: string } | undefined {
  if (!url.pathname.startsWith(`${LIVE_PREFIX}/`)) return undefined
  const parts = url.pathname.slice(LIVE_PREFIX.length + 1).split('/')
  const room = url.searchParams.get('room')
  if (parts.length !== 3 || room === null || room === '') return undefined
  try {
    const [projectId, pkg, name] = parts.map(decodeURIComponent) as [string, string, string]
    return projectId && pkg && name ? { projectId, pkg, name, room } : undefined
  } catch {
    return undefined
  }
}
