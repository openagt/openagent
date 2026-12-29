import { useMemo, type CSSProperties } from 'react'
import { AgentHistory, type PageEntry } from './components/AgentHistory.js'
import { SidebarProvider } from './components/ui/sidebar.js'
import { useSidebarWidth } from './lib/sidebar-width.js'
import { PageMain, PhoneBarOf } from './components/PageMain.js'
import { SettingsList } from './components/SettingsPage.js'
import { PagesBar } from './components/PhoneBar.js'
import { cn } from './lib/utils.js'
import { useIsMobile } from './lib/use-mobile.js'
import { usePinnedPage } from './lib/use-pinned-page.js'
import { ModuleSlot } from './components/ModulePageView.js'
import { pageIn, ModulesContext, type ListedPage } from './lib/use-modules.js'
import { HostServicesContext } from './lib/host-services.js'
import { SessionsContext } from './lib/sessions.js'
import { back } from './lib/use-route.js'
import { formatRoute } from './lib/route.js'
import { SESSIONS_ID } from '../src/project-address.js'
import { WaitingContext } from './lib/use-waiting.js'
import { OpenProjectContext } from './lib/preferences.js'
import { useDocumentTitle } from './lib/document-title.js'
import { ProjectLabelsContext } from './lib/project-labels.js'
import { ShellProjectsContext } from './lib/shell-projects.js'
import { useActiveAgents } from './lib/use-working.js'
import { workingInProjects } from './components/ProjectRail.js'
import { useFavicon } from './lib/favicon.js'
import { DaemonDown, useDaemonHealth } from './lib/use-daemon-health.js'
import { UpdateNoticeContext, useUpdateNoticeOf } from './lib/update-notice.js'
import { JumpPalette } from './components/JumpPalette.js'
import { DaemonBanner, ModuleBanners, useBannerInView } from './shell/Banners.js'
import { MainPane } from './shell/MainPane.js'
import { useAddress } from './shell/use-address.js'
import { useColumn } from './shell/use-column.js'
import { useShellProjects } from './shell/use-shell-projects.js'
import { useShellServices } from './shell/use-shell-services.js'
import { useShellSessions } from './shell/use-shell-sessions.js'
import { useShellSettings } from './shell/use-shell-settings.js'
import { useWaitingShown } from './shell/use-waiting-shown.js'

/** The projects' rail beside the sidebar's column (ProjectRail), in pixels: the sidebar is the column's width and this. */
const RAIL_WIDTH = 64

/** A module's page as the sidebar, the bar of pages and the jump list draw it: by its address word. */
function barPage({ id, label, icon }: ListedPage): PageEntry {
  return { segment: id, label, ...(icon !== undefined ? { icon } : {}) }
}

// The dashboard shell (#405 phase 2): the sidebar | the main pane | the panes beside it. The main
// pane is the page the address names: the Overview, a module's page, the Agents or Accounts
// page, or the pages of sessions, a module's (`ui.sessions`): a project's "New agent session" page and one session's own. Everything over the wire is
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
//
// Each concern is a file of `shell/`, in the order they build on each other: the projects, what the
// address names, Settings, the sidebar's column, the sessions, what waits on the person, and the
// services modules get. `App` puts them together and draws the frame around the page.
export function App() {
  const shell = useShellProjects()
  const { projects, modules, labels } = shell
  // The module that has the pages of sessions, once its code is in.
  const { sessions } = modules
  const address = useAddress(shell)
  const { route, addresses, projectId, agentId, pageSegment, scope, scopePending, unknownProject, projectPending, shownPages, modulePage, pageMissing, pluginOff, listedPages, listedPage, onProjectWordAlone, waitingFor, navigate, go, hrefOf, selectScope, showDashboard, showPage, openProject } = address
  const settings = useShellSettings(address, projects)
  const { settingsShown, settingsProps, showSettings, closeSettings } = settings
  const { sidebarHidden, peek, setPeek, peeking, peekScope, column, elsewhere, columnGo, columnHref, keepOpen } = useColumn(address, settings)
  const { session, sessionShown, agentStart, startedSession, newAsked, deletedRuns, pageSessions, agentStarted, continued, sessionDeleted, newAgentInProject } = useShellSessions(address, shell)
  const { waiting, waitingShown, columnWaiting, goneOn } = useWaitingShown({ scope, column, deleted: deletedRuns })
  const sessionContinued: typeof continued = (inProject, id, intent) => {
    continued(inProject, id, intent)
    goneOn(id)
  }
  const hostServices = useShellServices(address, settings, agentStarted, sessions)

  const project = projectId ? projects.find(p => p.id === projectId) : undefined
  const projectName = project ? (labels.get(project.id) ?? project.name) : null

  // A phone's session page has no bar of pages: its top bar's back arrow goes to the page this app
  // showed before it, and to the Overview when there is none (a link opened cold).
  const backFromSession = () => back(() => true, showDashboard)

  // Is an agent working (#875)? Drives the mark and the tab icon.
  const activeAgents = useActiveAgents()
  const working = activeAgents.active.length > 0
  // The projects an agent works in now, for the rail's marks.
  const workingIn = useMemo(() => workingInProjects(activeAgents.active), [activeAgents.active])
  useFavicon(working)

  // Whether the daemon answers at all (#948). Without this, a dead daemon froze every surface
  // silently: the channels retry their transport without a verdict and the polls keep their
  // last value, so "the agent went quiet" and "nothing on this page is live" looked identical.
  const daemon = useDaemonHealth()
  const healthy = daemon === 'answering'
  const banners = modules.views['app.banner']
  const bannerInView = useBannerInView(banners)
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

  // The session of the address is gone, as its page read it.
  const sessionGone = session?.gone ?? false
  // A session's pages, once which project the address names is known: that project, or the sessions' own id.
  const sessionPage = !settingsShown && pageSegment === null && !unknownProject && !projectPending ? projectId : null

  const isMobile = useIsMobile()
  // The width its edge was dragged to (SidebarResizer), in place of the sidebar's own default.
  const sidebarWidth = useSidebarWidth()
  // An address that shows a "No such …" page: its own words are further down.
  const notFound = unknownProject || sessionGone || pageMissing
  // The name a phone's top bar gives the page; null on a project's own pages, which have a top row.
  const phoneTitle = settingsShown ? null : notFound ? (pluginOff?.label ?? 'Not found') : waitingFor ? null : onProjectWordAlone ? 'Overview' : pageSegment ? (modulePage?.label ?? listedPage?.label ?? '') : projectId === null ? 'Overview' : null
  // A page with no chat (the Overview, a module's page) scrolls as a page: the browser's own
  // scrolling, which bounces at either end, and its header goes up with the rest. On a phone its bar
  // stays at the top; on a wider screen the sidebar stays beside it. A chat keeps its box at the
  // bottom, and only its own columns scroll.
  const pageScrolls = phoneTitle !== null
  // A module's page opened below its own top (a ticket of the Tickets) goes back up to it from the phone's bar.
  const backUp = modulePage && pageSegment && route.pagePath?.length ? () => hostServices.backToPage(pageSegment, [], scope ?? undefined) : undefined
  const phoneBar = phoneTitle !== null ? { title: phoneTitle, onBack: backUp } : null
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
                : session?.label
  useDocumentTitle(waiting.length, projectName ?? (scope ? (labels.get(scope) ?? null) : null), pageName)
  // Every other page is pinned: only its own columns scroll.
  usePinnedPage(!pageScrolls)

  return (
    // The whole shell lives inside the SidebarProvider so the sidebar's context (state + Cmd/Ctrl+B,
    // the `--sidebar-width` var) is available on every route, home and session alike. Its wrapper is
    // the column that used to be a plain div. The installed modules (#1774) are provided around it
    // all, so the parts they bring reach any page.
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
    <SidebarProvider open={!sidebarHidden} onOpenChange={keepOpen} className={pageScrolls ? 'min-h-dvh flex-col' : 'fixed inset-x-0 top-(--shown-top,0px) h-(--shown-height,100dvh) min-h-0 flex-col overflow-hidden'} style={{ '--sidebar-width': `${sidebarWidth + RAIL_WIDTH}px`, ...(healthy && bannerInView.inView === undefined ? {} : { '--top-banner': '2.25rem' }) } as CSSProperties}>
      {/* The top navbar is gone (#772 follow-up): its brand, global nav and utility controls moved
          into the sidebar (AgentHistory), so the workspace and the panes get the full height. */}
      {healthy ? <ModuleBanners banners={banners} {...bannerInView} pinned={pageScrolls} /> : <DaemonBanner daemon={daemon} pinned={pageScrolls} />}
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
          gone={deletedRuns}
          onDeleted={sessionDeleted}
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
          waitingAll={waitingShown.all.items}
          workingIn={workingIn}
          everyHref={formatRoute({ projectId: null, agentId: null }, addresses)}
          // Home opens Home, `/`, whatever page is on: the Overview of every project (Rom's #2506). Only the column's own pin keeps the page.
          onEvery={() => navigate({ projectId: null, agentId: null })}
          hrefOf={columnHref}
          peeking={peeking}
          onPeek={setPeek}
        />
        {/* A session's pages have panes beside them. A module's page takes the full width itself
            (#1774), the way the Overview does. */}
        <PhoneBarOf.Provider value={phoneBar}>
          {sessionPage && sessions ? (
            <ModuleSlot package={sessions.package} label="Session page">
              <sessions.Pages
                projectId={sessionPage}
                agentId={agentId}
                project={project}
                projectName={projectName}
                projects={projects}
                started={agentStart}
                asked={newAsked}
                onStarted={agentStarted}
                onContinued={sessionContinued}
                onDeleted={sessionDeleted}
                onShown={sessionShown}
                onNew={newAgentInProject}
                newHref={hrefOf({ projectId: sessionPage, agentId: null })}
                onBack={backFromSession}
              />
            </ModuleSlot>
          ) : (
            <PageMain>
              <MainPane address={address} shell={shell} settings={settings} waitingState={waitingShown.state} agentStarted={agentStarted} />
            </PageMain>
          )}
        </PhoneBarOf.Provider>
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
