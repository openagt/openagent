import { useCallback, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react'
import { House, Search, Settings } from 'lucide-react'
import type { ActiveAgent, ProjectSummary, Waiting } from '../../src/index.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { inPlace } from '../lib/in-place.js'
import { useSettingsHref } from '../lib/host-services.js'
import { cn } from '../lib/utils.js'
import { PersonMenu } from './PersonMenu.js'
import { openJump } from './JumpPalette.js'
import { shortcut } from '../lib/shortcut.js'
import { PROJECT_SETTINGS } from '../module/index.js'
import { ProjectMark } from './ProjectMark.js'
import { SidebarProject } from './SidebarProject.js'
import { RailTip } from './RailTip.js'
import { ModuleSlot } from './ModulePageView.js'
import { useViewsAt } from './Places.js'
import type { MountedView } from '../lib/use-modules.js'
import { UpdateMark, UpdateTip } from './UpdateMark.js'
import { noticeMark, noticeWords, useUpdateNotice } from '../lib/update-notice.js'
import { CountBubble } from './ui/count-bubble.js'
import { StateCell } from './ui/state.js'
import { ScrollArea } from './ui/scroll-area.js'

// The projects' rail (Suleiman and Rom, 2026-11-27: "projects like Discord's servers"): the
// sidebar's first column, a press per project. Home, a house (Rom's, agreed 12-02), is every project:
// the Overview and the sessions with no project, as Discord's Direct Messages are; its press opens
// the Overview, `/`, from any page (his #2506). A project's press shows that project on every page, its sessions in the column
// beside the rail. Over the projects, under Home's line, "Add a project" (the projects module's,
// `sidebar.project`; at their top, Rom's #3010, where it stays however many there are); at the foot,
// the presses modules put there (`rail.press`: a report of a bug, #2768), Search, Settings (the one
// press) and the person's menu. The bar on the left is a picked project's or Home's alone (his ask,
// 12-01): Settings shown, its press is only filled.
// With the sidebar hidden the rail stays, and the pointer on Home or a project brings that one's
// column out over the page (his idea, 12-02, pick A), and on the gear Settings' list: then its presses
// have no tooltips, which would only cover the column, whose head already names what the press is.
// Every update is the gear's (Rom asked for it out of the chat; D2, Suleiman's pick; `lib/update-notice.ts`):
// a blue badge with an up arrow, bobbing, while one goes (OpenAgent starting again into its update, a
// coding agent's installing); a still blue dot while one is out, or OpenAgent's is not seen yet.

/** How many items wait on the person in each project: a session with no project that has a copy of one waits in it too. */
export function waitingByProject(waiting: readonly Waiting[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of waiting) {
    for (const id of new Set([item.projectId, ...(item.under ?? [])])) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** The projects an agent is at work in now: a session with no project that has a copy of one is at work in it too, as its list says. */
export function workingInProjects(active: readonly ActiveAgent[]): Set<string> {
  return new Set(active.flatMap(agent => [agent.projectId, ...(agent.under ?? []).map(project => project.id)]))
}

export function ProjectRail({
  projects,
  scope,
  pending,
  waiting,
  workingIn,
  homeHref,
  onHome,
  projectHref,
  onProject,
  onAdded,
  onSettings,
  settingsShown = false,
  tips = true,
  onPoint,
  onPointSettings,
}: {
  projects: readonly ProjectSummary[]
  /** The project every page shows, or null on Home. */
  scope: string | null
  /** The address names a project that is not read yet: no press is lit. */
  pending: boolean
  /** Everything that waits on the person, every project's. */
  waiting: readonly Waiting[]
  /** The projects an agent is working in now. */
  workingIn: ReadonlySet<string>
  homeHref: string
  onHome: () => void
  projectHref: (projectId: string) => string
  onProject: (projectId: string) => void
  /** A project was added by the rail's "Add a project": show its own page (#3086). */
  onAdded: (projectId: string) => void
  /** Open Settings: on a project's pages, at that project's own. */
  onSettings: (entry?: string, item?: string) => void
  /** Settings is the page shown: its press is lit, and no project's. */
  settingsShown?: boolean
  /** Its presses say what they are in a tooltip: not while a column is out over the page beside them. */
  tips?: boolean
  /** The pointer came onto Home's press (null) or a project's. */
  onPoint?: (scope: string | null) => void
  /** The pointer came onto the Settings press. */
  onPointSettings?: () => void
}) {
  const label = useProjectLabel()
  const update = useUpdateNotice()
  const updateWords = noticeWords(update)
  const mark = noticeMark(update)
  const counts = waitingByProject(waiting)
  const presses = useViewsAt('rail.press', undefined)
  const settingsHref = useSettingsHref()
  return (
    <nav aria-label="Projects" className="flex h-full w-16 shrink-0 flex-col items-center border-r border-sidebar-border">
      {/* While more projects are below, the last in view fades out above the foot, as Settings does above its own: a square cut by a straight line looked broken (Rom's #3066). */}
      <ScrollArea quiet className="min-h-0 w-full flex-1 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-8 after:bg-gradient-to-t after:from-sidebar after:opacity-0 data-[overflow-y-end]:after:opacity-100">
        <div className="flex flex-col items-center gap-2 pt-3 pb-2">
          <RailPress label="Home: every project" name="Home" lit={!pending && !settingsShown && scope === null} href={homeHref} onClick={onHome} tip={tips} onPoint={onPoint && (() => onPoint(null))}>
            <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-foreground">
              <House className="size-5" aria-hidden />
            </span>
          </RailPress>
          <span aria-hidden className="my-0.5 h-0.5 w-7 rounded-full bg-sidebar-border" />
          <SidebarProject onAdded={onAdded} />
          {projects.map(project => {
            const name = label(project.id, project.name)
            const count = counts.get(project.id) ?? 0
            return (
              <RailPress
                key={project.id}
                label={`${name}${count > 0 ? `, ${count} waiting on human` : ''}${workingIn.has(project.id) ? ', an agent is working' : ''}`}
                name={name}
                lit={!pending && !settingsShown && scope === project.id}
                href={projectHref(project.id)}
                onClick={() => onProject(project.id)}
                tip={tips}
                onPoint={onPoint && (() => onPoint(project.id))}
              >
                {/* Its picture, or its letters on its colour (Settings › Project › General). */}
                <ProjectMark project={{ ...project, name }} className="size-10 rounded-lg text-sm" />
                {/* Its top corner: a fault to fix (red), else an agent at work there, by the hexagon a working session has in the lists (his pick, 12-02): the bar on the left is only the pointer's and the picked one's. */}
                {project.errors?.some(error => !error.fixed) ? (
                  <span aria-hidden className="absolute top-0 right-0.5 size-2.5 rounded-full border-2 border-sidebar bg-danger" />
                ) : (
                  workingIn.has(project.id) && (
                    <span aria-hidden data-working className="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full bg-sidebar">
                      <StateCell state="working" />
                    </span>
                  )
                )}
                {count > 0 && <CountBubble count={count} className="absolute -right-1 -bottom-1 h-5 min-w-5 border-[3px] border-sidebar" />}
              </RailPress>
            )
          })}
        </div>
      </ScrollArea>
      {/* Search and Settings over the person, as Rom drew them (11-27): the one Settings press. */}
      {/* As wide as the rail, so its presses are, as a project's: their tooltips stand as near their squares (his note, 12-02). */}
      <div className="flex w-full flex-col items-center gap-1 pt-2 pb-3">
        {presses.map(press => (
          <ModulePress key={`${press.package}/${press.id}`} press={press} tip={tips} />
        ))}
        <FootPress label={`Search (${shortcut('K')})`} name="Search" tip={tips} onClick={openJump}>
          <Search className="size-5" aria-hidden />
        </FootPress>
        <FootPress
          label={updateWords !== undefined ? <UpdateTip notice={update} onSettings={entry => onSettings(entry)} /> : 'Settings'}
          name={updateWords !== undefined ? `Settings, ${updateWords}` : 'Settings'}
          lit={settingsShown}
          tip={tips}
          onPoint={onPointSettings}
          href={scope !== null ? settingsHref(PROJECT_SETTINGS, scope) : settingsHref('')}
          onClick={() => (scope !== null ? onSettings(PROJECT_SETTINGS, scope) : onSettings())}
        >
          <Settings className="size-5" aria-hidden />
          {/* On the gear's top right corner, as the picture of a person has its dot. */}
          <UpdateMark mark={mark} className={mark === 'updating' ? 'absolute top-0.5 right-0.5' : 'absolute top-1.5 right-1.5'} />
        </FootPress>
        <PersonMenu />
      </div>
    </nav>
  )
}

/** One press of the rail: a link, lit as Discord lights a server, a bar on its left. */
function RailPress({ label, name, lit, href, onClick, tip, onPoint, children }: { label: string; /** What its tooltip says: the name alone, as Discord's. */ name: string; lit: boolean; href: string; onClick: () => void; tip: boolean; onPoint: (() => void) | undefined; children: ReactNode }) {
  return (
    <Tipped tip={tip} label={name}>
      <a
        href={href}
        aria-label={label}
        {...(lit ? { 'aria-current': 'page' as const, 'data-lit': '' } : {})}
        onClick={inPlace(onClick)}
        onPointerEnter={onPoint}
        data-peeker={onPoint ? '' : undefined}
        className="group/press focus-ring relative flex w-full justify-center rounded-lg outline-none"
      >
        <span
          aria-hidden
          className={cn(
            'absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full bg-foreground transition-[height,opacity]',
            lit ? 'h-10 opacity-100' : 'h-2 opacity-0 group-hover/press:h-5 group-hover/press:opacity-100',
          )}
        />
        <span className="relative">{children}</span>
      </a>
    </Tipped>
  )
}

/**
 * A module's press at the rail's foot (`rail.press`), drawn as the rail's own: pressed, it opens the
 * module's view, which is mounted all along, and lights while that is open.
 */
function ModulePress({ press, tip }: { press: MountedView<'rail.press'>; tip: boolean }) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const onClose = useCallback(() => setOpen(false), [])
  const { View, icon: Icon } = press
  return (
    <>
      <FootPress label={press.label} name={press.label} expanded={open} tip={tip} pressRef={opener} onClick={() => setOpen(was => !was)}>
        <Icon className="size-5" aria-hidden />
      </FootPress>
      <ModuleSlot package={press.package} label={press.label}>
        <View open={open} onClose={onClose} opener={opener} />
      </ModuleSlot>
    </>
  )
}

/**
 * A press at the rail's foot: an icon, named to a screen reader and in its tip. Its page shown, or
 * what it opens (`expanded`), it is filled, with no bar: the bar is a picked project's. Given the
 * address it goes to, it is a link: a Ctrl+click opens that in a new tab.
 */
function FootPress({
  label,
  name,
  lit = false,
  expanded,
  tip,
  pressRef,
  onPoint,
  href,
  onClick,
  children,
}: {
  /** What its tip says. */
  label: ReactNode
  name: string
  lit?: boolean
  /** It opens something, open now or not. */
  expanded?: boolean
  tip: boolean
  pressRef?: RefObject<HTMLButtonElement | null>
  onPoint?: (() => void) | undefined
  /** The address it goes to: it is a link. */
  href?: string
  onClick: () => void
  children: ReactNode
}) {
  const filled = lit || expanded === true
  const press = {
    'aria-label': name,
    ...(lit ? { 'aria-current': 'page' as const } : {}),
    ...(expanded !== undefined ? { 'aria-expanded': expanded } : {}),
    // As wide as the rail, as a project's press: the square in its middle.
    className: 'group/press focus-ring flex w-full justify-center rounded-lg outline-none',
    children: <span className={cn('relative flex size-10 items-center justify-center rounded-lg transition-colors', filled ? 'bg-foreground/8 text-foreground' : 'text-muted-foreground group-hover/press:bg-foreground/6 group-hover/press:text-foreground')}>{children}</span>,
  }
  return (
    <Tipped tip={tip} label={label}>
      {href !== undefined ? (
        <a {...press} href={href} onClick={inPlace(onClick)} onPointerEnter={onPoint} data-peeker={onPoint ? '' : undefined} />
      ) : (
        <button {...press} ref={pressRef} type="button" onClick={onClick} onPointerEnter={onPoint} data-peeker={onPoint ? '' : undefined} />
      )}
    </Tipped>
  )
}

/** A press, with its tooltip on the rail's right, or without one. */
function Tipped({ tip, label, children }: { tip: boolean; label: ReactNode; children: ReactElement }) {
  return tip ? <RailTip label={label}>{children}</RailTip> : children
}
