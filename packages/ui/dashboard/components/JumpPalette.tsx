import { useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { Blocks, Folder, LayoutDashboard, Search, X } from 'lucide-react'
import type { AgentMeta, FoundAgent, ProjectSummary, Waiting } from '../../src/index.js'
import { useMountedModules } from '../lib/use-modules.js'
import { moduleHost } from '../module/index.js'
import { HostServicesContext, INERT_HOST_SERVICES } from '../lib/host-services.js'
import { onAllAgents } from '../rpc/reads.js'
import type { Route } from '../lib/route.js'
import { foundParts, jumpGroups, type JumpRow } from '../lib/jump.js'
import { agentLabel } from '../lib/agent-label.js'
import { inPlace } from '../lib/in-place.js'
import { pressed, shortcutKeys, useShortcut } from '../lib/shortcut.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { cn } from '../lib/utils.js'
import { RunMark } from './RunMark.js'
import { waitingTone } from './WaitingList.js'
import { runState } from '../lib/run-words.js'
import { KeyCaps } from './ShortcutList.js'
import { BACKDROP_CLASS } from './ui/dialog.js'
import { buttonVariants } from './ui/button.js'
import { Facts } from './ui/panel.js'

// The jump: ⌘K or Ctrl+K from anywhere, a few letters, and Enter is on the run, the page or the
// project meant. What this page has read already is searched in the frame of the key; every run
// of every project is read as it opens, and what that read adds comes in under what is shown, so
// no row moves under a press. It only goes somewhere: each row is a link with its address.

/** A place to jump to, with where it takes the page. */
interface Place extends JumpRow {
  /** Before the name, in a 16 square: a run's state, a page's icon, a project's folder. */
  mark: ReactNode
  /** Quieter, at the right: the project, what the run waits on, its pull request. */
  meta?: (string | undefined)[]
  to: Route
}

/** A page's or a project's icon, as the sidebar draws it, in a row's mark. */
const iconMark = (Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>): ReactNode => <Icon className="size-4 text-muted-foreground" aria-hidden />

/** Where the runs last opened are kept, newest first, in this browser. */
const OPENED_KEY = 'oa.jump-opened'
const OPENED_KEPT = 20

function readOpened(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(OPENED_KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((key): key is string => typeof key === 'string') : []
  } catch {
    return []
  }
}

function keepOpened(key: string): void {
  try {
    localStorage.setItem(OPENED_KEY, JSON.stringify([key, ...readOpened().filter(kept => kept !== key)].slice(0, OPENED_KEPT)))
  } catch {
    // A browser that keeps nothing lists the newest runs as the recent ones.
  }
}

/** Who opens the jump when its button is pressed: the one mounted. */
const openers = new Set<() => void>()

/** Opens the jump, as ⌘K or Ctrl+K does. */
export function openJump(): void {
  for (const open of openers) open()
}

const runKey = (projectId: string, agentId: string): string => `${projectId}/${agentId}`

/** The runs last opened, and the newest after them, that the jump lists before anything is typed. */
const RECENT_SHOWN = 5

export function JumpPalette({ waiting, runs, pages, projects, scope, here, hrefOf, go }: {
  /** What waits on the person, in its order. */
  waiting: readonly Waiting[]
  /** The runs this page has read: the picked project's and every project's newest, newest first. */
  runs: readonly { projectId: string; projectName: string; agent: AgentMeta }[]
  /** The pages of the dashboard and its modules that the sidebar lists, with the icon it gives each. */
  pages: readonly { segment: string; label: string; icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }> | undefined }[]
  projects: readonly ProjectSummary[]
  /** The project picked in the sidebar, or none. */
  scope: string | null
  /** The run on the page now. */
  here: { projectId: string | null; agentId: string | null }
  hrefOf: (to: Route) => string
  go: (to: Route) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  useShortcut('jump', () => setOpen(true))
  useEffect(() => {
    const show = () => setOpen(true)
    openers.add(show)
    return () => void openers.delete(show)
  }, [])

  const hereKey = here.projectId !== null && here.agentId !== null ? runKey(here.projectId, here.agentId) : null
  useEffect(() => {
    if (hereKey !== null) keepOpened(hereKey)
  }, [hereKey])

  // Every run of every project, read at each opening; the last read is kept for the next.
  // `before`: the runs the read before it had, which stay among the rest when it comes.
  const [read, setRead] = useState<{ runs: FoundAgent[]; for: string; before: ReadonlySet<string> } | null>(null)
  const typed = useRef(query)
  typed.current = query
  useEffect(() => {
    if (!open) return
    let shown = true
    onAllAgents().then(
      all => shown && setRead(last => ({ runs: all, for: typed.current, before: new Set(last?.runs.map(run => runKey(run.projectId, run.agent.id))) })),
      () => {},
    )
    return () => {
      shown = false
    }
  }, [open])

  // What the modules find besides (`jump.places`: a project's tickets), read at each opening, in
  // the picked project or every project each module is on in.
  const services = useContext(HostServicesContext) ?? INERT_HOST_SERVICES
  const mounted = useMountedModules()
  const finders = mounted.options['jump.places']
  const [found, setFound] = useState<{ label: string; places: Place[] }[]>([])
  useEffect(() => {
    if (!open) return
    let shown = true
    void Promise.all(
      finders.map(async finder => {
        const inProjects = scope !== null ? (finder.projects.includes(scope) ? [scope] : []) : finder.projects
        if (inProjects.length === 0) return { label: finder.label, places: [] }
        // Marked as the sidebar marks the module's page.
        const icon = mounted.views['app.page'].find(view => view.package === finder.package)?.icon ?? Blocks
        const places = await finder.list(moduleHost({ ...services, package: finder.package }), inProjects).catch(() => [])
        return {
          label: finder.label,
          places: places.map((place): Place => ({
            key: `${finder.package}:${place.projectId}:${place.id}`,
            mark: iconMark(icon),
            name: place.name,
            ...(place.also !== undefined ? { also: place.also } : {}),
            meta: [scope === null ? label(place.projectId, projects.find(project => project.id === place.projectId)?.name ?? '') : undefined],
            to: { projectId: null, agentId: null, page: place.page, ...(place.path?.length ? { pagePath: place.path } : {}), scope: place.projectId },
          })),
        }
      }),
    ).then(read => shown && setFound(read))
    return () => {
      shown = false
    }
    // `label` and `projects` name what is read; a new read is for a new opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, finders, scope, services, mounted.views])

  const label = useProjectLabel()
  const runPlace = (projectId: string, projectName: string, agent: FoundAgent['agent']): Place => {
    const pr = agent.pr && `#${agent.pr.number}`
    return {
      key: runKey(projectId, agent.id),
      mark: <RunMark status={agent.status} />,
      name: agentLabel(agent),
      // Found by what it was started with too: the words of its first prompt.
      also: [agent.branch, pr, agent.prTitle, agent.intent].filter((text): text is string => text !== undefined),
      meta: [scope === null && projectName ? label(projectId, projectName) : undefined, pr],
      to: { projectId, agentId: agent.id },
    }
  }

  const groups = useMemo(() => {
    if (!open) return []
    const pageRuns = runs.map(run => runPlace(run.projectId, run.projectName, run.agent))
    const known = new Map(pageRuns.map(place => [place.key, place]))
    const waitingRows = waiting.flatMap((item): Place[] => {
      if (item.run === undefined) return []
      const key = runKey(item.projectId, item.run)
      return [{
        key,
        // Drawn as the sidebar's "Waiting on you" draws it: in the colour of what it needs.
        mark: <RunMark status={runState({ status: 'waiting' }, item).state} className={waitingTone(item)} />,
        name: item.title ?? item.words,
        // Found by what the run's own row is found by (its branch, its request), and by what waits.
        also: [...(known.get(key)?.also ?? []), ...(item.detail !== undefined ? [item.detail] : [])],
        meta: [scope === null ? label(item.projectId, item.projectName) : undefined, item.words],
        to: { projectId: item.projectId, agentId: item.run },
      }]
    })
    const opened = readOpened().flatMap(key => known.get(key) ?? [])
    // Not the run on the page, nor one listed as waiting.
    const taken = new Set([hereKey, ...waitingRows.map(place => place.key)])
    const recent = [...new Map([...opened, ...pageRuns].filter(place => !taken.has(place.key)).map(place => [place.key, place])).values()].slice(0, RECENT_SHOWN)
    const pageRows: Place[] = [{ segment: '', label: 'Overview', icon: LayoutDashboard }, ...pages].map(page => ({
      key: `page:${page.segment}`,
      mark: iconMark(page.icon ?? Blocks),
      name: page.label,
      to: page.segment ? { projectId: null, agentId: null, page: page.segment } : { projectId: null, agentId: null },
    }))
    const projectRows: Place[] = projects
      .filter(project => project.id !== scope)
      .map(project => ({ key: `project:${project.id}`, mark: iconMark(Folder), name: label(project.id, project.name), to: { projectId: project.id, agentId: null } }))
    const readRows = (read?.runs ?? []).filter(run => scope === null || run.projectId === scope).map(run => runPlace(run.projectId, run.projectName, run.agent))
    // What the read added while this was typed comes under what was shown; typed after it came, it is among the rest.
    const cameNow = read !== null && read.for === query
    const added = new Set(cameNow ? readRows.filter(place => !read.before.has(place.key)) : [])
    return jumpGroups<Place>(
      [
        { label: 'Waiting on you', rows: waitingRows, limit: 5 },
        { label: 'Recent', rows: recent, limit: RECENT_SHOWN },
        { label: 'Pages', rows: pageRows, limit: 10 },
        { label: 'Projects', rows: projectRows, limit: 8 },
        { label: 'Sessions', rows: [...pageRuns, ...readRows.filter(place => !added.has(place))], later: [...added], limit: 20, typedOnly: true },
        ...found.map(module => ({ label: module.label, rows: module.places, limit: 10, typedOnly: true })),
      ],
      query,
    )
    // The places are drawn from what the props say; `label` and `runPlace` read them too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, read, runs, waiting, pages, projects, scope, hereKey, found])
  const count = groups.reduce((sum, group) => sum + group.items.length, 0)

  // A pick lands on its page, which puts the focus where it puts it; closed without one, the focus is back where it was.
  const picked = useRef(false)
  const marked = useRef<Place | undefined>(undefined)
  const close = (next: boolean) => {
    setOpen(next)
    if (next) return
    setQuery('')
  }
  const pick = (place: Place) => {
    picked.current = true
    close(false)
    go(place.to)
  }
  const input = useRef<HTMLInputElement>(null)

  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={next => {
        if (next) picked.current = false
        close(next)
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={BACKDROP_CLASS} />
        <BaseDialog.Popup
          data-overlay="dialog"
          aria-label="Jump to"
          initialFocus={input}
          finalFocus={() => !picked.current}
          className={cn(
            'jump-popup fixed z-50 flex flex-col overflow-hidden border border-hairline bg-card text-card-foreground shadow-lg outline-none',
            'md:top-24 md:left-1/2 md:w-[min(36rem,calc(100vw-2rem))] md:-translate-x-1/2 md:rounded-lg',
            'max-md:inset-x-2 max-md:top-2 max-md:rounded-lg',
            // Where no foot is drawn (a phone, a touch screen), the list ends 16 over the box's edge, as it starts under the field.
            'max-md:pb-4 pointer-coarse:pb-4',
            'origin-top transition-[opacity,scale] duration-180 data-[ending-style]:duration-120 data-[starting-style]:scale-97 data-[starting-style]:opacity-0 data-[ending-style]:scale-97 data-[ending-style]:opacity-0',
          )}
        >
          <Autocomplete.Root
            inline
            open
            mode="none"
            items={groups}
            value={query}
            onValueChange={setQuery}
            autoHighlight="always"
            itemToStringValue={(place: Place) => place.name}
            onItemHighlighted={(place: Place | undefined) => {
              marked.current = place
            }}
          >
            {/* The field's words 16 in and 16 over and under, its glyph on the rows' marks' edge, 12 before the words as before a row's name. */}
            <div className="flex h-13 shrink-0 items-center gap-3 border-b border-hairline px-4">
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <Autocomplete.Input
                ref={input}
                // The caret is in the field as it is drawn: Base UI's `initialFocus` moves it a frame later, and a
                // letter typed in that frame went to the box behind, which kept it and grew its send under the jump.
                autoFocus
                aria-label="Jump to"
                placeholder="Jump to a session, a project or a page"
                className="h-5 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint-foreground max-md:text-base"
                onKeyDown={event => {
                  const place = marked.current
                  // Base UI leaves a key held with ⌘ or Ctrl to the page.
                  if (!place || !pressed(event, 'newTab')) return
                  window.open(hrefOf(place.to), '_blank', 'noopener')
                }}
              />
              {/* Where the foot that says the keys is not drawn, a close to touch, pulled out by its own padding so its glyph ends on the inset. */}
              <BaseDialog.Close
                aria-label="Close"
                className={cn(buttonVariants({ variant: 'ghost', size: 'icon-bar' }), '-mr-1.5 hidden text-muted-foreground hover:text-foreground max-md:inline-flex pointer-coarse:inline-flex')}
              >
                <X className="size-4" aria-hidden />
              </BaseDialog.Close>
            </div>
            {/* What a screen reader hears of the list; with nothing in it, the empty line says so. */}
            <Autocomplete.Status className="sr-only">{count === 0 ? '' : count === 1 ? '1 place' : `${count} places`}</Autocomplete.Status>
            {/* One height whatever it holds: the box keeps its size and its foot its place as a person types. */}
            {/* The rows' fill 8 in from the box's edges, their marks and the groups' names 16 in, as the field's glyph. */}
            <Autocomplete.List className="jump-list h-[min(26rem,60dvh)] scroll-py-2 overflow-y-auto overscroll-contain p-2 empty:hidden">
              {(group: (typeof groups)[number]) => (
                <Autocomplete.Group key={group.label} items={group.items} className="not-last:pb-2">
                  <Autocomplete.GroupLabel className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">{group.label}</Autocomplete.GroupLabel>
                  <Autocomplete.Collection>
                    {(place: Place) => (
                      <Autocomplete.Item
                        key={place.key}
                        value={place}
                        render={<a href={hrefOf(place.to)} onClick={inPlace(() => pick(place))} />}
                        // A name too long for one line goes on to a second: 36 high with one line, 56 with two; on a phone 44 and 64.
                        className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 text-sm outline-none select-none max-md:py-3 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                      >
                        {/* The mark and the facts on the name's first line. */}
                        <span aria-hidden className="flex h-5 w-4 shrink-0 items-center justify-center">
                          {place.mark}
                        </span>
                        {/* What was typed stands out in the name, so a person sees why the row is there. */}
                        <span data-name className="min-w-0 flex-1 line-clamp-2">
                          {foundParts(place.name, query).map((part, index) => (part.found ? <strong key={index} className="font-semibold">{part.text}</strong> : part.text))}
                        </span>
                        {place.meta?.some(Boolean) && <Facts oneLine facts={place.meta} className="max-w-[45%] shrink-0 text-xs leading-5 text-muted-foreground" />}
                      </Autocomplete.Item>
                    )}
                  </Autocomplete.Collection>
                  {group.more > 0 && <p className="flex h-8 items-center px-2 text-xs text-muted-foreground">{group.more} more: keep typing</p>}
                </Autocomplete.Group>
              )}
            </Autocomplete.List>
            {/* Where no foot is drawn, over the list's last 32 above the box's 16: what goes on under it fades out, so the list says it goes on. */}
            <div aria-hidden className="jump-fade pointer-events-none absolute inset-x-0 bottom-4 hidden h-8 bg-gradient-to-t from-card to-transparent max-md:block pointer-coarse:block" />
            {/* On the rows' edge, where the first row's mark would be. */}
            <Autocomplete.Empty className="flex h-[min(26rem,60dvh)] items-start px-4 py-3 text-sm text-muted-foreground empty:hidden">Nothing matches “{query}”</Autocomplete.Empty>
            {/* Its keys 16 in from the band's every edge, as the field is in the band at the top. */}
            <div className="flex h-13 shrink-0 items-center gap-4 border-t border-hairline px-4 text-xs text-muted-foreground max-md:hidden pointer-coarse:hidden">
              <span className="flex items-center gap-1.5">
                <KeyCaps keys={['Enter']} /> Go
              </span>
              <span className="flex items-center gap-1.5">
                <KeyCaps keys={shortcutKeys('newTab')} /> New tab
              </span>
              <span className="flex items-center gap-1.5">
                <KeyCaps keys={['Esc']} /> Close
              </span>
            </div>
          </Autocomplete.Root>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}
