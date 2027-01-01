import { useEffect, useMemo, useRef } from 'react'
import { isSessionSegment, projectAddresses, NEW_SEGMENT, SESSIONS_ID } from '../../src/project-address.js'
import { onPlugins, type Plugins } from '../rpc/plugins.js'
import { pluginOffAt } from '../lib/plugin-off.js'
import { pluginsAgain } from '../lib/plugins-switched.js'
import { formatRoute, type Route } from '../lib/route.js'
import { onProjectsChanged, type ProjectsChange } from '../lib/shell-projects.js'
import { usePolled } from '../lib/use-async.js'
import { pageIn, useListedPages } from '../lib/use-modules.js'
import { useRoute } from '../lib/use-route.js'
import type { ShellProjects } from './use-shell-projects.js'

/** What the address names, and every way to go to another. */
export type Address = ReturnType<typeof useAddress>

// The selection IS the URL (#784), so what is shown is read off the address here, and nowhere kept
// beside it: the project picked, the page, the session, and whether each is there.
export function useAddress({ projects, projectsState, modules, reloadProjects }: ShellProjects) {
  const { loaded: modulesLoaded } = modules
  const modulePages = modules.views['app.page']
  // A project's address is its name unless another project or a page has it: what the address
  // names is known once both are read, and until then nothing is said to be missing.
  const projectIds = projects.map(p => p.id).join('\n')
  const pageWords = modulePages.map(page => page.id).join('\n')
  const addresses = useMemo(() => projectAddresses(projectIds ? projectIds.split('\n') : [], pageWords ? pageWords.split('\n') : []), [projectIds, pageWords])
  const addressesRead = projectsState !== 'unknown' && modulesLoaded
  const { route, go: navigate, adjust } = useRoute(addresses)
  const { projectId, sessionId } = route
  // A session with no project, or the "New agent session" page with none: in place of a project, the sessions' own id.
  const noProject = projectId === SESSIONS_ID
  // A module's page (#1774): the route names it by its segment, with no project's own page open.
  const pageSegment = route.page ?? null
  // The address written as the route reads, once it can be read: a project named by its id, as
  // `npx @openagt/dashboard` opens it, shows its name, in place of the entry rather than as a new one.
  useEffect(() => {
    if (addressesRead) adjust(route)
    // The route is what the address says; only what names projects changes it here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressesRead, addresses])
  // The one project every page shows (#1513), or null for all of them. A project that is not
  // registered (removed, or a link from another computer) picks nothing.
  const scope = route.scope && projects.some(p => p.id === route.scope) ? route.scope : null
  // The address may name a project, and what it names is not read yet: until it is, the address's
  // word is no project's id, so nothing is read for it, and nothing says every project shows either.
  // A page's word counts: before the projects are read, a project's name reads as one.
  const scopePending = scope === null && (route.scope !== undefined || pageSegment !== null) && !addressesRead
  const scopedProjects = useMemo(() => (scope ? projects.filter(p => p.id === scope) : projects), [projects, scope])
  // The modules' pages the dashboard has: every one, or with a project picked only the pages of the
  // packages that project has and this computer's. The sidebar lists these, and a URL names a page only among these.
  const shownPages = useMemo(() => (scope ? modulePages.filter(page => pageIn(page, scope)) : modulePages), [modulePages, scope])
  const modulePage = pageSegment ? shownPages.find(page => page.id === pageSegment) : undefined
  // An address of no page may be that of a plugin that is off: the plugins are read only for it.
  const pageMissing = pageSegment !== null && addressesRead && !modulePage
  const pluginsRead = usePolled<Plugins | null>(pageMissing ? onPlugins : null, null, null, [pageMissing], undefined, pluginsAgain)
  const pluginOff = pageMissing && pluginsRead.value ? pluginOffAt(pluginsRead.value, pageSegment, scope) : undefined
  // The sidebar's rows of them, there from the first frame: the last load's until the modules are imported.
  const listedPages = useListedPages(modules)
  const openagentIds = useMemo(() => new Set((listedPages ?? []).filter(page => page.unlisted).map(page => page.id)), [listedPages])
  // An address that names a project before such a page (an old link) is written without it.
  useEffect(() => {
    if (pageSegment !== null && openagentIds.has(pageSegment) && route.scope !== undefined) {
      const { scope: _none, ...unscoped } = route
      adjust(unscoped)
    }
  }, [pageSegment, openagentIds, route, adjust])

  // Every navigation keeps the picked project, and one into another project's page, or into a
  // page in a named project, picks that project: the pages never show a project the select does not name.
  // A session's page, which has no project, keeps the project picked: it is listed under it.
  // A page about OpenAgent, with no row (Discover), is no project's, as Settings is (his ask,
  // 12-02): its address names none (`/discover`, `/settings/appearance`), whichever was picked.
  // From the column out over the page, it is the project of that column that is kept (`within`).
  const scoped = (next: Route, within = scope): Route => {
    if (next.settings !== undefined || (next.page !== undefined && openagentIds.has(next.page))) {
      const { scope: _none, ...unscoped } = next
      return unscoped
    }
    return { ...next, ...(within ? { scope: next.scope ?? (next.projectId === SESSIONS_ID ? within : next.projectId) ?? within } : {}) }
  }
  const go = (next: Route, options?: { beside?: boolean }) => navigate(scoped(next), options)
  /** Where `go` would take the page: a link's address. */
  const hrefOf = (next: Route) => formatRoute(scoped(next), addresses)
  /** A module's page, at a sub-path, in `inProject` or the picked project. */
  const pageRoute = (segment: string, path?: string[], inProject?: string): Route => ({ projectId: null, sessionId: null, page: segment, ...(path && path.length ? { pagePath: path } : {}), ...(inProject ? { scope: inProject } : {}) })

  // Pick the one project every page shows, or all of them. The page stays, with what it mirrored
  // into the query (a list's filters), unless it is another project's: its launcher becomes the
  // picked project's, or with all of them the launcher of no project (#2865), and its agent's page
  // the Overview. A module's page drops what follows its segment, which is the project just left's
  // (a ticket of it), and one the picked project does not have becomes the Overview.
  const selectScope = (next: string | null) => {
    // A press on the rail leaves Settings and a page about OpenAgent (Discover), for that project's Overview or Home.
    const { scope: _scope, settings: _settings, settingsItem: _item, ...here } = route
    if (here.page !== undefined && openagentIds.has(here.page)) return navigate({ projectId: null, sessionId: null, ...(next !== null ? { scope: next } : {}) })
    if (here.projectId !== null) {
      if (next === null) return navigate(here.sessionId === null ? { projectId: SESSIONS_ID, sessionId: null } : here, { keepQuery: true })
      if (here.projectId !== next) return navigate(here.sessionId === null ? { projectId: next, sessionId: null, scope: next } : { projectId: null, sessionId: null, scope: next })
    }
    const mounted = modulePages.find(page => page.id === here.page)
    if (next !== null && mounted && !pageIn(mounted, next)) return navigate({ projectId: null, sessionId: null, scope: next })
    const { pagePath, ...page } = here
    navigate({ ...page, ...(next !== null ? { scope: next } : {}) }, { keepQuery: !pagePath?.length })
  }

  // A module changed the list of projects (`projectsChanged`: `projects`'s Add project
  // and Remove project): it is read again at once. A project removed while its page shows, while
  // every page shows it, or while Settings shows it, leaves for the Overview of every project, since it is gone.
  const listChanged = useRef<(change: ProjectsChange) => void>(() => {})
  listChanged.current = change => {
    reloadProjects()
    if (!('removed' in change)) return
    if (change.removed === projectId || change.removed === scope || (route.settings !== undefined && route.settingsItem === change.removed)) navigate({ projectId: null, sessionId: null })
  }
  useEffect(() => onProjectsChanged(change => listChanged.current(change)), [])

  // A URL naming a project that is not registered (renamed, removed, mistyped). Only this load's
  // read, and a non-empty one, is the answer: the list this browser kept from its last load may lack
  // a project added since. Until that read, a project the kept list has is drawn from the first
  // frame and any other address waits, so "No such project" never replaces a project's page.
  // The project the address starts with, on its own pages and on its Overview (`/vike`).
  const projectsRead = projectsState === 'fresh'
  const addressed = projectId !== null ? (noProject ? null : projectId) : pageSegment === null ? (route.scope ?? null) : null
  const listedProject = addressed !== null && projects.some(p => p.id === addressed)
  const unknownProject = addressed !== null && projectsRead && projects.length > 0 && !listedProject
  const projectPending = addressed !== null && !projectsRead && !listedProject

  // Before the projects are read, a project's address reads as a page's word. A word no page this
  // browser listed may be a project's: alone its Overview waits, as a project's Overview does, and its
  // page waits as its shape: after it `new` the launcher's, a session's id a session's. Any other page word
  // waits as its page's frame until its code is in.
  const [session, ...pastSession] = route.pagePath ?? []
  const listedPage = listedPages?.find(page => page.id === pageSegment)
  const projectWord = pageSegment !== null && projectsState === 'unknown' && route.scope === undefined && !listedPage
  /** The page of sessions such a word's address is, by what follows it: `new` the launcher, a session's id a session; none for another page's. */
  const waitingFor = !projectWord || session === undefined || pastSession.length > 0 ? null : session === NEW_SEGMENT ? ('launcher' as const) : isSessionSegment(session) ? ('session' as const) : null

  // The Overview dashboard (#471): no project selected.
  const showDashboard = () => {
    go({ projectId: null, sessionId: null })
  }
  // A module's page (#1774): its own segment, in the picked project, like the Overview.
  const showPage = (segment: string) => {
    go({ projectId: null, sessionId: null, page: segment })
  }

  /** A project's own page, whichever page is on: its Overview. */
  const openProject = (inProject: string) => go({ projectId: null, sessionId: null, scope: inProject })

  return {
    // What the address says.
    route, addresses, addressesRead, projectId, sessionId, pageSegment, scope, scopePending,
    // What it names, and what it names that is not there.
    addressed, unknownProject, projectPending, scopedProjects, shownPages, modulePages, modulePage, pageMissing, pluginsRead, pluginOff, listedPages, listedPage,
    // A word that is a project's or a page's, until the projects are read.
    projectWord, onProjectWordAlone: projectWord && session === undefined, waitingFor,
    // Where to go.
    navigate, adjust, scoped, go, hrefOf, pageRoute, selectScope, showDashboard, showPage, openProject,
  }
}
