import type { ActiveAgent } from '../../src/index.js'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { SlidersHorizontal } from 'lucide-react'
import { Button } from './ui/button.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { updatePreferences, usePreferences, usePreferencesLoaded } from '../lib/preferences.js'
import { OnboardingChecklist } from './OnboardingChecklist.js'
import { OpenAgentUpdate } from './OpenAgentUpdate.js'
import { useAgents, useNamesRuns } from '../lib/agents.js'
import { Agents } from './Agents.js'
import { useRunsDoing } from '../lib/use-doing.js'
import { OverviewNotices, useModuleCards, type OverviewCard } from './ModuleCards.js'
import { OverviewCards, TakeOffMark, UnderCards, type Arranging, type Under } from './CustomizeOverview.js'
import { ALL_PROJECTS, arrangeCards } from '../../src/client.js'
import type { ProjectSummary } from '../../src/index.js'
import type { ReadState } from '../lib/use-async.js'
import { HeadlessPage } from './Page.js'
import { overlayOpen, pressed } from '../lib/shortcut.js'
import { useIsMobile } from '../lib/use-mobile.js'

/** The id of the box that starts a session, in a layout. */
const START = 'start'

// The Overview landing page (#1139): what a new install can still set up ("Set up OpenAgent") while a step is open,
// then the box that starts a session, first until the person moves it or takes it off, and a focused at-a-glance
// board — what needs a human (the Human Queue, `ui-card-waiting`'s card) with the notices under it, then the agents
// working now and the account's usage, then the other cards the installed packages declare, in two columns (#1818: the
// queue package's AI Queue, the tickets package's hot tickets, the scheduler package's
// Automations). A card with nothing to show says so in its middle, a sentence under a quiet glyph ("No agent is at work.").
// The page has no header (Rom's #2449): a line of counts under its name said again what the cards and the sidebar's badge
// say, and Customize, its one press, stands in its corner.
// OpenAgent's own cards are projections of the same .openagent files over the shell's own polls
// (the agents at work, what waits on the person), so they stay live; selecting a row jumps into its project or
// straight into a session. With one project picked in the sidebar's project select (#1513), every
// part but the usage bar shows that project's only, and the cards of packages it does not have are
// not drawn.
//
// It replaced the denser board this started as (#471) — KPI tiles, a two-week activity chart, agent
// outcomes, and a projects table — cut here as redundant (#1139). The chart and the outcomes dial
// were kept as components afterwards, on the note that the chart was meant to return; they were
// rendered only by the design gallery from then on, and the daemon went on computing their inputs
// for nobody. Both are in the history, where a component nothing renders belongs.
export function DashboardPage({
  onSelectAgent,
  waitingState,
  active,
  projects,
  scope,
  start,
}: {
  /** The box that starts a session (StartAgentForm), a card the person arranges as any other: in the picked project, else in none. */
  start: ReactNode
  /** Open one session (project + run): the Agents rows link straight to a session. */
  onSelectAgent: (projectId: string, agentId: string) => void
  /** What is known of what waits on the person: until it is read, by this visit or an earlier one, no card is drawn after the card of it. */
  waitingState: ReadState
  /** Every agent going right now, across the projects, and what is known of it. */
  active: { active: ActiveAgent[]; state: ReadState }
  /** Every registered project. */
  projects: ProjectSummary[]
  /** The one project the page shows (#1513), or null for all: the agents at work and the packages' cards show only its, and a card of a package it does not have is not drawn. */
  scope: string | null
}) {
  // Its ✕ hides it (#958), and a switch in Settings › Appearance shows it again.
  const onboardingDismissed = usePreferences().onboardingDismissed ?? false
  const namesRuns = useNamesRuns()
  // A session with no project is at work in each project it has a copy of too, as their sidebars list it.
  const working = active.active.filter(agent => scope === null || agent.projectId === scope || agent.under?.some(project => project.id === scope))
  const doing = useRunsDoing(working)
  // How each coding agent words its calls: a row of At work says its run's step as the run's chat does.
  const codingAgents = useAgents()
  const shownProjects = scope === null ? projects : projects.filter(project => project.id === scope)
  // Every card the Overview can show here, each with the widths it stands at; the person's layout
  // for this page (the picked project's, else all projects') orders them, sizes them, and hides some.
  const moduleCards = useModuleCards(shownProjects, scope === null)
  // The card of what needs the person, a module's: the notices stand under it, and the cards after
  // it wait for what it shows, and for its code while its room is held.
  const needsYouCard = moduleCards.find(card => card.needsYou)
  const needsYou = needsYouCard?.id
  const needsYouWaits = needsYouCard !== undefined && (waitingState === 'unknown' || needsYouCard.holding === true)
  const cards: OverviewCard[] = [
    // The box that starts a session, first until the person moves it, the whole row at any place (Rom's #2451:
    // the person moves it or takes it off as any card; "New agent session" starts one without it).
    { id: START, label: 'Prompt box', order: 0, width: '1', minWidth: '1', node: start },
    // Under what needs the person, what is at work and the usage a half each (his pick: the usage's sentence needs the room), then a column two thirds wide down the page's left and one a third wide
    // beside it, the packages' cards taking their turns in both: each third comes after the card it
    // stands beside (the hot tickets beside what is at work, the account's usage, the one figure that
    // governs everything the agent may do next (#1139), beside the queue), so what stands under
    // what needs the person never moves the thirds to the left.
    {
      id: 'working',
      stale: active.state === 'kept',
      label: 'At work',
      order: 6,
      width: '1/2',
      minWidth: '1/2',
      node: <Agents working={working} state={active.state} namesRuns={namesRuns} doing={doing} codingAgents={codingAgents} projectsNamed={scope === null} onSelectAgent={onSelectAgent} />,
    },
    // The cards the installed packages declare (#1818): a package's own summary of its data, only
    // when one of the projects shown (every registered one, or the picked one alone) has the package.
    ...moduleCards,
  ]
  // Until a layout names them, the cards stand by their order.
  cards.sort((a, b) => a.order - b.order)
  const layoutKey = scope ?? ALL_PROJECTS
  const layouts = usePreferences().overviewLayouts
  // The cards are drawn once the person's layout is read: a card they took off is never drawn, and
  // so never reads anything, not even for the moment before the layout is known. A package's card,
  // mounted later, comes after the Overview's own (by its order), so it pushes none of them aside.
  const layoutRead = usePreferencesLoaded()
  const arranged = arrangeCards(cards, layouts, layoutKey)
  // Arranging the page, on its cards themselves: the layout of this page (the picked project's, else
  // all projects'), changed at once as the person moves, sizes and hides the cards.
  const [editing, setEditing] = useState(false)
  // Done, or Esc unless it closes something open first; the keyboard goes back to Customize, drawn in Done's place.
  const customize = useRef<HTMLButtonElement>(null)
  const done = (): void => {
    flushSync(() => setEditing(false))
    customize.current?.focus()
  }
  useEffect(() => {
    if (!editing) return
    const onKey = (event: KeyboardEvent): void => {
      if (!event.defaultPrevented && pressed(event, 'leaveCustomize') && !overlayOpen()) done()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing])
  const scopeName = scope === null ? undefined : projects.find(project => project.id === scope)?.name
  const own = layouts?.[layoutKey] !== undefined
  const resetWords = layoutKey === ALL_PROJECTS ? 'Reset to the default layout' : 'Use the all-projects layout'
  const phone = useIsMobile()
  const reset = (): void => {
    const { [layoutKey]: _dropped, ...rest } = layouts ?? {}
    updatePreferences({ overviewLayouts: rest })
  }

  // What needs the person leads the cards; the notices come right under it, wherever the layout puts it: OpenAgent's own update, then the modules'.
  const underNeedsYou: Under = {
    // With that card off the page, under the box.
    card: arranged.some(({ card, hidden }) => card.id === needsYou && !hidden) ? needsYou : START,
    node: (
      <>
        <OpenAgentUpdate />
        <OverviewNotices projects={shownProjects} />
      </>
    ),
  }

  const arranging: Arranging = {
    layouts,
    layoutKey,
    notice: (
      <>
        <span className="font-medium text-foreground">{scopeName !== undefined ? `Arranging the layout for ${scopeName}.` : 'Arranging the layout for all projects.'}</span>{' '}
        {scopeName !== undefined ? 'Each project keeps its own; a project you never arranged uses the all-projects one.' : 'A project you never arranged on its own uses it too.'} Drag a card by its handle, pick its width, or take it off with <TakeOffMark />. On a phone every card is full width.
      </>
    ),
    ...(own
      ? {
          reset: (
            <Button variant="secondary" className="max-md:h-11" onClick={reset}>
              {resetWords}
            </Button>
          ),
        }
      : {}),
  }

  return (
    <HeadlessPage
      title="Overview"
      actions={
        editing ? (
          // Alone in the corner: the press that gives up the page's own layout stands in the tray. Focused as it takes Customize's place, which the press took away from the keyboard.
          <Button autoFocus {...(phone ? {} : { size: 'sm' as const })} onClick={done}>
            Done
          </Button>
        ) : (
          <Tooltip>
            {/* On a phone its glyph ends on the bar's inset, the press pulled out by its own padding. */}
            <TooltipTrigger render={<Button ref={customize} variant="ghost" size="icon-bar" className="text-muted-foreground max-md:-mr-1.5" aria-label="Customize" onClick={() => setEditing(true)} />}>
              <SlidersHorizontal className="size-4" aria-hidden />
            </TooltipTrigger>
            <TooltipContent>Customize</TooltipContent>
          </Tooltip>
        )
      }
    >
      {/* Arranging keeps the parts in their order and where they stand: the updates stay, and what arranging adds comes after the parts. */}
      <div className="space-y-10">
        {/* What a new install can still set up, first while a step is open (his pick): a session cannot start before its first one. */}
        {!onboardingDismissed && <OnboardingChecklist scope={scope} />}
        {!layoutRead ? null : editing || arranged.some(({ hidden }) => !hidden) ? (
          // On a first visit the parts come in from the top: none is drawn under the Human Queue until it has answered, as it grows from its waiting room by more than a line.
          <OverviewCards arranged={arranged} under={underNeedsYou} until={needsYouWaits ? needsYou : undefined} arranging={editing ? arranging : undefined} />
        ) : (
          <>
            <UnderCards under={underNeedsYou} />
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-muted-foreground">Every card is off the Overview. Press Customize to put some back.</p>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Customize
              </Button>
            </div>
          </>
        )}
      </div>
    </HeadlessPage>
  )
}
