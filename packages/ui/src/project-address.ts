// A project's address in the dashboard's URL (#784): what the page shows, and what `openagent`
// prints for a project it opens, so the two say one thing.
//
// A project's address is its folder's name: the id with its `-<hash>` off. The id itself is the
// address only where the name cannot be one: a project before it in the registry has the same
// folder name, or the name is a page's word. Only the address is a name: the id stays what
// preferences, records and other computers know the project by, and it still opens the project.
//
// Pure and browser-safe: the dashboard imports it, and so does the server.

/**
 * The words the dashboard keeps for itself, after a project's address and in its place: `new`,
 * a project's "New agent session" page (`/vike/new`; `/vike` is its Overview), and `settings`,
 * Settings' own address (`/settings/<entry>`, #2638). No module's page takes either.
 */
export const NEW_SEGMENT = 'new'
export const SETTINGS_SEGMENT = 'settings'

/**
 * The id the sessions with no project go by where a project's id would be, and their address:
 * `/session` is the "New agent session" page with no project, `/session/<sessionId>` one of those
 * sessions. A project's id always ends in `-<hash>`, so no project has it, and no project's
 * address or module's page takes the word.
 */
export const SESSIONS_ID = 'session'

/**
 * Whether a segment can name a page a module adds (#1774): a lowercase letter, then lowercase
 * letters and digits, and not a word the dashboard keeps. Whichever module claims the segment gets
 * it, and the shell says "no such page" when none does, or when the picked project has no package
 * that adds it.
 */
export function isPageSegment(segment: string): boolean {
  return /^[a-z][a-z0-9]*$/.test(segment) && segment !== NEW_SEGMENT && segment !== SETTINGS_SEGMENT && segment !== SESSIONS_ID
}

/**
 * Whether a segment after a project's is a session's, by its look: a session's id is the time it
 * started, written so that it is safe in an address (`2026-10-25T00-36-42-115Z`).
 */
export function isSessionSegment(segment: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(segment)
}

/** Each registered project's address, and the project an address or an id names; the sessions with no project's too ({@link SESSIONS_ID}). */
export interface ProjectAddresses {
  /** The project's address: its name, or its id where the name cannot be one. An unknown id is its own address. */
  addressOf(projectId: string): string
  /** The project a first segment names, by its address or by its id; undefined for none. */
  projectOf(segment: string): string | undefined
}

/**
 * The addresses of the registered projects, in the registry's order, beside the pages' words.
 * A project's name is its id without the `-<hash>`: its folder's name, as the id writes it. The
 * name is its address unless a page has that word, since pages win, or a project before it in the
 * registry already has that name: the first one added keeps it, so adding a second clone changes
 * no address in use.
 */
export function projectAddresses(projectIds: readonly string[], pageWords: readonly string[]): ProjectAddresses {
  const taken = new Set<string>([NEW_SEGMENT, SETTINGS_SEGMENT, SESSIONS_ID, ...pageWords, ...projectIds])
  const byId = new Map<string, string>([[SESSIONS_ID, SESSIONS_ID]])
  const byAddress = new Map<string, string>([[SESSIONS_ID, SESSIONS_ID]])
  for (const id of projectIds) {
    const name = nameOf(id)
    const address = name && !taken.has(name) ? name : id
    taken.add(address)
    byId.set(id, address)
    byAddress.set(address, id)
  }
  return {
    addressOf: id => byId.get(id) ?? id,
    projectOf: segment => byAddress.get(segment) ?? (byId.has(segment) ? segment : undefined),
  }
}

/** No project registered: every first segment is a page's, or a project's nobody registered. */
export const NO_PROJECTS: ProjectAddresses = projectAddresses([], [])

/** A project id's name: the id without its last `-<hash>`; empty for an id with no dash. */
function nameOf(projectId: string): string {
  const dash = projectId.lastIndexOf('-')
  return dash > 0 ? projectId.slice(0, dash) : ''
}
