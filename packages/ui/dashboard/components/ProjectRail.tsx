import type { ReactNode } from 'react'
import { Settings } from 'lucide-react'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { inPlace } from '../lib/in-place.js'
import { cn } from '../lib/utils.js'
import { Logo } from './Logo.js'
import { PersonMenu } from './PersonMenu.js'
import { SidebarProject } from './SidebarProject.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { ScrollArea } from './ui/scroll-area.js'

// The projects' rail (Suleiman and Rom, 2026-11-27: "projects like Discord's servers"): the
// sidebar's first column, a press per project. Home, the OpenAgent mark, is every project: the
// Overview and the sessions with no project, as Discord's Direct Messages are. A project's press
// shows that project on every page, its sessions in the column beside the rail. Under the
// projects, "Add a project" (the projects module's, `sidebar.project`); at the foot, Settings and
// the person's menu.

/** How many items wait on the person in each project: a session with no project that has a copy of one waits in it too. */
export function waitingByProject(waiting: readonly Waiting[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of waiting) {
    for (const id of new Set([item.projectId, ...(item.under ?? [])])) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** A project's mark: its picture, or the first two letters of its name on its colour. */
export function railLetters(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const letters = words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? name).slice(0, 2)
  return letters.toUpperCase()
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
  onSettings,
}: {
  projects: readonly ProjectSummary[]
  /** The project every page shows, or null on Home. */
  scope: string | null
  /** The address names a project that is not read yet: no press is lit. */
  pending: boolean
  /** Everything that waits on the person, every project's. */
  waiting: readonly Waiting[]
  /** An agent is working somewhere: the mark moves. */
  working: boolean
  /** The projects an agent is working in now. */
  workingIn: ReadonlySet<string>
  homeHref: string
  onHome: () => void
  projectHref: (projectId: string) => string
  onProject: (projectId: string) => void
  onSettings: (entry?: string) => void
}) {
  const label = useProjectLabel()
  const counts = waitingByProject(waiting)
  return (
    <nav aria-label="Projects" className="flex h-full w-16 shrink-0 flex-col items-center border-r border-sidebar-border bg-background/40 dark:bg-black/20">
      <ScrollArea quiet className="min-h-0 w-full flex-1">
        <div className="flex flex-col items-center gap-2 pt-3 pb-2">
          <RailPress label="Home: every project" lit={!pending && scope === null} href={homeHref} onClick={onHome}>
            <span className="flex size-11 items-center justify-center rounded-2xl bg-muted transition-[border-radius] group-hover/press:rounded-xl group-data-[lit]/press:rounded-xl">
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
                lit={!pending && scope === project.id}
                dot={workingIn.has(project.id)}
                href={projectHref(project.id)}
                onClick={() => onProject(project.id)}
              >
                <span className="flex size-11 items-center justify-center rounded-2xl bg-muted text-[13px] font-semibold text-foreground transition-[border-radius] group-hover/press:rounded-xl group-data-[lit]/press:rounded-xl group-data-[lit]/press:bg-primary group-data-[lit]/press:text-primary-foreground">
                  {railLetters(name)}
                </span>
                {project.errors?.some(error => !error.fixed) && <span aria-hidden className="absolute top-0 right-0.5 size-2.5 rounded-full border-2 border-sidebar bg-danger" />}
                {count > 0 && (
                  <span aria-hidden className="absolute -right-1 -bottom-1 flex h-5 min-w-5 items-center justify-center rounded-full border-[3px] border-sidebar bg-warning px-1 text-[10px] leading-none font-bold text-background tabular-nums">
                    {count > 99 ? '99+' : count}
                  </span>
                )}
              </RailPress>
            )
          })}
          <SidebarProject onAdded={onProject} />
        </div>
      </ScrollArea>
      <div className="flex flex-col items-center gap-1 pt-2 pb-3">
        <Tooltip>
          <TooltipTrigger
            render={
              <button type="button" aria-label="Settings" onClick={() => onSettings()} className="focus-ring flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/6 hover:text-foreground">
                <Settings className="size-5" aria-hidden />
              </button>
            }
          />
          <TooltipContent side="right">Settings</TooltipContent>
        </Tooltip>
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
            className="group/press focus-ring relative flex w-full justify-center rounded-2xl outline-none"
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
