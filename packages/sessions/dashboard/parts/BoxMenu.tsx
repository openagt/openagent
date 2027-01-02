import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react'
import { ChevronDown, Settings, Sparkles } from 'lucide-react'
import {
  BACKDROP_CLASS,
  cn,
  MENU_SURFACE_CLASS,
  PackageLogo,
  ProjectMark,
  UsageDot,
  usageLeft,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useIsMobile,
  usePopupPosition,
  useProjectLabel,
  useProjects,
  useViewsAt,
} from '@openagt/ui/module'
import { BasePopover as Popover, Drawer, LauncherGlideContext, POPUP_MOTION_CLASS, SESSIONS_ID, TooltipsPastBox, useMountedModules } from '@openagt/ui/module/sessions'
import { ComposerControls, useControlsSaid, type ControlBox } from './ComposerControls.js'
import type { UiSaidEntry } from './places.js'
import { LoadingIcon, type SessionSetup } from './SessionSetup.js'

// The one button under the message box (Rom's "it's only one button", his pick A, 2026-11-27): it
// says what the next session uses, one icon before each entry so the line reads at a glance (#2501):
// the project with its mark, then the model and its effort after the agent provider's mark, the
// account after a person's, then a gear for the rest (what the agent does when it finishes is a
// set-once pick, said in the menu and on the button's hover, not on its face: #2675), and one press opens one menu with everything a session starts with. On a
// desktop a wide menu of two columns, under the button or over it where the page has no room
// below (a session's box, at the page's foot); on the New session page over it, wider than the box,
// the two in the middle of the screen (#3369): at the left where the session works (the projects
// module's list, `composer.control` at `project`), at the right how it works, every pick one
// click, no submenus: first a tinted band with the agent profile (`head`), which every pick
// under it starts from (Rom's pick B, #3108), then one list with no headings (#3111): the agent (`agent`), then the session (the modules' `setup` lines, the
// caller's own, then `context`: the repos and the branch). On a phone the same as a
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

/** One entry of a control's on the button: its icon, quiet, or the ring of what is left of its share (#2674), then its words. */
function Entry({ entry }: { entry: UiSaidEntry }) {
  const Icon = entry.icon
  return (
    <span data-said-entry className="mr-1 flex min-w-0 items-center gap-1.5">
      {entry.logo !== undefined ? <PackageLogo svg={entry.logo} className="size-3.5" /> : entry.share !== undefined ? <UsageDot left={usageLeft(entry.share)} /> : Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
      <span className="min-w-0 truncate">{entry.words}</span>
    </span>
  )
}

/** An entry's words as the button's name says them: with its share, which only its ring shows. */
function entryWords(entry: UiSaidEntry): string {
  return entry.share !== undefined ? `${entry.words}, ${usageLeft(entry.share)}% left` : entry.words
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
  box,
  text,
}: {
  /** The caller's lines of "This session", after the modules': what becomes of the work. */
  setup: SessionSetup
  /** The box the modules' lines are drawn for. */
  controls: ControlBox
  busy: boolean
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
  const { said, onSaid } = useControlsSaid(`${controls.in}:${controls.projectId}:${controls.sessionId}`)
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
          <ComposerControls at="context" box={controls} onSaid={onSaid} />
        </MenuPart>
      </div>
    </>
  )
  const leftColumn = left ? <ComposerControls at="project" box={controls} onSaid={onSaid} /> : null

  const trigger = (Trigger: typeof Popover.Trigger | typeof Drawer.Trigger) => (
    <Tooltip>
      <TooltipTrigger render={<Trigger ref={button} data-session-setup type="button" disabled={busy} aria-label={label} className={buttonClass} onMouseDown={phone ? undefined : keepFocus} />}>{face}</TooltipTrigger>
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
          <DesktopMenu side={launcher ? 'bottom' : 'top'} wide={leftColumn !== null} box={box} over={!launcher} open={open} button={button} back={back}>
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
 * page has no room below it. On the New session page it is wider than the box, over the button, and
 * the page glides so that the two are in the middle of the screen (`useMiddle`, #3369). Opened by a click, it leaves the caret in the message box, and its
 * presses take no focus, but its search does: what is typed goes on into the box (Rom, #2983).
 * Opened from the keyboard or by a touch, it holds the focus itself, not its search, and Tab reaches
 * it. Shut, by a pick, Escape, its button or a press beside it, it gives the focus `back`; what took
 * the focus elsewhere keeps it (the box, a field or a link pressed, a dialog the pick opened), and a
 * touch leaves it on the button, as the keyboard would come up. An Esc that Vimium keeps from the
 * page in the box still shuts it (`data-caret-outside`, ui's lib/vimium-escape.ts).
 */
function DesktopMenu({ side, wide, box, over, open, button, back, children }: { side: 'bottom' | 'top'; wide: boolean; box?: RefObject<HTMLElement | null> | undefined; /** Stand over the box rather than by the button. */ over: boolean; open: boolean; button: RefObject<HTMLElement | null>; back: RefObject<HTMLElement | null>; children: ReactNode }) {
  const position = usePopupPosition()
  const boxWidth = useWidthOf(box)
  const popup = useRef<HTMLDivElement>(null)
  const middle = useMiddle({ open, popup, button, box })
  const width = middle ? middle.width : boxWidth
  const finalFocus = (closeType: string): HTMLElement | boolean => {
    if (closeType === 'touch') return true
    const now = document.activeElement
    if (now && now !== document.body && now !== button.current && !popup.current?.contains(now)) return false
    return back.current ?? true
  }
  return (
    <Popover.Portal keepMounted>
      <Popover.Positioner {...position} {...(over && box ? { anchor: box } : {})} side={side} align="start" sideOffset={MENU_GAP} {...middle?.position} className="z-50 outline-none">
        <Popover.Popup
          ref={popup}
          initialFocus={(openType: string) => (openType === 'mouse' || openType === 'pen' ? false : popup.current)}
          finalFocus={finalFocus}
          onMouseDown={keepFocusButInFields}
          data-overlay="panel"
          data-caret-outside
          aria-label="Session setup"
          style={width !== undefined ? { width } : undefined}
          className={cn(MENU_SURFACE_CLASS, POPUP_MOTION_CLASS, '@container flex flex-col max-w-[var(--available-width)] overflow-hidden rounded-lg', middle ? 'max-h-[min(36rem,calc(100dvh-4.5rem))]' : 'max-h-[min(36rem,var(--available-height))]', width === undefined && (wide ? 'w-[47.5rem]' : 'w-[28rem]'))}
        >
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  )
}

/** Between the menu and what it stands by. */
const MENU_GAP = 6

/** The menu's width on the New session page, where the page has the room: each row's picks on one line. The box's tray takes it too while the menu is open (`StartSessionForm`, #3369). */
const MIDDLE_WIDTH = 896

/**
 * On the New session page, the menu over its button, the two as one group in the middle of the
 * screen (#3369): how wide the menu is and where it stands, once the page has glided the button
 * there. The menu is drawn at that place from the start, and the button comes to it. Null on
 * every other page.
 */
function useMiddle({ open, popup, button, box }: { open: boolean; popup: RefObject<HTMLElement | null>; button: RefObject<HTMLElement | null>; box?: RefObject<HTMLElement | null> | undefined }) {
  const glide = useContext(LauncherGlideContext)
  const { collisionPadding } = usePopupPosition()
  const pageWidth = useWidthOf(glide?.rest)
  // Kept as the menu shuts, so it fades where it stands while the page glides back.
  const [down, setDown] = useState(0)

  useLayoutEffect(() => {
    if (!glide || !open) return
    const place = () => {
      const height = popup.current?.offsetHeight
      const at = restOf(button.current, glide)
      if (!height || !at) return
      const top = (window.innerHeight + height + MENU_GAP - at.height) / 2
      const next = Math.round(top - at.top)
      setDown(next)
      glide.glideTo(next)
    }
    place()
    window.addEventListener('resize', place)
    // The menu grows as its lines come in, and the page as the box is typed in.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place)
    for (const each of [popup.current, glide.rest.current]) if (each) observer?.observe(each)
    return () => {
      window.removeEventListener('resize', place)
      observer?.disconnect()
      glide.glideTo(0)
    }
  }, [glide, open, popup, button])

  // Drawn anew with each change of its place or of the page's width, which is how the menu knows to follow.
  const anchor = useMemo(
    () => ({
      getBoundingClientRect: () => {
        const at = glide && restOf(button.current, glide)
        const across = (box?.current ?? button.current)?.getBoundingClientRect()
        return at && across ? new DOMRect(across.x, at.top + down, across.width, at.height) : new DOMRect()
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [glide, button, box, down, pageWidth],
  )
  if (!glide) return null
  return {
    width: pageWidth === undefined ? undefined : Math.min(MIDDLE_WIDTH, pageWidth - 2 * collisionPadding),
    position: { anchor, side: 'top', align: 'center', collisionAvoidance: { side: 'none', align: 'shift' } } as const,
  }
}

/** Where the button stands with the page at rest, however far its glide has it now. */
function restOf(button: HTMLElement | null, { rest, group }: { rest: RefObject<HTMLElement | null>; group: RefObject<HTMLElement | null> }): { top: number; height: number } | null {
  if (!button || !rest.current || !group.current) return null
  const at = button.getBoundingClientRect()
  return { top: at.top - (group.current.getBoundingClientRect().top - rest.current.getBoundingClientRect().top), height: at.height }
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
