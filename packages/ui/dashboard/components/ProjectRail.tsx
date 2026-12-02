import type { ReactNode } from 'react'
import { Blocks, Search, Settings } from 'lucide-react'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { inPlace } from '../lib/in-place.js'
import { cn } from '../lib/utils.js'
import { Logo } from './Logo.js'
import { PersonMenu } from './PersonMenu.js'
import { openJump } from './JumpPalette.js'
import { shortcut } from '../lib/shortcut.js'
import { PROJECT_SETTINGS, type UiIcon } from '../module/index.js'
import { ProjectMark } from './ProjectMark.js'
import { SidebarProject } from './SidebarProject.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { ScrollArea } from './ui/scroll-area.js'

// The projects' rail (Suleiman and Rom, 2026-11-27: "projects like Discord's servers"): the
// sidebar's first column, a press per project. Home, the OpenAgent mark, is every project: the
// Overview and the sessions with no project, as Discord's Direct Messages are: OpenAgent's mark,
// which moves while an agent works (his pick, 11-28, over Rom's house). A project's press shows that project on every page, its sessions in
// the column beside the rail. Under the projects, "Add a project" (the projects module's,
// `sidebar.project`); at the foot, the modules' pages that are about OpenAgent (`rail`: Discover),
// Search, Settings (the one press) and the person's menu. The bar on the left is a picked project's
// alone (his ask, 12-01): a foot's press whose page is shown is only filled.

/** How many items wait on the person in each project: a session with no project that has a copy of one waits in it too. */
export function waitingByProject(waiting: readonly Waiting[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of waiting) {
    for (const id of new Set([item.projectId, ...(item.under ?? [])])) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** A module's page as the sidebar, the rail, the bar of pages and the jump list draw it: by its address word. */
export interface PageEntry {
  segment: string
  label: string
  icon?: UiIcon
}

export function ProjectRail({
  projects,
  scope,
  pending,
  waiting,
  working,
  workingIn,
  homeHref,
  onHome,
  projectHref,
  onProject,
  pages = [],
  activePage = null,
  pageHref = segment => `/${segment}`,
  onPage = () => {},
  onSettings,
  settingsShown = false,
}: {
  projects: readonly ProjectSummary[]
  /** The project every page shows, or null on Home. */
  scope: string | null
  /** The address names a project that is not read yet: no press is lit. */
  pending: boolean
  /** Everything that waits on the person, every project's. */
  waiting: readonly Waiting[]
  /** An agent is working somewhere: Home's mark moves. */
  working: boolean
  /** The projects an agent is working in now. */
  workingIn: ReadonlySet<string>
  homeHref: string
  onHome: () => void
  projectHref: (projectId: string) => string
  onProject: (projectId: string) => void
  /** The modules' pages whose press is here, at the foot. */
  pages?: readonly PageEntry[]
  /** The module page that is the current view, by its segment, or null. */
  activePage?: string | null
  pageHref?: (segment: string) => string
  onPage?: (segment: string) => void
  /** Open Settings: on a project's pages, at that project's own. */
  onSettings: (entry?: string) => void
  /** Settings is the page shown: its press is lit, and no project's, as a foot's page's is. */
  settingsShown?: boolean
}) {
  const label = useProjectLabel()
  const counts = waitingByProject(waiting)
  // One of the foot's pages is shown, or Settings: they are no project's, so no project is lit.
  const footShown = settingsShown || pages.some(page => page.segment === activePage)
  return (
    <nav aria-label="Projects" className="flex h-full w-16 shrink-0 flex-col items-center border-r border-sidebar-border bg-background/40 dark:bg-black/20">
      <ScrollArea quiet className="min-h-0 w-full flex-1">
        <div className="flex flex-col items-center gap-2 pt-3 pb-2">
          <RailPress label="Home: every project" lit={!pending && !footShown && scope === null} href={homeHref} onClick={onHome}>
            <span className="flex size-11 items-center justify-center rounded-lg bg-muted">
              <Logo className="h-6 w-auto" working={working} />
            </span>
          </RailPress>
          <span aria-hidden className="my-0.5 h-0.5 w-7 rounded-full bg-sidebar-border" />
          {projects.map(project => {
            const name = label(project.id, project.name)
            const count = counts.get(project.id) ?? 0
            return (
              <RailPress
                key={project.id}
                label={`${name}${count > 0 ? `, ${count} waiting on you` : ''}${workingIn.has(project.id) ? ', an agent is working' : ''}`}
                lit={!pending && !footShown && scope === project.id}
                dot={workingIn.has(project.id)}
                href={projectHref(project.id)}
                onClick={() => onProject(project.id)}
              >
                {/* Its picture, or its letters on its colour (Settings › Project › General). */}
                <ProjectMark project={{ ...project, name }} className="size-11 rounded-lg text-sm" />
                {project.errors?.some(error => !error.fixed) && <span aria-hidden className="absolute top-0 right-0.5 size-2.5 rounded-full border-2 border-sidebar bg-danger" />}
                {count > 0 && (
                  <span aria-hidden className="absolute -right-1 -bottom-1 flex h-5 min-w-5 items-center justify-center rounded-full border-[3px] border-sidebar bg-warning px-1 text-xs leading-none font-bold text-background tabular-nums">
                    {count > 99 ? '99+' : count}
                  </span>
                )}
              </RailPress>
            )
          })}
          <SidebarProject onAdded={onProject} />
        </div>
      </ScrollArea>
      {/* The pages' presses first, so one that comes in moves no other. Search and Settings over the person, as Rom drew them (11-27): the one Settings press. */}
      <div className="flex flex-col items-center gap-1 pt-2 pb-3">
        {pages.map(({ segment, label: name, icon: Icon = Blocks }) => (
          <FootPress key={segment} label={name} name={name} lit={!settingsShown && activePage === segment} href={pageHref(segment)} onClick={() => onPage(segment)}>
            <Icon className="size-5" aria-hidden />
          </FootPress>
        ))}
        <FootPress label={`Search (${shortcut('K')})`} name="Search" onClick={openJump}>
          <Search className="size-5" aria-hidden />
        </FootPress>
        <FootPress label="Settings" name="Settings" lit={settingsShown} onClick={() => onSettings(scope !== null ? PROJECT_SETTINGS : undefined)}>
          <Settings className="size-5" aria-hidden />
        </FootPress>
        <PersonMenu compact onSettings={onSettings} />
      </div>
    </nav>
  )
}

/** One press of the rail: a link, lit as Discord lights a server, a bar on its left. */
function RailPress({ label, lit, dot = false, href, onClick, children }: { label: string; lit: boolean; /** Something goes on there: a short bar on its left while it is not lit. */ dot?: boolean; href: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <a
            href={href}
            aria-label={label}
            {...(lit ? { 'aria-current': 'page' as const, 'data-lit': '' } : {})}
            onClick={inPlace(onClick)}
            className="group/press focus-ring relative flex w-full justify-center rounded-lg outline-none"
          >
            <span
              aria-hidden
              className={cn(
                'absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full bg-foreground transition-[height,opacity]',
                lit ? 'h-10 opacity-100' : dot ? 'h-2 opacity-100 group-hover/press:h-5' : 'h-2 opacity-0 group-hover/press:h-5 group-hover/press:opacity-100',
              )}
            />
            <span className="relative">{children}</span>
          </a>
        }
      />
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

/** A press at the rail's foot: an icon, named to a screen reader and in its tip; with `href`, a link. Its page shown, it is filled, with no bar: the bar is a picked project's. */
function FootPress({ label, name, lit = false, href, onClick, children }: { label: string; name: string; lit?: boolean; href?: string; onClick: () => void; children: ReactNode }) {
  const press = {
    'aria-label': name,
    ...(lit ? { 'aria-current': 'page' as const } : {}),
    // As wide as the rail, as a project's press: the square in its middle.
    className: 'group/press focus-ring flex w-full justify-center rounded-lg outline-none',
    children: <span className={cn('flex size-11 items-center justify-center rounded-lg transition-colors', lit ? 'bg-foreground/8 text-foreground' : 'text-muted-foreground group-hover/press:bg-foreground/6 group-hover/press:text-foreground')}>{children}</span>,
  }
  return (
    <Tooltip>
      <TooltipTrigger render={href !== undefined ? <a {...press} href={href} onClick={inPlace(onClick)} /> : <button {...press} type="button" onClick={onClick} />} />
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}
