import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react'
import { projectLabels } from '@openagt/hooks'
import type { ProjectionRead, ProjectSummary, Waiting } from '../src/index.js'
import { onProjectFiles, onWaiting } from './rpc/reads.js'
import { sendStart } from './rpc/control.js'
import { onPlugins, type Plugins } from './rpc/plugins.js'
import { onProjects } from './rpc/projects.js'
import { AgentHistory, type PageEntry, type Peek, type StartedSession } from './components/AgentHistory.js'
import { SidebarProvider } from './components/ui/sidebar.js'
import { setSidebarHidden, useSidebarHidden, useSidebarWidth } from './lib/sidebar-width.js'
import { ProjectHome, ProjectHomeShape } from './components/ProjectHome.js'
import { DashboardPage } from './components/DashboardPage.js'
import { StartAgentForm } from './components/StartAgentForm.js'
import { SettingsList, SettingsMain, type SettingsProps } from './components/SettingsPage.js'
import { AgentView } from './components/AgentView.js'
import { ChatShape } from './components/ChatPane.js'
import { PageShape } from './components/Page.js'
import { agentLabel, awaitingName } from './lib/agent-label.js'
import { callSubagents } from './lib/subagents.js'
import { PaneLayout, PanesProvider } from './components/Panes.js'
import { SubagentsPanel } from './components/SubagentsPanel.js'
import { BackgroundTasksPane } from './components/BackgroundTasksPane.js'
import { backgroundWait } from './lib/session-log.js'
import { Checkout, RunCalls } from './components/ToolCalls.js'
import { TopStrip } from './components/TopStrip.js'
import { PagesBar, PhoneBar, PhoneBarActions, PhoneBarCount } from './components/PhoneBar.js'
import { cn } from './lib/utils.js'
import { usePolled } from './lib/use-async.js'
import { useIsMobile } from './lib/use-mobile.js'
import { usePinnedPage } from './lib/use-pinned-page.js'
import { NotFound, PluginOffPage } from './components/NotFound.js'
import { ModulePageView, ModuleSlot } from './components/ModulePageView.js'
import { PLUGINS_SETTINGS } from '@openagt/hooks/ui'
import { pluginOffAt } from './lib/plugin-off.js'
import { pluginsAgain } from './lib/plugins-switched.js'
import { pageIn, useListedPages, useModules, ModulesContext, type ListedPage } from './lib/use-modules.js'
import { HostServicesContext, useSteadyServices } from './lib/host-services.js'
import { DAEMON_SERVICES } from './lib/daemon-services.js'
import { stashPendingDraft } from './lib/draft-handoff.js'
import { useLiveEvents } from './lib/use-live-events.js'
import { CallDetailsOf } from './lib/call-details.js'
import { useAgents, useRecentAgents } from './lib/use-agents.js'
import { usePinnedRuns } from './lib/pinned-runs.js'
import { SessionsContext, sessionsOf, type ColumnSessions, type SessionsRead } from './lib/sessions.js'
import { runsAgain, useRunsPace } from './lib/runs-changed.js'
import { back, useRoute } from './lib/use-route.js'
import { formatRoute, parseRoute, type Route } from './lib/route.js'
import { NEW_SEGMENT, projectAddresses, SESSIONS_ID } from '../src/project-address.js'
import { startedAtFromAgentId } from '../src/agent-id.js'
import { WaitingContext, stillListed, waitingOn, withoutItems, withoutRuns } from './lib/use-waiting.js'
import { refreshPreferences, usePreferences, OpenProjectContext } from './lib/preferences.js'
import { useNamesRuns, useRunCalls } from './lib/agents.js'
import { useDocumentTitle } from './lib/document-title.js'
import { ProjectLabelsContext } from './lib/project-labels.js'
import { onProjectsChanged, ShellProjectsContext, type ProjectsChange } from './lib/shell-projects.js'
import { useActiveAgents } from './lib/use-working.js'
import { workingInProjects } from './components/ProjectRail.js'
import { useFavicon } from './lib/favicon.js'
import { DaemonDown, INSTALLED_RESTARTS, useDaemonHealth } from './lib/use-daemon-health.js'
import { UpdateNoticeContext, useUpdateNoticeOf } from './lib/update-notice.js'
import { useContextSet } from './lib/use-context-set.js'
import { TriangleAlert } from 'lucide-react'
import type { StartPicks } from './lib/started-from.js'
import { useShortcut } from './lib/shortcut.js'
import { FocusHome } from './lib/focus-home.js'
import { SHORTCUTS_ENTRY } from './components/ShortcutList.js'
import { JumpPalette } from './components/JumpPalette.js'

/** The projects' rail beside the sidebar's column (ProjectRail), in pixels: the sidebar is the column's width and this. */
const RAIL_WIDTH = 64

/** How many of the sessions last prompted are read before a list of them is scrolled. */
const SESSIONS_READ = 50

/** Stable, so `files` keeps one identity while no project is selected. */
const EMPTY_FILES: string[] = []

/** Stable initial for the projects load, so it does not churn on every render. */
const EMPTY_PROJECTS: ProjectSummary[] = []

/** Stable initial for the poll of what waits on the person, so it does not churn on every render. */
const EMPTY_WAITING: ProjectionRead<Waiting> = { items: [], whole: [] }


/** A module's page as the sidebar, the bar of pages and the jump list draw it: by its address word. */
function barPage({ id, label, icon }: ListedPage): PageEntry {
  return { segment: id, label, ...(icon !== undefined ? { icon } : {}) }
}

/** The run this page started last: what the page says of it until the run's own record does. */
interface StartedRun {
  /** Bumped at each start but a continuation: the Sessions rail's "starting…" row comes up at each. */
  tick: number
  /** What the run was asked. */
  intent: string
  /** The id the run's host answered (#761): the URL already points there, and this is
   *  what tells the main pane that a session missing from the list is starting, not gone. */
  id: string | null
  projectId: string | null
  /** When it was started. */
  at: number
  /** The host a run on one beside this computer goes to, by its name, so the live view can mark where it runs. Absent for a run here. */
  runsOn?: string
  /** What the launcher said about the run as it started it. */
  picks?: StartPicks
  /** A read list has had it: from then on, a list without it says it is gone. */
  listed?: true
}

const NO_RUN_STARTED: StartedRun = { tick: 0, intent: '', id: null, projectId: null, at: 0 }

// The dashboard shell (#405 phase 2): the sidebar | the main pane | the panes beside it. The main
// pane is the page the address names: the Overview, a module's page, the Agents or Accounts
// page, a project's "New agent session" page (ProjectHome), or one session's own view (AgentView),
// live or finished — the same frame either way (#1026). Everything over the wire is
// `POST /_rpc/<name>`. A projection of the files each run's own tool writes: its card and its diary.
//
// The selection IS the URL (#784): `/` the Overview, `/{project}` that project's, `/{project}/new` its
// "New agent session" page, `/{project}/{agentId}` one session. It used to be three pieces of React state — the
// selected agent, the just-started agent, and a "follow the live feed" flag — reconciled at render,
// and each of #761/#766/#768/#774 was a case where they disagreed about which run was in play.
// A route cannot disagree with itself, and a session becomes a link: paste it, reload it,
// bookmark it, open two side by side. A refresh returns to the same project for free, which is
// what the remembered-project state (#475) was for.
//
// The project picked on the sidebar's rail of projects (#1513, ProjectRail) is in the URL too: the one
// project every page shows, or none (Home) for all of them. It filters what the pages show; it is not a page of its own, so it
// rides along on every navigation as the address's first segment (`/{project}`,
// `/{project}/logs`). A project's own pages pick their project, its agent pages unless `?all` is there.
export function App() {
  // The registered projects, for the browser-tab title (#695/U3) — the selected project's name
  // plus the needs-you count drive `document.title` so a backgrounded tab tells you which project
  // needs attention — and for the sidebar's project select. Polled rather than read once (#1500):
  // each project carries what the daemon currently finds wrong with it, a state that appears and
  // clears on the daemon's own minute cadence, so the sidebar dot and the project's banner have to
  // follow it. Slow, and reloadable so a project a module added or removed reflects at once
  // (`reloadProjects` bumps the key).
  const [projectsKey, reloadProjects] = useReducer((key: number) => key + 1, 0)
  // Kept for the next visit too: the Overview's cards are drawn for the projects before they are read again.
  const { value: projects, state: projectsState } = usePolled<ProjectSummary[]>(onProjects, EMPTY_PROJECTS, 30_000, [projectsKey], { remember: 'projects', stored: true })
  // Read again when a project is added or removed: which project has which module changes then.
  const modules = useModules(projectsKey)
  const { loaded: modulesLoaded } = modules
  const modulePages = modules.views['app.page']
  // A project's address is its name unless another project or a page has it: what the address
  // names is known once both are read, and until then nothing is said to be missing.
  const projectIds = projects.map(p => p.id).join('\n')
  const pageWords = modulePages.map(page => page.id).join('\n')
  const addresses = useMemo(() => projectAddresses(projectIds ? projectIds.split('\n') : [], pageWords ? pageWords.split('\n') : []), [projectIds, pageWords])
  const addressesRead = projectsState !== 'unknown' && modulesLoaded
  // How each project is named where it is listed: two repositories called `skills` say whose each is.
  const labels = useMemo(() => projectLabels(projects), [projects])
  const { route, go: navigate, adjust } = useRoute(addresses)
  const { projectId, agentId } = route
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
  // registered (removed, or a link from another machine) picks nothing.
  const scope = route.scope && projects.some(p => p.id === route.scope) ? route.scope : null
  // The address may name a project, and what it names is not read yet: until it is, the address's
  // word is no project's id, so nothing is read for it, and nothing says every project shows either.
  // A page's word counts: before the projects are read, a project's name reads as one.
  const scopePending = scope === null && (route.scope !== undefined || pageSegment !== null) && !addressesRead
  // Hidden by its button or Cmd/Ctrl+B, and remembered; a phone's sheet is opened apart from it.
  const sidebarHidden = useSidebarHidden()
  // With the sidebar hidden, the rail's press the pointer rests on (AgentHistory), Home's, a project's or Settings',
  // whose column is out over the page (his idea, 12-02, pick A); undefined while none is.
  const [peek, setPeek] = useState<Peek | undefined>(undefined)
  const peeking = sidebarHidden && peek !== undefined
  const peekScope = peeking && peek !== 'settings' ? peek.scope : undefined
  // The project the sidebar's column shows: the picked one, or the one peeked at.
  const column = peekScope !== undefined ? peekScope : scope
  // The column is out for another than the picked one: nothing in it is the page shown.
  const elsewhere = peekScope !== undefined && peekScope !== scope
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
  /** The same, from the sidebar's column: the project it shows is the one kept. */
  const columnGo = (next: Route) => navigate(scoped(next, column))
  const columnHref = (next: Route) => formatRoute(scoped(next, column), addresses)
  /** A module's page, at a sub-path, in `inProject` or the picked project. */
  const pageRoute = (segment: string, path?: string[], inProject?: string): Route => ({ projectId: null, agentId: null, page: segment, ...(path && path.length ? { pagePath: path } : {}), ...(inProject ? { scope: inProject } : {}) })

  // Pick the one project every page shows, or all of them. The page stays, with what it mirrored
  // into the query (a list's filters), unless it is another project's: its launcher becomes the
  // picked project's, or with all of them the launcher of no project (#2865), and its agent's page
  // the Overview. A module's page drops what follows its segment, which is the project just left's
  // (a ticket of it), and one the picked project does not have becomes the Overview.
  const selectScope = (next: string | null) => {
    // A press on the rail leaves Settings and a page about OpenAgent (Discover), for that project's Overview or Home.
    const { scope: _scope, settings: _settings, settingsItem: _item, ...here } = route
    if (here.page !== undefined && openagentIds.has(here.page)) return navigate({ projectId: null, agentId: null, ...(next !== null ? { scope: next } : {}) })
    if (here.projectId !== null) {
      if (next === null) return navigate(here.agentId === null ? { projectId: SESSIONS_ID, agentId: null } : here, { keepQuery: true })
      if (here.projectId !== next) return navigate(here.agentId === null ? { projectId: next, agentId: null, scope: next } : { projectId: null, agentId: null, scope: next })
    }
    const mounted = modulePages.find(page => page.id === here.page)
    if (next !== null && mounted && !pageIn(mounted, next)) return navigate({ projectId: null, agentId: null, scope: next })
    const { pagePath, ...page } = here
    navigate({ ...page, ...(next !== null ? { scope: next } : {}) }, { keepQuery: !pagePath?.length })
  }

  // A just-started run: the Sessions rail shows an optimistic "starting…" row with the typed prompt
  // at once, before the run's tool writes its card, and its page says what the start said.
  const [agentStart, setAgentStart] = useState<StartedRun>(NO_RUN_STARTED)
  // The agents of the project on screen, for its pages, or of the picked project, for the sidebar:
  // the same project whenever both are set. Read once the projects are: before, the address names
  // the project by its address, not by its id.
  // Every two seconds on the project's own pages, where a run's status is watched; every ten beside
  // the Overview or a module's page, whose rail only lists them (as every project's rail does).
  // The list is the picked project's, on a session's page opened from it too, with that session's row whole.
  const agentsOf = projectsState !== 'unknown' ? (scope ?? projectId) : null
  const { agents, reload, state: agentsState } = useAgents(agentsOf, agentStart.id !== null && agentStart.projectId === agentsOf ? agentStart.id : null, projectId !== null ? 2000 : 10_000, agentId)
  // The sessions of a project the column is out for, read while it is out: the last list this browser kept, at once.
  const { agents: peekAgents, state: peekState } = useAgents(column !== null && column !== agentsOf ? column : null, null, 10_000)
  useEffect(() => {
    const startedId = agentStart.id
    if (startedId === null || agentStart.listed || !agents.some(agent => agent.id === startedId)) return
    setAgentStart(prev => (prev.id === startedId ? { ...prev, listed: true } : prev))
  }, [agents, agentStart.id, agentStart.listed])
  // A module changed the list of projects (`projectsChanged`: the projects module's Add project
  // and Remove project): it is read again at once. A project removed while its page shows, while
  // every page shows it, or while Settings shows it, leaves for the Overview of every project, since it is gone.
  const listChanged = useRef<(change: ProjectsChange) => void>(() => {})
  listChanged.current = change => {
    reloadProjects()
    if (!('removed' in change)) return reload()
    if (change.removed === projectId || change.removed === scope || (route.settings !== undefined && route.settingsItem === change.removed)) navigate({ projectId: null, agentId: null })
  }
  useEffect(() => onProjectsChanged(change => listChanged.current(change)), [])

  // The Context set lives in the shell (#492/#504) so the two surfaces that feed it share one
  // source of truth: the launcher's `@`/`#` chips and Context picker, and the Files pane's tree.
  const contextSet = useContextSet()
  const { context, add: addContext, remove: removeContext, toggle: toggleContext, reset: resetContext } = contextSet

  // The picked Context is one project's, and a session's box sends it with its next message, so
  // changing projects or sessions starts fresh. Keyed off the route rather than the click, because
  // Back/Forward change them too.
  useEffect(() => {
    resetContext()
    // `resetContext` is a fresh closure each render; the project and the session are the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, agentId, scope])

  // The selected project's files (git ls-files), handed to both the `#` picker and the tree.
  // Empty when no project (no checkout). Scoped to the selected session's
  // worktree (#815), the same checkout the action bar's branch, Serve and open-folder act on;
  // polled so a file the agent creates shows up rather than waiting for a reload.
  // On the Overview of one project, that project's: its box starts a session there.
  const filesOf = projectId !== null ? (noProject ? null : projectId) : pageSegment === null ? scope : null
  const { value: files } = usePolled<string[]>(
    filesOf !== null ? () => onProjectFiles(filesOf, agentId ?? undefined) : null,
    EMPTY_FILES,
    10_000,
    [filesOf, agentId],
  )

  // The cross-project "needs you" queue (#632): open PRs to review, questions to answer, work left
  // on this machine. Polled here in the shell so the sidebar's badge, the marks of its sessions and the
  // Overview card share one poll. Read again the moment a run changes, as the sidebar
  // is, and every five seconds for what no run tells (a pull request on the git host, read no more
  // often for it, its listing being cached); while the daemon tells of every change, every fifteen:
  // each read costs it a tenth of a second, and every tab open made twelve a minute.
  // The read as a whole goes to every part as `all` (a module's notifier among them), which tells of
  // every project's items whichever one is picked, and also needs to know which projects the poll
  // actually reached before it calls anything "new" (#1625).
  const { value: waitingPolled, state: waitingState } = usePolled<ProjectionRead<Waiting>>(
    onWaiting,
    EMPTY_WAITING,
    useRunsPace(5000),
    [],
    { remember: 'waiting', stored: true },
    runsAgain(undefined),
  )
  // The sessions deleted from this page: what waited on them goes the moment they are, not once
  // every module's read has let go of them (git-branches keeps what the runs left for a few seconds).
  const [deletedRuns, setDeletedRuns] = useState<ReadonlySet<string>>(() => new Set())
  // What waited on the sessions a message or an answer sent from this page goes on with: it goes the
  // moment it is sent. A read lists it for seconds more, until the run's own process is up and its
  // record says it works. Kept out until a read no longer lists it: the run may wait on it again.
  const [wentOn, setWentOn] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => setWentOn(over => stillListed(over, waitingPolled)), [waitingPolled])
  const waitingRead = useMemo(() => withoutItems(withoutRuns(waitingPolled, deletedRuns), wentOn), [waitingPolled, deletedRuns, wentOn])

  const project = projectId ? projects.find(p => p.id === projectId) : undefined
  const projectName = project ? (labels.get(project.id) ?? project.name) : null
  // What waits on the person as the pages show it: the picked project's items, or every project's. A session with no
  // project that has a copy of the picked one waits in its list too.
  const waiting = useMemo(() => (scope ? waitingRead.items.filter(item => item.projectId === scope || item.under?.includes(scope)) : waitingRead.items), [waitingRead, scope])
  // What every part that shows it reads, a module's card among them: one object while the read stands.
  const waitingShown = useMemo(() => ({ items: waiting, state: waitingState, all: waitingRead }), [waiting, waitingState, waitingRead])
  // The same in the sidebar's column, for the project it shows.
  const columnWaiting = useMemo(() => (column === scope ? waiting : column ? waitingRead.items.filter(item => item.projectId === column || item.under?.includes(column)) : waitingRead.items), [column, scope, waiting, waitingRead])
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

  // The person's picks: whether runs are named, and what a run starts with.
  const preferences = usePreferences()
  const namesRuns = useNamesRuns()

  // The shared sidebar's recents when all projects show (#shared-shell): the rail pools every
  // project's sessions here.
  const allShow = scope === null && !scopePending
  // As many as the lists of sessions ask for as they are scrolled, the sidebar's and the page's each its own; the pinned ones over that.
  const pinnedRuns = usePinnedRuns()
  // Kept in the list however old: the pinned ones, and every one that waits on the person, so its Waiting has as many as the badge counts.
  // In one order, whatever the items' own: the list is read anew only when another session waits.
  const keptRuns = useMemo(() => [...new Set([...pinnedRuns, ...waitingPolled.items.flatMap(item => (item.scope === 'run' && item.run !== undefined ? [item.run] : []))])].sort(), [pinnedRuns, waitingPolled])
  const [columnTo, readColumnTo] = useState(0)
  const [pageTo, readPageTo] = useState(0)
  const { recentAgents, reach, reload: reloadRecent, state: recentState } = useRecentAgents(allShow || (peeking && column === null), agentStart, Math.max(SESSIONS_READ, columnTo, pageTo) + pinnedRuns.length, keptRuns)
  // The sessions of the page, and of the sidebar's column, whose project may be another while it is out over the page. Both
  // less the sessions deleted here, which a list read before still has: a pinned one, its pin gone, was seen in the Log until the next read.
  const sessionsIn = (within: string | null, readTo: (count: number) => void): ColumnSessions => {
    const own = within === agentsOf ? { agents, state: agentsState } : { agents: peekAgents, state: peekState }
    const read = within === null ? { sessions: recentAgents, state: recentState, reach } : { sessions: sessionsOf(within, labels.get(within) ?? '', own.agents), state: own.state, reach: Infinity }
    return { ...read, projectId: within, sessions: deletedRuns.size === 0 ? read.sessions : read.sessions.filter(({ agent }) => !deletedRuns.has(agent.id)), readTo, deleted: (inProject, id) => sessionDeleted(inProject, id) }
  }
  const pageSessions = useMemo((): SessionsRead => ({ ...sessionsIn(scope, readPageTo), open: projectId !== null && agentId !== null ? { projectId, agentId } : null, starting: null }), [projectId, agentId, scope, agentsOf, agents, agentsState, peekAgents, peekState, recentAgents, recentState, reach, labels, deletedRuns]) // eslint-disable-line react-hooks/exhaustive-deps
  const columnSessions = useMemo(() => sessionsIn(column, readColumnTo), [projectId, agentId, column, agentsOf, agents, agentsState, peekAgents, peekState, recentAgents, recentState, reach, labels, deletedRuns]) // eslint-disable-line react-hooks/exhaustive-deps
  // The runs this page has read, which the jump finds at once: the picked project's own list, and every project's newest.
  const pageRuns = useMemo(
    () => [...(agentsOf !== null ? sessionsOf(agentsOf, labels.get(agentsOf) ?? '', agents) : []), ...recentAgents],
    [agents, agentsOf, recentAgents, labels],
  )

  // An agent just started in `inProject`, which is not always the selected one: the onboarding
  // checklist starts one from the Overview, where nothing is selected (#1169).
  const agentStarted = (inProject: string | null, intent: string, startedId: string, runsOn?: string, picks?: StartPicks) => {
    // Continuing the agent already on screen (#762) starts no new run: its journal goes on, nothing
    // truncates, and its row is in the rail already, so no "starting…" row comes up for it and it
    // is not named again.
    const continued = startedId === agentId && inProject === projectId
    setAgentStart(prev => ({ tick: continued ? prev.tick : prev.tick + 1, intent, id: startedId, projectId: inProject, at: Date.now(), ...(runsOn ? { runsOn } : {}), ...(picks ? { picks } : {}) }))
    // The picked Context went with that run; the next launch starts from a clean focus (#948). A continued run's went
    // as its message did (AgentComposer): what is picked while it goes is the next message's, with its chips.
    if (!continued) resetContext()
    // Go to the run we just started — a real history entry, so Back returns to where you launched
    // from. Its row does not exist yet; the main pane shows it live on the strength of the id.
    go({ projectId: inProject, agentId: startedId })
    // The new agent just appends to the rail; reload so its real row shows up quickly.
    reload()
    reloadRecent()
  }

  // The run just started, as the sidebar's list stands in for it: none for a run goes on with (its tick is the last start's).
  const startedSession: StartedSession | null =
    agentStart.tick > 0 && agentStart.id !== null && agentStart.projectId !== null ? { tick: agentStart.tick, intent: agentStart.intent, id: agentStart.id, projectId: agentStart.projectId, projectName: labels.get(agentStart.projectId) } : null

  /** The same, for the surfaces that start an agent inside the selected project. */
  const onAgentStarted = (intent: string, startedId: string, runsOn?: string, picks?: StartPicks) => agentStarted(projectId, intent, startedId, runsOn, picks)

  // A message, or an answer to its question, continued the ended run `id` of `inProject`: the same
  // run goes live again, and the page stays where it is. A send's answer can land after the person
  // opened another session (a send waits seconds while OpenAgent is slow to answer): going to the
  // run then put the page, its box included, on a session its address did not name, and their next
  // messages went to that one.
  const continued = (inProject: string, id: string, intent: string) => {
    setAgentStart(prev => ({ tick: prev.tick, intent, id, projectId: inProject, at: Date.now() }))
    // What waited on it waits on the person no more.
    const waited = waitingOn(waitingPolled, id)
    if (waited.length > 0) setWentOn(over => new Set([...over, ...waited]))
    reload()
    reloadRecent()
  }

  // One of the project's sessions, or with none its launcher.
  const selectAgent = (id: string | null) => {
    go({ projectId, agentId: id })
  }

  // A session deleted, from its page or its row in the sidebar: the rail is read again so the row is
  // gone (#1032), and what waited on it with it; till then the rail leaves it out (`railAgents`). The daemon
  // took its pin off: the pins are read again. Its own page would point at a session that no longer
  // exists: it goes to the project's launcher.
  const sessionDeleted = (inProject: string, id: string) => {
    setDeletedRuns(was => new Set([...was, id]))
    refreshPreferences()
    if (inProject === projectId && id === agentId) selectAgent(null)
    reload()
    reloadRecent()
  }

  const selectProject = (id: string) => {
    go({ projectId: id, agentId: null }) // switching projects always returns to the home launcher
  }

  // Naming a session in another project. The Overview's cross-project rows — the sidebar recents,
  // the Agents view (#1139), and the modules' cards — know which run they are about, and going through
  // selectProject drops that on the way, landing on the launcher instead of the session the row was
  // describing.
  const selectAgentInProject = (inProject: string, id: string) => {
    go({ projectId: inProject, agentId: id })
  }

  // "New" in the sidebar: start a fresh session in a named project (the sidebar decides which —
  // the current one, the only one, or a picked one). resetContext explicitly, since staying in the
  // same project would not trip the project-change effect above.
  const newAgentInProject = (id: string) => {
    go({ projectId: id, agentId: null })
    resetContext()
  }

  // The Overview dashboard (#471): no project selected.
  const showDashboard = () => {
    go({ projectId: null, agentId: null })
  }
  // A phone's session page has no bar of pages: its top bar's back arrow goes to the page this app
  // showed before it, and to the Overview when there is none (a link opened cold).
  const backFromSession = () => back(() => true, showDashboard)

  // Settings (#958): a page of its own, `/settings/<entry>` (#2638), which names neither the page it
  // was opened from nor the project picked there (#2639); with `item`, at that page inside the entry.
  // Moving between its entries, from its list or from a link inside one, replaces the address, so
  // Back closes it rather than stepping through them. Closed, it goes back to the page it was opened
  // from, as the page left it; opened from a link, to the Overview.
  // The project picked where it was opened is the one a project's entry opens on when it is given none.
  const [settingsOver, setSettingsOver] = useState<string | null>(null)
  const showSettings = (entry = '', item?: string) => {
    const next: Route = { projectId: null, agentId: null, settings: entry, ...(item ? { settingsItem: item } : {}) }
    if (route.settings !== undefined) return adjust(next, '', { move: true })
    setSettingsOver(scope)
    navigate(next)
  }
  useShortcut('shortcuts', () => showSettings(SHORTCUTS_ENTRY))
  const closeSettings = () => back(address => parseRoute(address, addresses).settings === undefined, showDashboard)
  // Settings as a page (his pick, 11-28): its list in the column, the entry in the main area; on a phone, one of them at a time.
  // Once what the address names is read: the project a project's entry opens on, and the entries the projects and their packages add.
  const settingsShown = route.settings !== undefined && addressesRead
  const settingsProps: SettingsProps = { entry: route.settings ?? '', openItem: route.settingsItem, onEntry: showSettings, onClose: closeSettings, scope: settingsShown ? settingsOver : scope, projects }

  // A module's page (#1774): its own segment, in the picked project, like the Overview.
  const showPage = (segment: string) => {
    go({ projectId: null, agentId: null, page: segment })
  }

  /** A project's own page, whichever page is on: its Overview. */
  const openProject = (inProject: string) => go({ projectId: null, agentId: null, scope: inProject })

  // The shell's services for modules (#1774): what a module page or a link action may ask of the
  // dashboard, none of it naming a skill. Bound to each module's package where its host is built.
  // The daemon's questions are the same on every page (`daemon-services.ts`); what navigates is
  // the shell's own.
  const hostServices = useSteadyServices({
    ...DAEMON_SERVICES,
    openAgent: selectAgentInProject,
    agentHref: (inProject, id) => hrefOf({ projectId: inProject, agentId: id }),
    openPage: (segment, path, inProject, options) => go(pageRoute(segment, path, inProject), options),
    adjustPage: (path, query) => adjust(path ? { ...route, pagePath: path } : route, query),
    pageHref: (segment, path, inProject) => hrefOf(pageRoute(segment, path, inProject)),
    openProject,
    projectHref: inProject => hrefOf({ projectId: null, agentId: null, scope: inProject }),
    backToPage: (segment, path = [], inProject) =>
      back(
        address => {
          const behind = parseRoute(address, addresses)
          return behind.page === segment && (behind.pagePath ?? []).join('/') === path.join('/')
        },
        () => go(pageRoute(segment, path, inProject)),
      ),
    openSettings: (entry, item) => showSettings(entry, item),
    settingsHref: (entry, item) => hrefOf({ projectId: null, agentId: null, settings: entry, ...(item ? { settingsItem: item } : {}) }),
    startRun: async (inProject, prompt, opts) => {
      // Several started in a row (Start all) would edit one folder at once: each gets a branch of its own.
      const result = await sendStart(inProject, prompt, { ...(opts?.title !== undefined ? { title: opts.title } : {}), ...(opts?.land === false ? { options: { 'git-branches': { worksIn: 'branch' } } } : {}) })
      if (!result.ok) return result
      // A module starting several runs in a row asks not to land (#1818): the rail still learns of the run.
      if (opts?.land ?? true) agentStarted(inProject, prompt, result.agentId)
      else reload()
      return result
    },
    // The launcher rehydrates a stashed draft once as it mounts (#1066): the same carry every
    // "Configure first, then run" uses.
    configureRun: (inProject, prompt) => {
      stashPendingDraft(prompt)
      selectProject(inProject)
    },
  })

  // The live agent feed is owned here: the main view and the panes' count of its events read one
  // shared event stream.
  // The agent whose feed and controls are in play is simply the one in the URL; with none there is
  // no feed.
  const { events, window: eventsWindow, loadOlder, loadingOlder, lost, writing, thinking, replayed } = useLiveEvents(projectId, agentId)
  // The run's feed says it ended before the runs poll does: read the runs now, so its page stops
  // reading as running (and its handoff is read) without waiting up to a poll for it. Only an end
  // that comes after what the feed replays: the page of a run that ended before it was opened read
  // the runs as it opened, and they said so already.
  const lastEnd = events.filter(e => e.kind === 'end').at(-1)
  const endReplayed = useRef<{ replayed: boolean; end: unknown }>({ replayed: false, end: undefined })
  useEffect(() => {
    const seen = endReplayed.current
    if (!replayed) endReplayed.current = { replayed: false, end: undefined }
    else if (!seen.replayed) endReplayed.current = { replayed: true, end: lastEnd }
    else if (lastEnd !== undefined && lastEnd !== seen.end) {
      seen.end = lastEnd
      reload()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastEnd, replayed])

  // Is an agent working (#875)? Drives the mark and the tab icon, and the Overview's agents at work.
  const activeAgents = useActiveAgents()
  const working = activeAgents.active.length > 0
  // The projects an agent works in now, for the rail's marks.
  const workingIn = useMemo(() => workingInProjects(activeAgents.active), [activeAgents.active])
  useFavicon(working)

  // Whether the daemon answers at all (#948). Without this, a dead daemon froze every surface
  // silently: the channels retry their transport without a verdict and the polls keep their
  // last value, so "the agent went quiet" and "nothing on this page is live" looked identical.
  // While the daemon is not answering, its banner says all of it: a run's "live stream lost" notice
  // under it would only repeat one part, so a run's view is told the stream is lost only then.
  const daemon = useDaemonHealth()
  const healthy = daemon === 'answering'
  // The modules' lines across the top (`app.banner`), each saying whether it shows: the first that
  // does takes the room the daemon's banner takes, under nothing but that one.
  const banners = modules.views['app.banner']
  const [bannersShown, setBannersShown] = useState<ReadonlySet<string>>(() => new Set())
  const shownBy = useRef(new Map<string, (shown: boolean) => void>())
  const bannerShown = useCallback((key: string) => {
    let said = shownBy.current.get(key)
    if (!said) {
      said = shown => setBannersShown(was => (was.has(key) === shown ? was : shown ? new Set([...was, key]) : new Set([...was].filter(one => one !== key))))
      shownBy.current.set(key, said)
    }
    return said
  }, [])
  const bannerKey = (banner: { package: string; id: string }) => `${banner.package}:${banner.id}`
  const firstBanner = healthy ? banners.map(bannerKey).find(key => bannersShown.has(key)) : undefined
  // The updates of this computer, said on the rail's Settings gear and Settings' Updates row, not in a session's chat.
  const updateNotice = useUpdateNoticeOf(!healthy, modules, hostServices)
  // In a browser that kept no list, the sidebar holds back what stands under the modules' rows until
  // they are known, so nothing moves; with the daemon not answering it draws the rest without them.
  const pagesIn = (within: string | null) => {
    const known = listedPages ?? (healthy ? null : [])
    return known && (within ? known.filter(page => pageIn(page, within)) : known).filter(page => !page.unlisted).map(barPage)
  }
  const sidebarPages = useMemo(() => pagesIn(scope), [listedPages, healthy, scope]) // eslint-disable-line react-hooks/exhaustive-deps
  const columnPages = useMemo(() => pagesIn(column), [listedPages, healthy, column]) // eslint-disable-line react-hooks/exhaustive-deps

  // Route the main pane: the Overview dashboard when no project is selected (#471); else the
  // project home/launcher, a running agent's live output, or a finished agent's replay. Each live
  // run streams its own feed and is steered by its own id (#749).
  // Until the project's own list is read, the row clicked in the all-projects list says who the
  // agent is: without it a jump to another project's agent showed a page with no name, and its
  // message box offered what an ended agent's does whatever the agent's state, for a moment.
  const selectedAgent = agentId
    ? (agents.find(agent => agent.id === agentId) ??
      (agentsState === 'fresh' ? undefined : recentAgents.find(recent => recent.projectId === projectId && recent.agent.id === agentId)?.agent))
    : undefined
  // A session with no record in a list that was read: it was deleted, or never was here. The run
  // just started is exempt only until a list has had it, the beat before its card lands.
  const sessionGone = agentId !== null && !selectedAgent && agentsState === 'fresh' && agentsOf === projectId && (agentId !== agentStart.id || agentStart.listed === true)
  // Whether the selected run's coding agent started subagents, and what it leaves running in the
  // background now: they have the side panel's Background tasks tab, which says how many run.
  const subagentsOf = useMemo(() => callSubagents(events), [events])
  const hasSubagents = subagentsOf.length > 0
  const background = useMemo(() => (selectedAgent?.status === 'running' ? (backgroundWait(events) ?? []) : []), [events, selectedAgent?.status])
  const tasksRunning = subagentsOf.filter(one => one.status === 'working').length + background.length
  const paneCounts = useMemo(() => (tasksRunning > 0 ? { background: <span className="text-warning">{`${tasksRunning} running`}</span> } : undefined), [tasksRunning])
  // How the calls of its coding agent read, in that pane's transcripts as in its chat.
  const runCalls = useRunCalls(selectedAgent?.driver)
  const justStarted = agentId === agentStart.id
  // What a listed session's page is called, in its heading and its tab: nothing while its name is on its way.
  const sessionLabel = selectedAgent && !awaitingName(selectedAgent, namesRuns) ? agentLabel(selectedAgent) : undefined
  // Before the projects are read, a project's address reads as a page's word. A word no page this
  // browser listed may be a project's: alone its Overview waits, as a project's Overview does, and its
  // page waits as its shape: after it `new` the launcher's, a run's id a session's. Any other page word
  // waits as its page's frame until its code is in.
  const [run, ...pastRun] = route.pagePath ?? []
  const listedPage = listedPages?.find(page => page.id === pageSegment)
  const projectWord = pageSegment !== null && projectsState === 'unknown' && route.scope === undefined && !listedPage
  const projectShape = !projectWord || run === undefined || pastRun.length > 0 ? null : run === NEW_SEGMENT ? <ProjectHomeShape /> : startedAtFromAgentId(run) !== undefined ? <ChatShape /> : null
  const renderMain = () => {
    if (settingsShown) return <SettingsMain {...settingsProps} />
    if (pageSegment) {
      if (modulePage)
        return <ModulePageView page={modulePage} projects={scopedProjects} projectId={scope} path={route.pagePath ?? []} />
      // Not read yet is not "no such page": the modules are imported after the first read, and
      // until the projects are read too a project's name reads as a page's word.
      if (!addressesRead) return projectWord ? projectShape : <PageShape title={listedPage?.label} />
      // Whether a plugin that is off has the page is not read yet: nothing is said to be missing.
      if (pluginsRead.state === 'unknown' && !pluginsRead.failing) return <PageShape title={undefined} />
      if (pluginOff) {
        const item = pluginOff.projectId
        return (
          <PluginOffPage
            label={pluginOff.label}
            inProject={item !== undefined ? (labels.get(item) ?? item) : undefined}
            href={hrefOf({ projectId: null, agentId: null, settings: PLUGINS_SETTINGS, ...(item !== undefined ? { settingsItem: item } : {}) })}
            onOpen={() => showSettings(PLUGINS_SETTINGS, item)}
          />
        )
      }
      // A page another project's package adds is not the picked project's.
      const elsewhere = scope !== null && modulePages.some(page => page.id === pageSegment)
      return (
        <NotFound
          title="No such page"
          detail={
            elsewhere
              ? `The project "${projects.find(p => p.id === scope)?.name ?? scope}" has no package that adds a page at "${pageSegment}".`
              : route.scope === undefined
                ? `No project has the address "/${pageSegment}", and no installed package adds a page there.`
                : `No installed package adds a page at "${pageSegment}".`
          }
          actionLabel="Go to the Overview"
          href={hrefOf({ projectId: null, agentId: null })}
          onAction={showDashboard}
        />
      )
    }
    if (unknownProject)
      return (
        <NotFound
          title="No such project"
          detail={`No project is registered as "${addressed}". It may have been removed, or the link may be from another computer.`}
          actionLabel="Go to the Overview"
          href={hrefOf({ projectId: null, agentId: null })}
          onAction={showDashboard}
        />
      )
    if (!projectId) {
      // A project's Overview whose project is not read yet: not every project's.
      if (scopePending) return null
      return (
        <DashboardPage
          onSelectAgent={selectAgentInProject}
          waitingState={waitingState}
          active={activeAgents}
          projects={projects}
          scope={scope}
          start={
            <StartAgentForm
              onOverview
              projectId={scope ?? SESSIONS_ID}
              projectName={scope !== null ? (labels.get(scope) ?? null) : null}
              onAgentStarted={(intent, startedId, runsOn, picks) => agentStarted(scope ?? SESSIONS_ID, intent, startedId, runsOn, picks)}
              files={files}
              context={context}
              addContext={addContext}
              removeContext={removeContext}
              toggleContext={toggleContext}
              onPickProject={id => selectScope(id === SESSIONS_ID ? null : id)}
            />
          }
        />
      )
    }
    // Which project the address names is not known yet: the page's shape, launcher or session.
    if (projectPending) return agentId === null ? <ProjectHomeShape /> : <ChatShape />
    if (agentId === null) {
      return (
        <ProjectHome
          projectId={projectId}
          projectName={projectName}
          onAgentStarted={onAgentStarted}
          files={files}
          context={context}
          addContext={addContext}
          removeContext={removeContext}
          toggleContext={toggleContext}
          errors={project?.errors}
          projects={projects}
          onPickProject={newAgentInProject}
        />
      )
    }
    // What an agent's page is given whether its run is listed yet or not.
    const agentPage = {
      projectId,
      agentId,
      events,
      before: eventsWindow,
      onOlder: loadOlder,
      loadingOlder,
      projectName,
      files,
      lost: lost && healthy,
      writing,
      thinking,
      replayed,
      startedWith: justStarted ? agentStart.intent : undefined,
      picks: justStarted ? agentStart.picks : undefined,
      // Bound to this page's session: a send's answer that lands once another session is shown speaks of this one.
      onContinued: (intent: string) => continued(projectId, agentId, intent),
      contextSet,
      onBack: backFromSession,
    }
    if (!selectedAgent) {
      // Not in the list: either the run we just started (its card lands a beat later) or a
      // list we have not read yet, where whether the agent runs is not known. Only a session that
      // is genuinely absent from a list we did read is gone.
      if (!sessionGone)
        return <AgentView {...agentPage} live={justStarted ? true : null} label={namesRuns ? undefined : (justStarted && agentStart.intent) || undefined} naming={justStarted && namesRuns} startedOn={justStarted ? agentStart.runsOn : undefined} />
      return (
        <NotFound
          title="No such session"
          detail="No session of this project has this address. It may have been deleted, or the link may be from another computer."
          actionLabel="Back to the project"
          href={hrefOf({ projectId, agentId: null })}
          onAction={() => selectAgent(null)}
        />
      )
    }
    // Live and finished are the same view (#1026): only `live` changes, so an agent ending swaps
    // what the bar, feed and composer say without remounting any of them.
    return (
      <AgentView
        {...agentPage}
        live={selectedAgent.status === 'running'}
        card={selectedAgent}
        label={sessionLabel}
        naming={awaitingName(selectedAgent, namesRuns)}
        target={selectedAgent.target}
        onDeleted={() => sessionDeleted(projectId, selectedAgent.id)}
      />
    )
  }

  const isMobile = useIsMobile()
  // Shown again, by the column's own press out over the page, its shortcut or a page's: the column it showed is kept, picked.
  const keepOpen = (open: boolean) => {
    if (open && elsewhere) selectScope(column)
    if (open && peeking && peek === 'settings' && !settingsShown) showSettings()
    setPeek(undefined)
    setSidebarHidden(!open)
  }
  // The width its edge was dragged to (SidebarResizer), in place of the sidebar's own default.
  const sidebarWidth = useSidebarWidth()
  // An address that shows a "No such …" page: its own words are further down.
  const notFound = unknownProject || sessionGone || pageMissing
  // The name a phone's top bar gives the page; null on a project's own pages, which have a top row.
  const phoneTitle = settingsShown ? null : notFound ? (pluginOff?.label ?? 'Not found') : projectShape ? null : projectWord && run === undefined ? 'Overview' : pageSegment ? (modulePage?.label ?? listedPage?.label ?? '') : projectId === null ? 'Overview' : null
  // A page with no chat (the Overview, a module's page) scrolls as a page: the browser's own
  // scrolling, which bounces at either end, and its header goes up with the rest. On a phone its bar
  // stays at the top; on a wider screen the sidebar stays beside it. A chat keeps its box at the
  // bottom, and only its own columns scroll.
  const pageScrolls = phoneTitle !== null
  // A module's page opened below its own top (a ticket of the Tickets) goes back up to it from the phone's bar.
  const backUp = modulePage && pageSegment && route.pagePath?.length ? () => hostServices.backToPage(pageSegment, [], scope ?? undefined) : undefined
  // The tab says the page first, as its heading or the sidebar names it, then the project the count is scoped to (#1923).
  const pageName =
    route.settings !== undefined
      ? 'Settings'
      : pageSegment
        ? (modulePage?.label ?? (pageMissing ? (pluginOff ? `${pluginOff.label} is off` : 'No such page') : (listedPage?.label ?? null)))
        : unknownProject
          ? 'No such project'
          : sessionGone
            ? 'No such session'
            : projectId === null
              ? 'Overview'
              : agentId === null
                ? 'New agent session'
                : sessionLabel
  useDocumentTitle(waiting.length, projectName ?? (scope ? (labels.get(scope) ?? null) : null), pageName)
  // The phone bar's place for the page's count, once the bar is drawn.
  const [phoneCount, setPhoneCount] = useState<HTMLElement | null>(null)
  const [phoneActions, setPhoneActions] = useState<HTMLElement | null>(null)
  // Every other page is pinned: only its own columns scroll.
  usePinnedPage(!pageScrolls)

  return (
    // The whole shell lives inside the SidebarProvider so the sidebar's context (state + Cmd/Ctrl+B,
    // the `--sidebar-width` var) is available on every route, home and session alike. Its wrapper is
    // the column that used to be a plain div. The installed modules (#1774) are provided around it
    // all, so the link actions they offer reach any page that shows a link.
    <ModulesContext.Provider value={modules}>
    <WaitingContext.Provider value={waitingShown}>
    <SessionsContext.Provider value={pageSessions}>
    <HostServicesContext.Provider value={hostServices}>
    <OpenProjectContext.Provider value={projectId}>
    <ProjectLabelsContext.Provider value={labels}>
    <ShellProjectsContext.Provider value={projects}>
    <DaemonDown.Provider value={!healthy}>
    <UpdateNoticeContext.Provider value={updateNotice}>
    {/* As tall as what the screen shows, never taller: a phone's 100vh reaches under its browser's
        bars, and the page then scrolled around the column that scrolls. */}
    {/* `--top-banner`: the height of the banner across the top while one shows (the daemon's, else a module's), which a page that scrolls
        as a page starts its pinned sidebar under, as every other page has it above its sidebar. */}
    <SidebarProvider open={!sidebarHidden} onOpenChange={keepOpen} className={pageScrolls ? 'min-h-dvh flex-col' : 'fixed inset-x-0 top-(--shown-top,0px) h-(--shown-height,100dvh) min-h-0 flex-col overflow-hidden'} style={{ '--sidebar-width': `${sidebarWidth + RAIL_WIDTH}px`, ...(healthy && firstBanner === undefined ? {} : { '--top-banner': '2.25rem' }) } as CSSProperties}>
      {/* The top navbar is gone (#772 follow-up): its brand, global nav and utility controls moved
          into the sidebar (AgentHistory), so the workspace and the panes get the full height. */}
      {!healthy && (
        <TopStrip role="alert" pinned={pageScrolls}>
          {/* The banners' strip: a tinted fill with no edge, its mark in the warning's colour, its words in the text's. One
              line high on every screen (`--top-banner`): a phone draws its first sentence and says the rest to a screen reader. */}
          <div className="flex h-full items-center gap-2 bg-warning/10 px-4 text-sm">
            <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
            {daemon === 'stopped' ? (
              <span className="min-w-0 max-md:truncate">
                OpenAgent has stopped.
                <span className="max-md:sr-only">
                  {' '}
                  Start it again with <code className="font-mono">openagent</code> in a terminal; {INSTALLED_RESTARTS}.
                </span>
              </span>
            ) : daemon === 'offline' ? (
              <span className="min-w-0 max-md:truncate">
                This device is offline.
                <span className="max-md:sr-only"> OpenAgent runs on another computer and may still be working: this page reconnects by itself.</span>
              </span>
            ) : daemon === 'unreachable' ? (
              <span className="min-w-0 max-md:truncate">
                Can’t reach OpenAgent: check your connection.
                <span className="max-md:sr-only">
                  {' '}
                  If that is fine, OpenAgent may have stopped: start it again with <code className="font-mono">openagent</code> on its computer.
                </span>
              </span>
            ) : (
              <span className="min-w-0 max-md:truncate">
                OpenAgent is not answering — retrying.
                <span className="max-md:sr-only"> Nothing can be sent, started, stopped, answered or published until it is back.</span>
              </span>
            )}
          </div>
        </TopStrip>
      )}
      {/* The modules' banners, drawn while OpenAgent answers: each mounted, so it can say when it shows, the first that does alone in view. */}
      {healthy &&
        banners.map(banner => (
          <div key={bannerKey(banner)} className={bannerKey(banner) === firstBanner ? 'contents' : 'hidden'}>
            <ModuleSlot package={banner.package} label={`${banner.package} banner`}>
              <banner.View shown={bannerShown(bannerKey(banner))} pinned={pageScrolls} />
            </ModuleSlot>
          </div>
        ))}
      {/* The workspace row is fixed-height: each column scrolls internally, so the row itself
          must never scroll. overflow-hidden clips any stray horizontal bleed (no page X-scroll).
          `relative` is load-bearing (#904): overflow only clips a descendant this box is the
          containing block for, and Tailwind's `.sr-only` is position:absolute. Without it those
          labels resolve against the initial containing block, keep their static position deep in
          the scrolled content, and give the document a phantom scrollbar that slides the whole
          app off-screen. */}
      {/* A page that scrolls as a page is clipped sideways only: a box that clips both ways holds its bar from sticking. */}
      <div className={cn('relative flex min-h-0 flex-1', pageScrolls ? 'overflow-x-clip' : 'overflow-hidden')}>
        <AgentHistory
          pageScrolls={pageScrolls}
          // Out for another project than the picked one, nothing in the column is the page shown.
          notFound={notFound || elsewhere}
          projectId={elsewhere ? null : projectId}
          scope={column}
          picked={scope}
          scopePending={scopePending}
          onScope={selectScope}
          onProjectAdded={openProject}
          homeHref={columnHref({ projectId: null, agentId: null })}
          sessions={columnSessions}
          selectedAgentId={elsewhere ? null : agentId}
          // A row of the column's list opens in that project, whichever page is showing.
          onOpenSession={(inProject, id) => columnGo({ projectId: inProject, agentId: id })}
          projects={projects}
          onNewAgentInProject={newAgentInProject}
          started={startedSession}
          onDashboard={() => columnGo({ projectId: null, agentId: null })}
          onSettings={showSettings}
          // Settings' list in the column: Settings shown, and no project's column out over it; or its own out, from the gear.
          settings={!isMobile && ((settingsShown && peekScope === undefined) || (peeking && peek === 'settings')) ? { list: <SettingsList {...settingsProps} closed={!settingsShown} />, onClose: settingsShown ? closeSettings : undefined } : undefined}
          settingsShown={settingsShown && !isMobile}
          pages={columnPages}
          activePage={elsewhere ? null : pageSegment}
          onPage={segment => columnGo({ projectId: null, agentId: null, page: segment })}
          waiting={columnWaiting}
          waitingAll={waitingRead.items}
          workingIn={workingIn}
          everyHref={formatRoute({ projectId: null, agentId: null }, addresses)}
          // Home opens Home, `/`, whatever page is on: the Overview of every project (Rom's #2506). Only the column's own pin keeps the page.
          onEvery={() => navigate({ projectId: null, agentId: null })}
          hrefOf={columnHref}
          peeking={peeking}
          onPeek={setPeek}
        />
        {/* A project's page and an agent's have panes beside them (Panes). A module's page takes
            the full width itself (#1774), the way the Overview does. */}
        <PanesProvider
          projectId={projectId}
          agentId={agentId}
          // A session with no project has the files and changes of its copies of repositories beside
          // it, and the "New agent session" page with no project none; a session that is gone, or a
          // project that is not registered, has none at all.
          enabled={!settingsShown && !pageSegment && !(noProject && agentId === null) && !sessionGone && !unknownProject}
          files={files}
          context={context}
          toggleContext={toggleContext}
          activity={events.length}
          // What the run leaves running in the background and its subagents, when it has any.
          background={
            projectId && agentId && (hasSubagents || background.length > 0) ? (
              <BackgroundTasksPane
                projectId={projectId}
                agentId={agentId}
                background={background}
                subagents={
                  hasSubagents ? (
                    <RunCalls.Provider value={runCalls}>
                      <Checkout.Provider value={selectedAgent?.workspace}>
                        <CallDetailsOf projectId={projectId} agentId={agentId}>
                          <SubagentsPanel projectId={projectId} agentId={agentId} events={events} live={selectedAgent?.status === 'running'} />
                        </CallDetailsOf>
                      </Checkout.Provider>
                    </RunCalls.Provider>
                  ) : undefined
                }
              />
            ) : undefined
          }
          {...(paneCounts ? { counts: paneCounts } : {})}
        >
          <PaneLayout>
            <FocusHome as="main" className="flex min-h-0 min-w-0 flex-1 flex-col">
              {isMobile && phoneTitle !== null && <PhoneBar title={phoneTitle} countSlot={setPhoneCount} actionsSlot={setPhoneActions} onBack={backUp} />}
              <PhoneBarActions.Provider value={phoneActions}>
                <PhoneBarCount.Provider value={phoneCount}>{renderMain()}</PhoneBarCount.Provider>
              </PhoneBarActions.Provider>
            </FocusHome>
          </PaneLayout>
        </PanesProvider>
      </div>
      {/* On a phone the sidebar is a sheet, opened from the bar of pages at the foot of every page
          but a session's, whose message box is the page's foot (its top bar's arrow goes back). */}
      {isMobile && agentId === null && (
        <PagesBar
          pages={sidebarPages}
          activePage={pageSegment}
          overviewActive={route.settings === undefined && projectId === null && pageSegment === null}
          overviewHref={hrefOf({ projectId: null, agentId: null })}
          onOverview={showDashboard}
          pageHref={segment => hrefOf({ projectId: null, agentId: null, page: segment })}
          onPage={showPage}
          newHref={hrefOf({ projectId: scope ?? SESSIONS_ID, agentId: null })}
          newActive={!notFound && projectId !== null && agentId === null}
          onNew={() => newAgentInProject(scope ?? SESSIONS_ID)}
          waiting={waiting.length}
        />
      )}
      {/* What a module of this computer's draws over every page: a popup it raises itself. */}
      {modules.views['app.overlay'].map(({ View, id, package: pkg }) => (
        <ModuleSlot key={`${pkg}:${id}`} package={pkg} label={`${pkg} popup`}>
          <View />
        </ModuleSlot>
      ))}
      <JumpPalette
        waiting={waiting}
        runs={pageRuns}
        pages={shownPages.map(barPage)}
        projects={projects}
        scope={scope}
        here={route}
        hrefOf={hrefOf}
        // An entry of Settings picked (#2845) opens as Settings' own rows open one.
        go={to => (to.settings !== undefined ? showSettings(to.settings, to.settingsItem) : go(to))}
      />
    </SidebarProvider>
    </UpdateNoticeContext.Provider>
    </DaemonDown.Provider>
    </ShellProjectsContext.Provider>
    </ProjectLabelsContext.Provider>
    </OpenProjectContext.Provider>
    </HostServicesContext.Provider>
    </SessionsContext.Provider>
    </WaitingContext.Provider>
    </ModulesContext.Provider>
  )
}
