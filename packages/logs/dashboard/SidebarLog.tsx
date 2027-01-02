import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, SlidersHorizontal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  NO_PROJECT,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  buttonVariants,
  cn,
  formatRelative,
  formatSince,
  updatePreferences,
  usePreferences,
  usePreferencesLoaded,
  useModuleHost,
  useSessionsAt,
  type WaitingItem,
} from '@openagt/ui/module'
import { SessionRowMenu, sessionLabel, agentOf, awaitingName, modelName, readSessionAhead, readSessionMenuAhead, useAgents, useNamesSessions, usePinnedSessions, type MenuAt } from '@openagt/sessions/parts'
import { useGlide } from './glide.js'
import { LOG_PAGE, useEndReached, useLogShown } from './log-shown.js'
import { useStuckParts } from './rail-scroll.js'
import { RECENTS_GROUP_LABELS, RECENTS_SORT_LABELS, dateOf, firstRows, groupSessions, sortSessions, type RecentsGroup, type RecentsSort } from './recents-sort.js'
import { SessionRow, type Showing } from './SessionRow.js'
import { sessionKey, useNeeds, useProjectsOf, useSessionList, useSessionPeople, type ListedSession } from './sessions.js'
import { usePresses } from './unchanged.js'

/** One row of the list: a session, by which key, what waits on the person for it, and the project its row names, where the list is of several. */
type Row = ListedSession & { key: string; need: WaitingItem | undefined; project?: string }

/**
 * The sidebar's list of sessions, a part of the sidebar (`app.sidebar`): the ones the person pinned, then the Log, every
 * other one, a session each: its mark, its name, its age. The same sessions as the Logs page, which says
 * more of each. What waits on the person stays in
 * its place, its mark saying so, and stands first when the list is cut by state; the Overview lists what waits.
 */
export function SidebarLog() {
  const host = useModuleHost()
  const { projectId: scope, open, starting, deleted } = useSessionsAt()
  // A page more than the Log shows is read, so the next rows are there as it is scrolled to its end.
  const [readTo, setReadTo] = useState(2 * LOG_PAGE)
  const { sessions, state } = useSessionList('sidebar', readTo)
  // Every project's: each row names its own, and the list can be cut by them.
  const everyProject = scope === null
  // The rows travel between the list's parts.
  const list = useRef<HTMLDivElement>(null)
  useGlide(list)
  const preferences = usePreferences()
  // In the order the person picked from the button beside "Log" (`recents-sort.ts`).
  const order = preferences.recentsSort ?? 'prompted'
  const picked = preferences.recentsGroup ?? 'none'
  const groupBy = picked === 'project' && !everyProject ? 'none' : picked
  // What a row shows beside its name and its age, all off until asked for.
  const show: Showing = { person: preferences.recentsPerson === true, agent: preferences.recentsAgent === true }

  // A session with no project that has a copy of a project is listed under it: named by those projects,
  // and, cut by project, a row in each one's group. It opens on its own page all the same.
  const projectsOf = useProjectsOf()
  const needs = useNeeds()
  const rows: Row[] = sortSessions(
    sessions.flatMap((listed): Row[] => {
      const key = sessionKey(listed.projectId, listed.session.id)
      const row = { ...listed, key, need: needs.get(key) }
      if (!everyProject) return [row]
      const projects = projectsOf(listed)
      if (projects.length === 0) return [row]
      if (groupBy === 'project' && listed.projectId === NO_PROJECT) return projects.map(project => ({ ...row, key: `${row.key}:${project.id}`, project: project.label }))
      return [{ ...row, project: projects.map(project => project.label).join(', ') }]
    }),
    order,
  )
  // The session just started, until its own row is in.
  const standsIn = starting !== null && !rows.some(row => row.session.id === starting.sessionId)
  const isOpen = (row: Row) => open !== null && row.session.id === open.sessionId && row.projectId === open.projectId
  // The ones the person pinned, in the order they pinned them, each once: cut by project, a session listed under two has two rows.
  const pins = usePinnedSessions()
  const pinned = pins.flatMap(id => rows.find(row => row.session.id === id) ?? [])
  const logged = rows.filter(row => !pins.includes(row.session.id))
  const stuck = useStuckParts(list, `${pinned.length > 0}`)
  const groups = groupSessions(logged, groupBy, order)
  // The first rows alone are drawn, and more as the Log is scrolled to its end (`log-shown.ts`).
  const inOrder = groups.flatMap(group => group.rows)
  const { shown, more } = useLogShown(scope ?? 'every project', inOrder.findIndex(isOpen))
  const moreRows = inOrder.length > shown
  const logEnd = useEndReached(shown, moreRows, more)
  useEffect(() => setReadTo(shown + LOG_PAGE), [shown])

  const personOf = useSessionPeople(sessions, 'sidebar:people')
  const agentProviders = useAgents()
  const namesSessions = useNamesSessions()

  // A row is drawn again only when what it shows changed (`unchanged.ts`): its presses are the same functions at every draw.
  const rowOf = new Map(rows.map(row => [row.key, row]))
  const onRow = <A extends unknown[]>(press: (row: Row, ...args: A) => void) => (key: string) => {
    const row = rowOf.get(key)
    return row && ((...args: A) => press(row, ...args))
  }
  const pressOf = usePresses(onRow(row => host.openSession(row.projectId, row.session.id)))
  // What a session's page shows first is read before the click, so it opens drawn.
  const nearOf = usePresses(onRow(row => readSessionAhead(row.projectId, row.session.id, row.session.status !== 'running')))
  // The rows' one menu: the row it was last opened for, and where. Its row says the session as it stands now, while it is listed.
  const [menu, setMenu] = useState<{ row: Row; at: MenuAt; open: boolean; opened: number } | null>(null)
  const menuRow = menu && (rowOf.get(menu.row.key) ?? menu.row)
  const menuOf = usePresses(onRow((row, at: MenuAt) => setMenu(was => ({ row, at, open: true, opened: (was?.opened ?? 0) + 1 }))))
  const menuNearOf = usePresses(onRow(row => readSessionMenuAhead(row.projectId, row.session.id)))
  // Until the person's pins are read, a row has no place to travel from: a pinned one goes to "Pinned" at once, not across the list at each load.
  const pinsRead = usePreferencesLoaded()

  const renderRow = (row: Row, part: 'pinned' | 'log') => {
    const { session } = row
    return (
      <SessionRow
        menu={{ id: session.id, open: menu?.open === true && menu.row.key === row.key }}
        onMenu={menuOf(row.key)}
        onMenuNear={menuNearOf(row.key)}
        part={part}
        status={session.status}
        show={show}
        glide={pinsRead ? sessionKey(row.projectId, session.id) : undefined}
        saving={session.saving === true}
        // Its agent's turn over, idle on commands in the background: since when, and the minute it is read at, which "In background · 19m" counts to.
        {...(session.backgroundSince !== undefined ? { backgroundSince: session.backgroundSince, now: Math.floor(Date.now() / 60_000) * 60_000 } : {})}
        intent={sessionLabel(session)}
        // A name is seconds away: the row holds the place rather than printing the whole prompt and
        // swapping it for the name a moment later.
        naming={awaitingName(session, namesSessions)}
        driver={session.driver}
        scheduled={session.scheduled}
        startedBy={session.startedBy}
        codingAccount={session.codingAccount}
        {...(session.scheduled === undefined ? { person: session.person, ...personOf(row) } : {})}
        model={session.model ? modelName(agentOf(agentProviders, session.driver), session.model) : undefined}
        effort={session.effort}
        base={session.base}
        project={row.project}
        subtitle={formatRelative(dateOf(session, order))}
        age={formatSince(dateOf(session, order))}
        active={isOpen(row)}
        startedOn={session.elsewhere}
        prs={session.prs}
        need={row.need}
        href={host.sessionHref(row.projectId, session.id)}
        onClick={pressOf(row.key)}
        onNear={nearOf(row.key)}
      />
    )
  }

  return (
    <div ref={list}>
      {pinned.length > 0 && (
        <SidebarGroup data-rail-part="pinned" className="pt-3! pb-0!">
          <RailLabel part="pinned" stuck={stuck.has('pinned')}>
            Pinned
          </RailLabel>
          <SidebarGroupContent className="[&_:is(a,button)]:scroll-mt-12">
            <SidebarMenu className="gap-0.5">
              {pinned.map(row => (
                <SidebarMenuItem key={row.key}>{renderRow(row, 'pinned')}</SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      )}
      {/* The rows keep the nav's edges, the scrollbar laid over their right padding while it shows. The `!`:
          a module's stylesheet has the group's own `p-2`, which would otherwise win on its page. */}
      <SidebarGroup data-rail-part="log" className="pt-3!">
        {/* Shown even when the list is empty (#1147): the heading is what makes "No sessions
            yet." read as the state of this list rather than a lonely line in the sidebar. */}
        <RailLabel part="log" stuck={stuck.has('log')}>
          Log
          <LogViewMenu order={order} show={show} group={groupBy} byProject={everyProject} />
        </RailLabel>
        {/* A row brought into view (the keyboard's focus, the page's own row) stops under the label
            and its fade, 32 + 16, so the label never covers the row it is about. */}
        <SidebarGroupContent className="[&_:is(a,button)]:scroll-mt-12">
          <SidebarMenu className="gap-0.5">
            {/* A just-started session, until its own row is in the list — highlighted while following it. */}
            {standsIn && (
              <SidebarMenuItem>
                {/* Drawn as the session's own row will be a few seconds on (the same marks, not
                    dimmed), so that row taking its place changes nothing on screen. With naming
                    on that row will carry a name, so this one holds the place rather than
                    printing the prompt and having it swapped a second later. */}
                <SessionRow
                  status="running"
                  intent={namesSessions ? undefined : starting.intent}
                  naming={namesSessions}
                  project={everyProject ? starting.projectName : undefined}
                  subtitle="just now"
                  age="now"
                  show={show}
                  active={starting.open}
                  standIn
                  onClick={() => host.openSession(starting.projectId, starting.sessionId)}
                />
              </SidebarMenuItem>
            )}
            {firstRows(groups, shown).map(group => (
              <Fragment key={group.label ?? ''}>
                {group.label !== undefined && (
                  <SidebarMenuItem role="presentation" className="flex h-6 items-center gap-2 px-2 text-xs text-faint-foreground not-first:mt-1.5 after:h-px after:flex-1 after:bg-border">
                    <span title={group.label} className="min-w-0 truncate">{group.label}</span>
                  </SidebarMenuItem>
                )}
                {group.rows.map(row => (
                  <SidebarMenuItem key={row.key}>{renderRow(row, 'log')}</SidebarMenuItem>
                ))}
              </Fragment>
            ))}
          </SidebarMenu>
          {moreRows && <div ref={logEnd} data-log-end aria-hidden />}
          {/* Nothing while the list is read: it takes a moment, and "No sessions yet." would not be true yet.
              With every session pinned, the Log is not left a heading over nothing. */}
          {!standsIn && logged.length === 0 && (rows.length > 0 || state === 'fresh') && (
            <p className="whitespace-nowrap px-2 py-1 text-sm text-muted-foreground">{rows.length > 0 ? 'No other sessions.' : 'No sessions yet.'}</p>
          )}
        </SidebarGroupContent>
      </SidebarGroup>
      {menu && menuRow && (
        <SessionRowMenu
          key={sessionKey(menuRow.projectId, menuRow.session.id)}
          projectId={menuRow.projectId}
          sessionId={menuRow.session.id}
          live={menuRow.session.status === 'running'}
          inFolder={menuRow.session.inFolder === true}
          name={sessionLabel(menuRow.session)?.trim() || menuRow.session.id}
          onDeleted={() => deleted(menuRow.projectId, menuRow.session.id)}
          at={menu.at}
          open={menu.open}
          opened={menu.opened}
          onOpenChange={open => setMenu(was => was && { ...was, open })}
          returnTo={() => list.current?.querySelector<HTMLElement>(`[data-row-menu="${menuRow.session.id}"]`) ?? null}
        />
      )}
    </div>
  )
}

/**
 * A part's label, which sticks at the top of the sidebar's scroll while its rows pass: "Pinned"
 * first, then "Log" takes its place. While it is held, a strip under it fades the rows going
 * up beneath; at rest there is none, so it never dims the first row.
 */
function RailLabel({ part, stuck, children }: { /** Which part it names: it moves with its rows as one travels between the parts. */ part: string; stuck: boolean; children: ReactNode }) {
  return (
    <div data-glide={`label:${part}`} data-glide-part={part} className="sticky top-0 z-10">
      <SidebarGroupLabel className="rounded-none bg-sidebar px-2">{children}</SidebarGroupLabel>
      {/* Absolute (hanging just below the label) so it does not push the first row down. */}
      <div aria-hidden data-stuck={stuck || undefined} className={cn('pointer-events-none absolute inset-x-0 top-full h-4 bg-gradient-to-b from-sidebar to-transparent transition-opacity', stuck ? 'opacity-100' : 'opacity-0')} />
    </div>
  )
}

/**
 * The button beside "Log", the list's one menu (his pick, after Claude Code's own beside its
 * "Recents"): its order, what its rows show beside a name and its age, and what it is cut by, each
 * kept in the person's preferences. By the last prompt and in one list unless
 * picked otherwise; a row is its name and its age until more is asked for.
 */
function LogViewMenu({ order, show, group, byProject }: { order: RecentsSort; show: Showing; group: RecentsGroup; /** The list is of several projects: it can be cut by them. */ byProject: boolean }) {
  // A list ordered by name has no days to cut it by, and one project's list no projects.
  const offered = (Object.keys(RECENTS_GROUP_LABELS) as RecentsGroup[]).filter(pick => pick !== 'project' || byProject)
  const marked = (on: boolean) => <Check className={cn('ml-auto size-4 shrink-0', on ? 'opacity-100' : 'opacity-0')} aria-hidden />
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              type="button"
              aria-label="Sort and view"
              // A ghost press of 24 (a finger's 48 on a phone), its glyph on the rows' right edge.
              className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'relative -mr-1 ml-auto size-6 text-muted-foreground max-md:after:absolute max-md:after:-inset-3')}
            />
          }
        >
          <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden />
        </TooltipTrigger>
        <TooltipContent>Sort and view</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="font-normal">Sort by</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={order} onValueChange={(pick: RecentsSort) => updatePreferences({ recentsSort: pick })}>
            {(Object.keys(RECENTS_SORT_LABELS) as RecentsSort[]).map(pick => (
              <DropdownMenuRadioItem key={pick} value={pick} closeOnClick={false}>
                {RECENTS_SORT_LABELS[pick]}
                {marked(pick === order)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className="font-normal">Show</DropdownMenuLabel>
          <DropdownMenuCheckboxItem checked={show.person} onCheckedChange={(on: boolean) => updatePreferences({ recentsPerson: on })}>
            Who started it
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={show.agent} onCheckedChange={(on: boolean) => updatePreferences({ recentsAgent: on })}>
            Agent provider
          </DropdownMenuCheckboxItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className="font-normal">Group by</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={group} onValueChange={(pick: RecentsGroup) => updatePreferences({ recentsGroup: pick })}>
            {offered.map(pick => (
              <DropdownMenuRadioItem key={pick} value={pick} closeOnClick={false} disabled={pick === 'day' && order === 'name'}>
                {RECENTS_GROUP_LABELS[pick]}
                {marked(pick === group)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
