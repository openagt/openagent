import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Drawer } from '@base-ui/react/drawer'
import { ChevronDown, Settings, Sparkles } from 'lucide-react'
import { SESSIONS_ID } from '../../src/project-address.js'
import { cn } from '../lib/utils.js'
import { useIsMobile } from '../lib/use-mobile.js'
import { useProjects } from '../lib/shell-projects.js'
import { useProjectLabel } from '../lib/project-labels.js'
import type { UiSaidEntry } from '../module/index.js'
import { ComposerControls, useControlsSaid, useViewsAt, type ControlBox } from './Places.js'
import { ProjectMark } from './ProjectMark.js'
import { PackageLogo } from './Logins.js'
import { useMountedModules } from '../lib/use-modules.js'
import { LoadingIcon, type SessionSetup } from './SessionSetup.js'
import { Tooltip, TooltipContent, TooltipTrigger, TooltipsPastBox } from './ui/tooltip.js'
import { MENU_SURFACE_CLASS } from './ui/dropdown-menu.js'
import { BACKDROP_CLASS } from './ui/dialog.js'
import { POPUP_MOTION_CLASS, usePopupPosition } from './ui/popup-placement.js'

// The one button under the message box (Rom's "it's only one button", his pick A, 2026-11-27): it
// says what the next run uses, one icon before each entry so the line reads at a glance (#2501):
// the project with its mark, then the model and its effort after the coding agent's mark, the
// account after a person's, then a gear for the rest (what the agent does when it finishes is a
// set-once pick, said in the menu and on the button's hover, not on its face: #2675), and one press opens one menu with everything a session starts with. On a
// desktop a wide menu of two columns, under the button or over it where the page has no room
// below (a session's box, at the page's foot): at the left where the session works (the projects
// module's list, `composer.control` at `project`), at the right how it works, every pick one
// click, no submenus: first a tinted band with the agent profile (`head`), which every pick
// under it starts from (Rom's pick B, #3108), then one list with no headings (#3111): the agent (`agent`), then the session (the modules' `setup` lines, the
// caller's own, "Runs on", then `context`: the repos and the branch). On a phone the same as a
// sheet from the bottom, the page dimmed behind it: the left column first, then the right.
// Inside a session the project is fixed: the menu is the right column alone, with what a session
// still takes. The modules' lines stay mounted with the menu shut, saying what they pick for the
// button and its hover. A line whose picks are still being read is in its place with a loading icon
// (Rom's pick B, #3147); while the modules themselves are still coming in, which lines there are is
// not known, and one icon stands in for the list.

/** The menu the box's button opens, as a line in it sees it: whether it is open, how to shut it, and where the focus goes back to as it closes, for a dialog it opens to give it back there too. */
export interface BoxMenuState {
  open: boolean
  close: () => void
  /** Where the menu gives the focus back to as it closes: the message box's text, on a phone the button (#2983). */
  back: RefObject<HTMLElement | null>
}

export const BoxMenuContext = createContext<BoxMenuState>({ open: false, close: () => {}, back: { current: null } })

/** The menu a line is drawn in: read again each time it opens, shut once its pick is made. */
export function useBoxMenu(): BoxMenuState {
  return useContext(BoxMenuContext)
}

/**
 * A part of the right column; with no line in it, not shown. Nothing in sight tells it from the
 * part before it (#3111): the rows say what they are, as one list. A screen reader hears its name.
 */
function MenuPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="[&:not(:has([data-setup-line]))]:hidden">
      {children}
    </section>
  )
}

/** One entry of a control's on the button: its icon, quiet, or the ring of its share, then its words. */
function Entry({ entry }: { entry: UiSaidEntry }) {
  const Icon = entry.icon
  return (
    <span data-said-entry className="mr-1 flex min-w-0 items-center gap-1.5">
      {entry.logo !== undefined ? <PackageLogo svg={entry.logo} className="size-3.5" /> : entry.share !== undefined ? <ShareRing share={entry.share} /> : Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
      <span className="min-w-0 truncate">{entry.words}</span>
    </span>
  )
}

/**
 * How much of an account is used, as a ring the size of an entry's icon (#2674): filled clockwise
 * from the top as far as its share, quiet as the icons are, amber near full and red at it, as the
 * usage card's gauges.
 */
function ShareRing({ share }: { share: number }) {
  const r = 5
  const around = 2 * Math.PI * r
  const part = Math.min(Math.max(share, 0), 100) / 100
  return (
    <svg data-share-ring={Math.round(share)} viewBox="0 0 14 14" className="size-3.5 shrink-0" aria-hidden>
      <circle cx="7" cy="7" r={r} fill="none" strokeWidth="2" className="stroke-muted-foreground/30" />
      <circle cx="7" cy="7" r={r} fill="none" strokeWidth="2" strokeDasharray={`${around * part} ${around}`} transform="rotate(-90 7 7)" className={cn('transition-[stroke-dasharray] duration-180', share >= 95 ? 'stroke-danger' : share >= 80 ? 'stroke-warning' : 'stroke-current')} />
    </svg>
  )
}

/** An entry's words as the button's name says them: with its share, which only its ring shows. */
function entryWords(entry: UiSaidEntry): string {
  return entry.share !== undefined ? `${entry.words}, ${Math.round(entry.share)}% used` : entry.words
}

/**
 * The button stands on the tray the message box is raised over whenever the box is lit (`BOX` and
 * `TRAY`, Composer.tsx, #2881), with no edge and no fill of its own: the two read as one card (#2714).
 * Its hover and its open menu still fill it; its own focus and its own open menu do not light the tray.
 */
const LIT_WITH_BOX =
  'group-has-[[data-slot=message-box]:focus-within]/composer:border-transparent group-has-[[data-slot=message-box]:focus-within]/composer:bg-transparent group-has-[[data-slot=message-box]_[aria-expanded=true]]/composer:border-transparent group-has-[[data-slot=message-box]_[aria-expanded=true]]/composer:bg-transparent'

/** A project's name this short is never cut on a narrow screen: the two letters it would give up save no room ("sh…" for "shop"). */
const SHORT_NAME = 12

export function BoxMenu({
  setup,
  controls,
  busy,
  runOn,
  box,
  text,
}: {
  /** The caller's lines of "This session", after the modules': what becomes of the work. */
  setup: SessionSetup
  /** The box the modules' lines are drawn for. */
  controls: ControlBox
  busy: boolean
  /** The launcher's "Runs on" line, where a project brings a host beside this computer. */
  runOn?: ReactNode
  /** The message box: in a session the menu stands over it, on its left edge, and covers none of what is typed. */
  box?: RefObject<HTMLElement | null> | undefined
  /** What holds the box's text, which takes the caret back as the menu closes (#2983). */
  text?: RefObject<HTMLElement | null> | undefined
}) {
  const phone = useIsMobile()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  // The menu is a detour from writing: shut, it gives the caret back to the box's text, where it was
  // (Rom, #2983). Not on a phone, where the keyboard would come up over the page: the button there.
  const back = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return (phone ? null : editableIn(text)) ?? button.current
      },
    }),
    [phone, text],
  )
  const { said, onSaid } = useControlsSaid(`${controls.in}:${controls.projectId}:${controls.agentId}`)
  const lines = Object.values(said)
  const entries = lines.flatMap(line => line.short ?? [])
  const tip = [...lines.map(line => line.words), setup.said].filter(Boolean).join(' · ')
  const warn = setup.warn === true || lines.some(line => line.warn)

  // Where the session works: picked here in the launcher, fixed in a session.
  const projects = useProjects()
  const labelOf = useProjectLabel()
  const launcher = controls.in === 'launcher'
  const agentPicks = launcher && controls.projectId === SESSIONS_ID
  // A session with no project says the projects it has a copy of, the first by its mark, as a project's session says its project.
  const nameOf = (one: (typeof projects)[number]) => one.label ?? labelOf(one.id, one.name)
  const copied = controls.under?.flatMap(id => projects.filter(one => one.id === id)) ?? []
  const project = projects.find(one => one.id === controls.projectId) ?? copied[0]
  const projectName = copied.length > 0 ? copied.map(nameOf).join(', ') : project && nameOf(project)
  const left = useViewsAt('composer.control', controls.projectId).some(view => view.at === 'project') && launcher

  const state = useMemo<BoxMenuState>(() => ({ open, close: () => setOpen(false), back }), [open, back])
  const words = [agentPicks ? 'Any projects' : projectName, ...entries.map(entryWords)].filter(Boolean).join(' · ')

  const face = (
    <>
      {agentPicks ? (
        <ProjectMark>
          <Sparkles className="size-3" aria-hidden />
        </ProjectMark>
      ) : (
        project && <ProjectMark project={{ ...project, name: nameOf(project) }} />
      )}
      {(agentPicks || projectName) && <span className={cn('mr-1 truncate text-foreground', agentPicks || (projectName?.length ?? 0) <= SHORT_NAME ? 'shrink-0' : 'min-w-0')}>{agentPicks ? 'Any projects' : projectName}</span>}
      {entries.map((entry, i) => (
        <Entry key={i} entry={entry} />
      ))}
      <Settings className={cn('size-3.5 shrink-0', warn && 'text-warning')} aria-hidden />
      <ChevronDown className="size-3 shrink-0" aria-hidden />
    </>
  )
  const buttonClass = cn(
    'focus-ring inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-border bg-card pr-2 text-sm text-muted-foreground transition-[color,background-color,border-color,box-shadow] duration-180 hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50 data-[popup-open]:bg-accent data-[popup-open]:text-foreground max-md:h-9',
    LIT_WITH_BOX,
    agentPicks || project ? 'pl-1' : 'pl-2',
  )
  const label = words ? `Session setup: ${words}` : 'Session setup'

  const { loaded } = useMountedModules()
  const right = (
    <>
      {/* Its name takes the width of its words alone, so its pick and what follows it stand on one line. */}
      <div className="border-b border-hairline bg-muted py-1.5 [&:not(:has([data-setup-line]))]:hidden md:[&_[data-setup-line]]:grid-cols-[auto_minmax(0,1fr)]">
        <ComposerControls at="head" box={controls} onSaid={onSaid} />
      </div>
      {!loaded && <LoadingIcon className="h-24 justify-center" />}
      {/* Not in sight rather than not there: what its lines say, the button says as each comes in. */}
      <div className={cn('pt-1 pb-1.5', !loaded && 'hidden')}>
        <MenuPart title="Agent">
          <ComposerControls at="agent" box={controls} onSaid={onSaid} />
        </MenuPart>
        <MenuPart title="This session">
          <ComposerControls at="setup" box={controls} onSaid={onSaid} />
          {setup.lines}
          {runOn}
          <ComposerControls at="context" box={controls} onSaid={onSaid} />
        </MenuPart>
      </div>
    </>
  )
  const leftColumn = left ? <ComposerControls at="project" box={controls} onSaid={onSaid} /> : null

  const trigger = (Trigger: typeof Popover.Trigger | typeof Drawer.Trigger) => (
    <Tooltip>
      <TooltipTrigger render={<Trigger ref={button} type="button" disabled={busy} aria-label={label} className={buttonClass} onMouseDown={phone ? undefined : keepFocus} />}>{face}</TooltipTrigger>
      <TooltipContent>{tip || 'Session setup'}</TooltipContent>
    </Tooltip>
  )

  return (
    <BoxMenuContext.Provider value={state}>
      {phone ? (
        <Drawer.Root open={open} onOpenChange={setOpen}>
          {trigger(Drawer.Trigger)}
          <Drawer.Portal keepMounted>
            <Drawer.Backdrop className={cn(BACKDROP_CLASS, 'opacity-[calc(1-var(--drawer-swipe-progress,0))]')} />
            <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
              <Drawer.Popup
                data-overlay="sheet"
                aria-label="Session setup"
                className="flex max-h-[85dvh] w-full flex-col menu-surface rounded-t-lg border-t border-hairline pb-[env(safe-area-inset-bottom,0px)] outline-none [transform:translateY(var(--drawer-swipe-movement-y,0))] transition-transform duration-180 ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:select-none data-[ending-style]:[transform:translateY(100%)] data-[starting-style]:[transform:translateY(100%)]"
              >
                <Drawer.Title className="sr-only">Session setup</Drawer.Title>
                <div aria-hidden className="mx-auto mt-2 mb-1 h-1 w-10 shrink-0 rounded-full bg-faint-foreground/50" />
                <Drawer.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  <TooltipsPastBox value={null}>
                    {leftColumn && <div className="border-b border-hairline pb-1">{leftColumn}</div>}
                    {right}
                  </TooltipsPastBox>
                </Drawer.Content>
              </Drawer.Popup>
            </Drawer.Viewport>
          </Drawer.Portal>
        </Drawer.Root>
      ) : (
        <Popover.Root open={open} onOpenChange={setOpen}>
          {trigger(Popover.Trigger)}
          <DesktopMenu side={launcher ? 'bottom' : 'top'} wide={leftColumn !== null} box={box} over={!launcher} button={button} back={back}>
            <TooltipsPastBox value={null}>
              {/* Beside each other where the box has the room; on a narrow one, the sheet's way: over each other, scrolled as one. */}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain @[44rem]:flex-row @[44rem]:overflow-hidden">
                {leftColumn && <div className="flex shrink-0 flex-col border-b border-hairline @[44rem]:w-[19rem] @[44rem]:border-r @[44rem]:border-b-0">{leftColumn}</div>}
                <div className="min-w-0 pb-1 @[44rem]:min-h-0 @[44rem]:flex-1 @[44rem]:overflow-y-auto @[44rem]:overscroll-contain">{right}</div>
              </div>
            </TooltipsPastBox>
          </DesktopMenu>
        </Popover.Root>
      )}
    </BoxMenuContext.Provider>
  )
}

/** A press that leaves the focus where it is: on a desktop, the caret in the message box (Rom, #2983). */
function keepFocus(event: ReactMouseEvent) {
  event.preventDefault()
}

/**
 * A press in the menu: it leaves the focus where it is, as its button does, but in a field, which
 * takes it to be typed in. Only in the menu as the page draws it: a dialog it opens is in it for
 * React alone (a portal), and its presses take the focus.
 */
function keepFocusButInFields(event: ReactMouseEvent) {
  const target = event.target
  if (!(target instanceof Element) || !event.currentTarget.contains(target) || target.closest('input, textarea, select, [contenteditable="true"]')) return
  keepFocus(event)
}

/**
 * The desktop's menu, as wide as the message box (Rom: "even bigger"; his: "same prompt area width",
 * 2026-11-27), from the box's left edge: under the button, or in a session over the box, where the
 * page has no room below it. Opened by a click, it leaves the caret in the message box, and its
 * presses take no focus, but its search does: what is typed goes on into the box (Rom, #2983).
 * Opened from the keyboard or by a touch, it holds the focus itself, not its search, and Tab reaches
 * it. Shut, by a pick, Escape, its button or a press beside it, it gives the focus `back`; what took
 * the focus elsewhere keeps it (the box, a field or a link pressed, a dialog the pick opened), and a
 * touch leaves it on the button, as the keyboard would come up. An Esc that Vimium keeps from the
 * page in the box still shuts it (`data-caret-outside`, lib/vimium-escape.ts).
 */
function DesktopMenu({ side, wide, box, over, button, back, children }: { side: 'bottom' | 'top'; wide: boolean; box?: RefObject<HTMLElement | null> | undefined; /** Stand over the box rather than by the button. */ over: boolean; button: RefObject<HTMLElement | null>; back: RefObject<HTMLElement | null>; children: ReactNode }) {
  const position = usePopupPosition()
  const width = useWidthOf(box)
  const popup = useRef<HTMLDivElement>(null)
  const finalFocus = (closeType: string): HTMLElement | boolean => {
    if (closeType === 'touch') return true
    const now = document.activeElement
    if (now && now !== document.body && now !== button.current && !popup.current?.contains(now)) return false
    return back.current ?? true
  }
  return (
    <Popover.Portal keepMounted>
      <Popover.Positioner {...position} {...(over && box ? { anchor: box } : {})} side={side} align="start" sideOffset={6} className="z-50 outline-none">
        <Popover.Popup
          ref={popup}
          initialFocus={(openType: string) => (openType === 'mouse' || openType === 'pen' ? false : popup.current)}
          finalFocus={finalFocus}
          onMouseDown={keepFocusButInFields}
          data-overlay="panel"
          data-caret-outside
          aria-label="Session setup"
          style={width !== undefined ? { width } : undefined}
          className={cn(MENU_SURFACE_CLASS, POPUP_MOTION_CLASS, '@container flex flex-col max-h-[min(36rem,var(--available-height))] max-w-[var(--available-width)] overflow-hidden rounded-lg', width === undefined && (wide ? 'w-[47.5rem]' : 'w-[28rem]'))}
        >
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  )
}

/** The box's text that `holder` holds: its editor's editable element, which keeps its caret where it was as it takes the focus. */
function editableIn(holder: RefObject<HTMLElement | null> | undefined): HTMLElement | null {
  return holder?.current?.querySelector<HTMLElement>('[contenteditable="true"]') ?? null
}

/** The width of what `ref` holds, followed as it changes; none while there is nothing measured. */
function useWidthOf(ref: RefObject<HTMLElement | null> | undefined): number | undefined {
  const [width, setWidth] = useState<number>()
  useEffect(() => {
    const element = ref?.current
    if (!element) return
    const measure = () => setWidth(element.getBoundingClientRect().width || undefined)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}
