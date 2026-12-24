import { useContext, useEffect, useRef, useState, type ComponentType, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { ArrowLeft, Plus, LayoutDashboard, Blocks, ChevronDown, Settings } from 'lucide-react'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import { PROJECT_SETTINGS } from '../module/index.js'
import { buttonVariants } from './ui/button.js'
import { inPlace } from '../lib/in-place.js'
import { formatRoute, type Route } from '../lib/route.js'
import { NO_PROJECTS, SESSIONS_ID } from '../../src/project-address.js'
import { cn } from '../lib/utils.js'
import { SessionsContext, type ColumnSessions, type SessionsRead } from '../lib/sessions.js'
import { HostServicesContext, INERT_HOST_SERVICES, useSteadyServices } from '../lib/host-services.js'
import { useMountedModules } from '../lib/use-modules.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from './ui/dropdown-menu.js'
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip.js'
import { ProjectRail } from './ProjectRail.js'
import { useMenuActions, useViewsAt } from './Places.js'
import { ModuleSlot } from './ModulePageView.js'
import { ProjectOpenItems } from './ProjectOpenItems.js'
import { navRowClass } from './ui/nav-row.js'
import { Sidebar, SidebarContent, SidebarHeader, useSidebar } from './ui/sidebar.js'
import { ScrollArea } from './ui/scroll-area.js'
import { Skeleton } from './ui/skeleton.js'
import { RowShapes, Slot } from './ui/slot.js'
import { PopupPlacementContext } from './ui/popup-placement.js'
// Global chrome relocated off the removed top navbar (#772 follow-up): the sidebar is the app's
// chrome now, so the workspace keeps the full width.
import { SidebarResizer } from './SidebarResizer.js'
import { HideSidebarButton } from './SidebarToggle.js'

// The Runs rail (#314 second sidebar), now the shadcn Sidebar (#shared-shell): one component on
// every route, so the home/Overview and a session page share the exact same left column instead of
// the rail vanishing the moment no project is selected. "New" is the permanent home/launcher —
// selecting it shows the page's question over the Start form (ProjectHome), and it is never consumed by an agent. Below
// it sit the modules' pages, then the modules' parts (`app.sidebar`: the logs module's list of sessions),
// given the sessions the shell read, of the project the select at the top names (#1513) or of every
// project, so the list and the main pane go by one read. `started` seeds an optimistic "starting…"
// row once a start reports its run, until that run's real card lands.
/** A module's page as the sidebar, the bar of pages and the jump list draw it: by its address word. */
export interface PageEntry {
  segment: string
  label: string
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
}

/** A run this page started, as the list of sessions stands in for it. */
export interface StartedSession {
  /** New at each start. */
  tick: number
  /** What it was asked. */
  intent: string
  /** The id the start reported for it: the row the stand-in waits for. */
  id: string
  projectId: string
  /** Its project's label: the stand-in row names it as the run's own row will. */
  projectName?: string | undefined
}

export function AgentHistory({
  pageScrolls = false,
  projectId,
  scope = null,
  picked = scope,
  scopePending = false,
  onScope = () => {},
  onProjectAdded = () => {},
  homeHref = '/',
  sessions,
  selectedAgentId,
  notFound = false,
  onOpenSession = () => {},
  projects = [],
  onNewAgentInProject = () => {},
  started = null,
  onDashboard = () => {},
  onSettings = () => {},
  settings,
  settingsShown = settings !== undefined,
  pages = [],
  activePage = null,
  onPage = () => {},
  waiting = [],
  waitingAll = waiting,
  workingIn = NO_ONE,
  everyHref = '/',
  onEvery = () => {},
  hrefOf = route => formatRoute(route, NO_PROJECTS),
  peeking = false,
  onPeek = () => {},
}: {
  /** The page beside it scrolls as a page (App): the sidebar then stays where it is, as tall as the screen. */
  pageScrolls?: boolean
  /** The project of the page being shown, its launcher or one of its agents; null on every other page. */
  projectId: string | null
  /** The one project every page shows (#1513), picked at the top of the rail; null when all show. */
  scope?: string | null
  /** The one picked, which the rail lights: `scope` but while the column is out for another. */
  picked?: string | null
  /** The address names a project that is not read yet: the select names none, and nothing says all show. */
  scopePending?: boolean
  /** Pick the one project every page shows, or null for all of them. */
  onScope?: (projectId: string | null) => void
  /** A project was added from the rail: its own page is shown. */
  onProjectAdded?: (projectId: string) => void
  /** The Overview's address, which keeps the picked project. */
  homeHref?: string
  /** The sessions of the project the column shows, or of every project. */
  sessions: ColumnSessions
  selectedAgentId: string | null
  /** The address names no project, session or page: nothing in the list is the page shown. */
  notFound?: boolean
  /** Go to a session's page, from the list of sessions. */
  onOpenSession?: (projectId: string, agentId: string) => void
  /** Go to the Overview (no project): the brand mark and the Overview item both call it. Defaults
   *  to a no-op so a focused unit test can mount the rail without wiring the shell's chrome. */
  onDashboard?: () => void
  /** Open Settings, from the gear at the rail's foot, or an entry of it. */
  onSettings?: (entry?: string, item?: string) => void
  /** Settings is the page shown (his pick, 11-28): its list stands in the column in place of the sessions, "←" at its top leaving it. */
  settings?: { list: ReactNode; onClose?: (() => void) | undefined } | undefined
  /** Settings is the page shown: the rail lights its press. */
  settingsShown?: boolean
  /**
   * The pages the installed modules add (#1774), the picked project's only when one is picked, one nav row each, below Overview;
   * null while they are not known, when what stands under them waits so that nothing moves.
   */
  pages?: readonly PageEntry[] | null
  /** The module page that is the current view, by its segment, or null. */
  activePage?: string | null
  /** Open a module's page by its segment. */
  onPage?: (segment: string) => void
  /** What waits on the person (#632), the picked project's or every project's: the Overview row's count. */
  waiting?: readonly Waiting[]
  /** What waits on the person in every project, whichever is picked: the rail's counts. */
  waitingAll?: readonly Waiting[]
  /** The projects an agent is working in now, by id: the rail marks them. */
  workingIn?: ReadonlySet<string>
  /** Home's address: the Overview of every project. */
  everyHref?: string
  /** Go Home: every project shows, the page staying as it is. */
  onEvery?: () => void
  /** The address a row or a nav item goes to, as the shell writes it: each is a link, which also opens in a new tab. */
  hrefOf?: (route: Route) => string
  /** The sidebar is hidden and its column is out over the page, for the press the pointer is on: `scope` is that one's, or `settings` is the list. */
  peeking?: boolean
  /** With the sidebar hidden, the pointer rests on Home's press, a project's or Settings', or left the rail and the column (undefined). */
  onPeek?: (peek: Peek | undefined) => void
  /** Every registered project, so "New" knows whether to add one, start in the only one, or pick. */
  projects?: ProjectSummary[]
  /** Start a new session in a project (its launcher). */
  onNewAgentInProject?: (projectId: string) => void
  /** The run this page started last, its `tick` new at each start: the row standing in for it is up until its own is in the list. */
  started?: StartedSession | null
}) {
  // On a phone the rail is a sheet over the page, opened from the bar of pages (PagesBar): going
  // somewhere from it closes it.
  const { isMobile, open, openMobile, setOpenMobile } = useSidebar()
  // What stands under the modules' rows waits while their pages are not known, and comes in at its
  // place once they are; drawn with the first frame wherever they were known from the start.
  const modulePages = { state: pages === null ? 'unknown' : 'fresh', value: pages ?? [] } as const
  const leave =
    <A extends unknown[]>(go: (...args: A) => void) =>
    (...args: A) => {
      setOpenMobile(false)
      go(...args)
    }
  const label = useProjectLabel()
  // The optimistic row, and the id of the run it stands in for.
  const [optimistic, setOptimistic] = useState<StartedSession | null>(null)

  useEffect(() => {
    if (started) setOptimistic(started)
  }, [started?.tick]) // eslint-disable-line react-hooks/exhaustive-deps

  // The handover: the row this one stands in for has landed once the list holds the run the start
  // reported — whatever its status.
  //
  // Waiting for a run that was not in the list when the start came back was wrong: a start
  // takes seconds, so the list often held the new run already. It counted as an old run, the
  // stand-in never handed over, and it showed again beside the run's own row once that stopped
  // running, until the deadline below swept it.
  //
  // Watching `running` alone was too narrow. The agents list polls every 2s, so a session that starts
  // and finishes inside one interval is never once observed running, and the stand-in had nothing to
  // hand over to: it sat beside the finished session's own row, claiming a second session was
  // starting, until the deadline below swept it. That was hard to hit while a broken agent hung as
  // `running` forever; it stopped being hard once such agents began failing in milliseconds.
  //
  // And it was too wide: any run at work counted as the one started. With another agent working,
  // which is the usual day, a start had no row at all until its own landed seconds later, and the
  // page it opened had nothing marked in the list.
  const landed = optimistic !== null && sessions.sessions.some(({ agent }) => agent.id === optimistic.id)
  useEffect(() => {
    if (landed) setOptimistic(null)
  }, [landed])
  useEffect(() => {
    setOptimistic(null)
  }, [scope])
  // A start that never produces an agent at all has nothing to hand over to either, so without a
  // deadline the row said "starting…" forever (#948). The Start form surfaces the actual error;
  // this just stops the rail pretending. Still the backstop, not the usual path: `landed` above
  // retires the row as soon as the real one exists.
  useEffect(() => {
    if (optimistic === null) return
    const timer = setTimeout(() => setOptimistic(null), 20_000)
    return () => clearTimeout(timer)
  }, [optimistic])

  // The modules' parts under the pages (`app.sidebar`, the logs module's list of sessions): where they are on in the project shown, or, with every one shown, in any.
  const { loaded: modulesLoaded } = useMountedModules()
  const parts = useViewsAt('app.sidebar', scope ?? undefined)
  const listed: SessionsRead = {
    ...sessions,
    open: projectId !== null && selectedAgentId !== null ? { projectId, agentId: selectedAgentId } : null,
    // `landed` is checked here as well as in its effect so the stand-in and the real row are never
    // painted together for a frame while the effect is still queued.
    starting:
      optimistic !== null && !landed
        ? { projectId: optimistic.projectId, agentId: optimistic.id, intent: optimistic.intent, ...(optimistic.projectName !== undefined ? { projectName: optimistic.projectName } : {}), open: optimistic.id === selectedAgentId }
        : null,
  }
  // A session opened from a part opens as any row of the column does: in the column's project, a phone's sheet shut.
  const partServices = useSteadyServices({
    ...(useContext(HostServicesContext) ?? INERT_HOST_SERVICES),
    openAgent: leave(onOpenSession),
    agentHref: (inProject, id) => hrefOf({ projectId: inProject, agentId: id }),
  })

  // New is the active view when a project is open on its launcher (its "New" / Start-a-session
  // screen: a project selected, no run picked, not following a live one). On the Overview that role
  // belongs to the Overview item instead, so the two are never active at once. A Not found page is none of them.
  const atProjectLauncher = !notFound && projectId !== null && selectedAgentId === null

  const pageHref = (segment: string) => hrefOf({ projectId: null, agentId: null, page: segment, ...(scope ? { scope } : {}) })
  // Hidden on a wide screen (SidebarToggle): the column's room is the page's, and the rail stays (his idea, Rom's "nice
  // idea", 12-02). The pointer resting on one of its presses brings that one's column out over the page, a moment
  // later so that crossing the rail brings nothing; from one press to another it follows at once. It goes once the
  // pointer is off those presses and the column, as on the rail's other presses or its empty room (his ask, 12-02),
  // a menu opened from the column being still of it.
  const hidden = !isMobile && !open
  const sidebar = useRef<HTMLDivElement>(null)
  // Bringing a column out and taking it away wait apart: the pointer crossing a press's own icon keeps its column coming.
  const opening = useRef<ReturnType<typeof setTimeout>>(undefined)
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => (clearTimeout(opening.current), clearTimeout(closing.current)), [])
  const point = (to: Peek) => {
    clearTimeout(opening.current)
    clearTimeout(closing.current)
    if (peeking) onPeek(to)
    else opening.current = setTimeout(() => onPeek(to), PEEK_MS)
  }
  const unpoint = () => {
    clearTimeout(opening.current)
    clearTimeout(closing.current)
    const check = () => {
      const at = sidebar.current
      if (at?.querySelector('[data-peek]:hover, [data-peeker]:hover')) return
      if (at?.querySelector('[data-popup-open]')) closing.current = setTimeout(check, PEEK_MS)
      else onPeek(undefined)
    }
    closing.current = setTimeout(check, PEEK_MS)
  }

  // Beside a page that scrolls as a page, the sidebar is fixed to the window, and a strip as wide
  // holds its place: one that scrolled with the page (even one that stuck at the top) moved with
  // the page as it bounced at either end.
  const pinned = pageScrolls && !isMobile

  return (
    // A fixed-width, in-flow column (`collapsible="none"`): with the top navbar gone (#772
    // follow-up), the sidebar carries the app's chrome — brand, global nav, and the utility
    // controls in the footer — so the workspace and the panes get the full height. A phone has no
    // width for a column: there it is a sheet over the page, closed until asked for.
    // Fixed to the window (or a phone's sheet), it stays put while the page scrolls: what opens from
    // it is placed against the window too, or each scroll carries it off and pulls it back a frame later.
    <PopupPlacementContext.Provider value={pinned || isMobile ? 'fixed' : 'absolute'}>
      {pinned && <div aria-hidden className={cn('shrink-0', hidden ? 'w-16' : 'w-(--sidebar-width)')} />}
      <Sidebar
        ref={sidebar}
        className={cn('relative flex-row!', hidden ? 'w-16 border-r-0' : 'w-(--sidebar-width)', pinned && 'fixed top-(--top-banner,0px) left-0 z-20 h-[calc(100dvh-var(--top-banner,0px))]', peeking && 'z-30')}
        {...(hidden
          ? {
              onPointerLeave: unpoint,
              // Onto the column, or a press that brings one out (whose own handler follows): it stays; onto anything else, it goes.
              onPointerOver: (event: ReactPointerEvent) => {
                if (event.target instanceof Element && event.target.closest('[data-peek], [data-peeker]')) clearTimeout(closing.current)
                else unpoint()
              },
            }
          : {})}
      >
        {/* The projects, as Discord's servers (his and Rom's pick, 2026-11-27): the one picked is the one every page
            shows, its sessions in the column beside it; Home is every project's. */}
        <ProjectRail
          projects={projects}
          scope={picked}
          pending={scopePending}
          waiting={waitingAll}
          workingIn={workingIn}
          homeHref={everyHref}
          onHome={leave(onEvery)}
          projectHref={id => hrefOf({ projectId: null, agentId: null, scope: id })}
          onProject={leave(onScope)}
          onAdded={leave(onProjectAdded)}
          onSettings={leave(onSettings)}
          settingsShown={settingsShown}
          tips={!hidden}
          {...(hidden ? { onPoint: (to: string | null) => point({ scope: to }), onPointSettings: () => point('settings') } : {})}
        />
        {(!hidden || peeking) && (
        <div
          data-peek={peeking ? '' : undefined}
          className={cn(
            'flex min-w-0 flex-1 flex-col',
            // Over the page, as wide as the column is when shown, its edge and a shadow on the page.
            peeking && 'absolute inset-y-0 left-16 w-[calc(var(--sidebar-width)-4rem)] rounded-r-lg border-r border-sidebar-border bg-sidebar shadow-2xl',
          )}
        >
        {settings ? (
          <>
            {/* Settings' list in the column: its head as high as the page's top bar, its arrow back to the page it was opened from. */}
            <SidebarHeader className="h-11 shrink-0 flex-row items-center gap-1 px-2 py-0 shadow-[inset_0_-1px_0_var(--color-border)]">
              {settings.onClose && (
                <button type="button" aria-label="Close settings" onClick={settings.onClose} className={cn(buttonVariants({ variant: 'ghost', size: 'icon-bar' }), 'text-muted-foreground hover:text-foreground')}>
                  <ArrowLeft className="size-4" aria-hidden />
                </button>
              )}
              <span className={cn('min-w-0 flex-1 truncate text-sm font-semibold', !settings.onClose && 'px-2')}>Settings</span>
              <HideSidebarButton />
            </SidebarHeader>
            <SidebarContent className="overflow-hidden">
              <ScrollArea quiet className="min-h-0 flex-1">
                {settings.list}
              </ScrollArea>
            </SidebarContent>
          </>
        ) : (
        <>
        {/* The column's head: the project picked, with its menu, or Home's words; the jump and the sidebar's own press. */}
        {/* As high as a page's top bar (TopBar: 44, its line drawn inside), so the two lines meet across the window. */}
        <SidebarHeader className="h-11 shrink-0 flex-row items-center gap-1 px-2 py-0 shadow-[inset_0_-1px_0_var(--color-border)]">
          {scopePending ? (
            <Skeleton className="ml-2 h-4 w-24" />
          ) : scope !== null ? (
            <ColumnProjectMenu projectId={scope} name={label(scope, projects.find(p => p.id === scope)?.name ?? scope)} />
          ) : (
            <span className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">All projects</span>
          )}
          {/* The jump's press, for a screen with no keyboard, beside the sidebar's own. */}
          {/* Search and the one Settings press are on the rail, over the person. */}
          <span className="ml-auto flex shrink-0 items-center gap-1">
            <HideSidebarButton />
          </span>
        </SidebarHeader>
        <SidebarContent className="overflow-hidden">
          <ScrollArea quiet className="min-h-0 flex-1">
            <div>
              {/* New/Overview/the modules' pages stack as one nav group, row against row, 8 under the
                  column's head as Settings' list is (his ask, 11-28: it stood on the head's line), with a
                  little space below the group before the lists. */}
              <div className="flex flex-col gap-0.5 px-2 pt-2 pb-2">
                {/* "New" starts a session — but where depends on what exists: with no project it prompts to
                    add one first, with one project it starts there, with several it opens a picker. With
                    one project picked at the top, it starts there. */}
                <NewButton
                  scope={scope}
                  href={hrefOf({ projectId: scope ?? SESSIONS_ID, agentId: null })}
                  active={atProjectLauncher}
                  onNewAgentInProject={leave(onNewAgentInProject)}
                />
                {/* The Overview entry (Rom): the way home, over the lists and more prominent than a
                    menu row. Carries the "Waiting on human" count (#632) so the one cross-project signal stays visible, and
                    highlights while it is the current view: only this carries the active fill. */}
                <NavRow icon={LayoutDashboard} label="Overview" active={!notFound && projectId === null && activePage === null} href={homeHref} onClick={leave(onDashboard)}>
                  {waiting.length > 0 && (
                    <Tooltip>
                      <TooltipTrigger render={<span className={WAITING_COUNT} />}>{waiting.length}</TooltipTrigger>
                      <TooltipContent>
                        {waiting.length} item{waiting.length === 1 ? '' : 's'} waiting on human
                      </TooltipContent>
                    </Tooltip>
                  )}
                </NavRow>
                {/* The modules' pages the shell hands over (#1774), the picked project's only when one is
                    picked: destinations with no project selected, like the Overview, named by the module,
                    never by the dashboard — the tickets' page among them, when a package brings one. */}
                <Slot of={modulePages} shape={<NavShapes />} className="flex flex-col gap-0.5">
                  {known => (
                    <>
                      {known.map(page => (
                        <NavRow key={page.segment} icon={page.icon ?? Blocks} label={page.label} active={activePage === page.segment} href={pageHref(page.segment)} onClick={leave(() => onPage(page.segment))} />
                      ))}
                      {/* The picked project's own settings (#2640), last: never lit, as Settings' list then stands in place of this group. */}
                      {scope !== null && (
                        <NavRow icon={Settings} label="Settings" active={false} href={hrefOf({ projectId: null, agentId: null, settings: PROJECT_SETTINGS, settingsItem: scope })} onClick={leave(() => onSettings(PROJECT_SETTINGS, scope))} />
                      )}
                    </>
                  )}
                </Slot>
              </div>
              {/* What stands under the modules' rows waits while they are not known, so nothing moves. */}
              <Slot of={modulePages} shape={null}>
                {() => (
                  // The modules that draw the parts are imported after the page's first frame: the list's room is held until then.
                  <Slot of={{ state: parts.length > 0 || modulesLoaded ? 'fresh' : 'unknown', value: parts }} shape={<ListShape />}>
                    {parts => (
                      <SessionsContext.Provider value={listed}>
                        <HostServicesContext.Provider value={partServices}>
                          {parts.map(({ package: of, id, View }) => (
                            <ModuleSlot key={`${of}/${id}`} package={of} label="sidebar part">
                              <View />
                            </ModuleSlot>
                          ))}
                        </HostServicesContext.Provider>
                      </SessionsContext.Provider>
                    )}
                  </Slot>
                )}
              </Slot>
            </div>
          </ScrollArea>
        </SidebarContent>
        </>
        )}
        </div>
        )}
        {/* Its right edge, dragged to set its width; a phone's sheet has none, nor a hidden one. */}
        {!isMobile && !hidden && <SidebarResizer />}
      </Sidebar>
    </PopupPlacementContext.Provider>
  )
}

// One rail destination — Overview, a module's page — in the row every destination of the sidebar has.
/** The list of sessions while its module is on its way: its label's room, then a few of its rows. */
function ListShape() {
  return (
    <div className="px-4 pt-3">
      <div className="h-8" />
      <RowShapes rows={5} />
    </div>
  )
}

/** Two of the rows below while they are read, in their own shape and height: a {@link Slot}'s `shape`. */
function NavShapes() {
  return Array.from({ length: 2 }, (_, at) => (
    <div key={at} className="flex items-center gap-2 px-2 md:h-8 max-md:h-11">
      <Skeleton className="size-4 shrink-0 rounded-sm" />
      <Skeleton className={cn('h-3.5', at === 0 ? 'w-20' : 'w-24')} />
    </div>
  ))
}

function NavRow({
  icon: Icon,
  label,
  active,
  href,
  onClick,
  children,
}: {
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  label: string
  active: boolean
  href: string
  onClick: () => void
  /** What sits after the label, e.g. the Overview row's "Waiting on human" badge. */
  children?: ReactNode
}) {
  return (
    <a href={href} onClick={inPlace(onClick)} aria-current={active ? 'page' : undefined} className={navRowClass(active)}>
      <Icon aria-hidden />
      <span className="flex-1 truncate text-left">{label}</span>
      {children}
    </a>
  )
}

// The "New" launcher: one click to the "New agent session" page, of the project picked at the top of
// the rail, or with all of them showing, of no project. Where the session works is picked on that
// page, in the row above the box (the projects module's picker), not here.
function NewButton({
  scope,
  href,
  active = false,
  onNewAgentInProject,
}: {
  scope: string | null
  /** The "New agent session" page it opens. */
  href: string
  /** On a project's launcher (its "New" screen), so New reads as the current view. Off on the
   *  Overview, where the Overview item is the active one instead — the two are never both active. */
  active?: boolean
  onNewAgentInProject: (projectId: string) => void
}) {
  // The row every destination has, so its icon and label line up; the picked fill only on this
  // project's launcher, since New is an action, not a place.
  const target = scope ?? SESSIONS_ID
  return (
    <a href={href} aria-current={active ? 'page' : undefined} className={navRowClass(active)} onClick={inPlace(() => onNewAgentInProject(target))}>
      <Plus aria-hidden />
      <span className="truncate">New agent session</span>
    </a>
  )
}

/** What the column is out over the page for, the sidebar hidden: Home (scope null) or a project, or Settings' list. */
export type Peek = { scope: string | null } | 'settings'

/** How long the pointer rests on a press of the rail before its column comes out over the page, and stays off both before it goes, in ms. */
const PEEK_MS = 150

/** How many wait, in the waiting colour on its own soft fill: the Overview row's count. */
const WAITING_COUNT = 'flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-warning/15 px-1 text-xs leading-none font-semibold text-warning tabular-nums'

/** No project has an agent at work. */
const NO_ONE: ReadonlySet<string> = new Set()

/**
 * The column's head on a project's pages: its name, which opens the project's menu as Discord's
 * server name does: its folder and its editor, then what the modules do to a project
 * (`project.menu`). It is the project's one menu: a page's top bar has none. Its settings are in
 * Settings, the one press beside it.
 */
function ColumnProjectMenu({ projectId, name }: { projectId: string; name: string }) {
  const [open, setOpen] = useState(false)
  const offered = useMenuActions('project.menu', { projectId }, projectId, open)
  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          aria-label={`${name}: the project's menu`}
          className="focus-ring flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 text-left text-sm font-semibold transition-colors hover:bg-foreground/4 data-[popup-open]:bg-foreground/8"
        >
          <span className="min-w-0 truncate">{name}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-max min-w-(--anchor-width) max-w-80">
          <ProjectOpenItems projectId={projectId} />
          {offered.items}
        </DropdownMenuContent>
      </DropdownMenu>
      {offered.overlay}
    </>
  )
}
