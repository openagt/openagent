// The dashboard's address (#784), project first: `/` is the Overview of every project, `/logs` a
// module's page over every project, and a project's own pages start with its address:
// `/gemstack` its Overview (#2636), `/gemstack/new` its "New agent session" page, `/gemstack/logs` a module's
// page with that project picked, `/gemstack/<sessionId>` one agent. The project in the address is the
// one every page shows (#1513), the pick of the sidebar's select; a project's session page shows every
// project instead with `?all`, and its "New agent session" page always its own (#2865): beside "What
// should we build in <project>?", the sidebar's lists are that project's. The URL is the selection —
// what used to be three pieces of React state guessing at each other, which is where the
// #761/#766/#768/#774 bugs came from.
//
// A session with no project has the address `/session/<sessionId>`, and `/session` is the "New agent
// session" page with no project: `session` stands where a project's address would (`SESSIONS_ID`).
//
// Settings is `/settings/<entry>`, and a page inside an entry `/settings/<entry>/<item>` (#2638): it
// names no project and no page under it, whichever it was opened from (#2639). An item that is a
// project, a project's tab (`/settings/plugins/gemstack`), is written as its address too (#2846).
//
// A project's address is its folder's name, or its id where the name cannot be one: the rule is
// `src/project-address.ts`, shared with the server, which prints it for the project `openagent` opens.
//
// `sessionId` is the session id (the id of its record), not its coding agent's own session id:
// only the session id is ours, stable, and already the name of its worktree directory. It is its
// start time, so it starts with a digit, and a page's word with a letter: that is what tells
// `/gemstack/<sessionId>` from `/gemstack/logs`.
//
// The ids are URL-safe by construction (the registry derives a project id from its path, an agent
// id from its start time), so the segments are still encoded/decoded — a URL typed by hand is input.

import { NEW_SEGMENT, SESSIONS_ID, SETTINGS_SEGMENT, isPageSegment, type ProjectAddresses } from '../../src/project-address.js'

/** What the dashboard is looking at, as carried by the URL. */
export interface Route {
  /**
   * The Settings page: the entry it shows, or `''` for its first one. Absent on any other page; with
   * it, the route names nothing else. Carried as `/settings/<entry>`.
   */
  settings?: string
  /**
   * What the Settings entry shown is opened at, by what the entry knows it as (the project whose
   * Skills a link from the message box opens): what a link from elsewhere on the page opens.
   * Carried as `/settings/<entry>/<it>`.
   */
  settingsItem?: string
  /** The project whose agent or "New agent session" page shows, by id; null for an Overview and a module's page. */
  projectId: string | null
  /** The selected agent, or null for the project's "New agent session" page. */
  sessionId: string | null
  /** A module's page (#1774), by its segment; no project's own page shows there. */
  page?: string
  /** The segments after a module page's own, decoded: `/logs/a` carries `['a']`. */
  pagePath?: string[]
  /**
   * The one project every page shows (#1513), by id; absent when every project shows. It is the
   * project the address starts with. On a project's "New agent session" page it is that project
   * (#2865); on its session page that project, or absent when `?all` is there: never another one. On
   * a session's page, which has no project, it is the one picked when the session was opened from
   * that project's list (`?in=`): a session with no project is listed under each project it has a
   * copy of.
   */
  scope?: string
}

/** The query parameter, with no value, that says every project shows on a project's session page. */
const ALL_PARAM = 'all'

/** The query parameter of a session's page that names the project picked over it. */
const IN_PARAM = 'in'

/**
 * Read the route out of a URL's path and query, naming projects by `projects`. A first segment
 * that names no project is a module's page when it can be one, and else a project nobody
 * registered, whose page says so. Extra segments are ignored.
 */
export function parseRoute(url: string, projects: ProjectAddresses): Route {
  const [pathname = '', search = ''] = url.split('?')
  const params = new URLSearchParams(search)
  const [first, ...rest] = pathname.split('/').filter(Boolean).map(decodeSegment)
  if (first === SETTINGS_SEGMENT) {
    const [entry = '', item] = rest
    // An item that is a project, by its address or its id, is that project's id, as a project's own pages read it.
    return { projectId: null, sessionId: null, settings: entry, ...(entry && item ? { settingsItem: projects.projectOf(item) ?? item } : {}) }
  }
  if (!first) return { projectId: null, sessionId: null }
  const named = projects.projectOf(first)
  if (named === undefined && isPageSegment(first)) return { projectId: null, sessionId: null, page: first, pagePath: rest }
  const projectId = named ?? first
  const [second, ...after] = rest
  if (second !== undefined && isPageSegment(second)) return { projectId: null, sessionId: null, page: second, pagePath: after, scope: projectId }
  // The sessions with no project are no project to show alone: every project shows beside them, or the one picked over them.
  if (projectId === SESSIONS_ID) {
    const over = params.get(IN_PARAM)
    const picked = over ? projects.projectOf(over) : undefined
    return { projectId, sessionId: second ?? null, ...(picked !== undefined ? { scope: picked } : {}) }
  }
  if (second === undefined) return { projectId: null, sessionId: null, scope: projectId }
  // A project's "New agent session" page is about that project alone: an old link's `?all` there picks it all the same.
  if (second === NEW_SEGMENT) return { projectId, sessionId: null, scope: projectId }
  return { projectId, sessionId: second, ...(params.has(ALL_PARAM) ? {} : { scope: projectId }) }
}

/** The URL for a route, its path and its query — the inverse of {@link parseRoute}. */
export function formatRoute(route: Route, projects: ProjectAddresses): string {
  if (route.settings !== undefined) return settingsPath(route.settings, route.settingsItem && projects.addressOf(route.settingsItem))
  const all = !route.page && route.projectId && route.projectId !== SESSIONS_ID && route.sessionId && !route.scope ? [ALL_PARAM] : []
  const over = !route.page && route.projectId === SESSIONS_ID && route.scope ? [`${IN_PARAM}=${encodeURIComponent(projects.addressOf(route.scope))}`] : []
  const query = [...all, ...over].join('&')
  return formatPath(route, projects) + (query ? `?${query}` : '')
}

/** The address of Settings at `entry` (`''`: its first one), and with `item` at that page inside it. */
export function settingsPath(entry: string, item?: string): string {
  return '/' + [SETTINGS_SEGMENT, ...(entry ? [entry, ...(item ? [item] : [])] : [])].map(encodeURIComponent).join('/')
}

/**
 * `url` with the query parameters of `search` that are not the route's own added to it: what a
 * module's page mirrored there (a list's filters) stays when only the picked project changes.
 */
export function keepPageQuery(url: string, search: string): string {
  const [path = '', own = ''] = url.split('?')
  const params = new URLSearchParams(search)
  for (const name of [ALL_PARAM, IN_PARAM, ...new URLSearchParams(own).keys()]) params.delete(name)
  const query = [params.toString(), own].filter(Boolean).join('&')
  return query ? `${path}?${query}` : path
}

function formatPath({ projectId, sessionId, page, pagePath, scope }: Route, projects: ProjectAddresses): string {
  // A project's own page starts with its project, any other page with the picked one, if any.
  const project = !page && projectId ? projectId : scope
  const head = project ? [projects.addressOf(project)] : []
  // A project's "New agent session" page is `/<project>/new`; the sessions with no project's is `/session`.
  const tail = page ? [page, ...(pagePath ?? [])] : !projectId ? [] : sessionId ? [sessionId] : projectId === SESSIONS_ID ? [] : [NEW_SEGMENT]
  return '/' + [...head, ...tail].map(encodeURIComponent).join('/')
}

/** A percent-encoded segment, or the raw one when it is malformed (a hand-typed URL is input). */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
