import { useEffect, useState, type ReactNode } from 'react'
import type { CardWidth, ProjectSummary } from '../../src/index.js'
import { CARD_WIDTHS } from '../../src/client.js'
import { useMountedModules } from '../lib/use-modules.js'
import { CARD_ORDER } from '../module/places.js'
import { projectsHaving, ModuleSlot } from './ModulePageView.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { SentenceShape } from './ui/slot.js'

/** One card for the Overview to lay out: its id, its name, its widths, and the card itself. */
export interface OverviewCard {
  id: string
  label: string
  /** Its place until a layout names it, lower first: the box that starts a session first, then the packages' cards, by `CARD_ORDER`. */
  order: number
  width: CardWidth
  minWidth: CardWidth
  node: ReactNode
  /** It has no heading of its own (the prompt box): its Customize stands above it, not at a heading's end. */
  headless?: boolean
  /** The card of what needs the person (`needsYou`): the notices stand under it. */
  needsYou?: boolean
  /** Its package's code is not in yet: the room the last load's card of what needs the person took, held for it. */
  holding?: boolean
}

/** Where this browser keeps the card of what needs the person as the last load drew it, for the next load's first frame. */
const NEEDS_YOU_KEY = 'openagent:needs-you-card'

/** The card of what needs the person as a load keeps it: where it stands and how wide. */
type KeptCard = Pick<OverviewCard, 'id' | 'label' | 'order' | 'width' | 'minWidth'>

/**
 * The cards the installed modules put on the Overview (`overview.card`, #1818, #2394), for it to
 * lay out, each in its own slot, given the projects that have its package, in the order the shell mounted them (by
 * `order`, then package). A project's view is listed only when one of the projects handed in has
 * its package: with one project picked, the views of the packages that project does not have are
 * not, and before the projects are first read none is. A view of this computer's package is
 * always listed, and on the Overview of every project (`all`), so is a view of every project
 * (`showAllProjectsWhenNoneSelected`), given every project; one that is only there (`showOnlyWhenNoProjectSelected`) is on no other.
 * Each is known by its package and its own id.
 */
export function useModuleCards(projects: ProjectSummary[], all = false): OverviewCard[] {
  const { views, loaded } = useMountedModules()
  const label = useProjectLabel()
  // The first card that says it is of what needs the person is the one.
  let needsYouTaken = false
  const cards = views['overview.card'].flatMap((view): OverviewCard[] => {
    // A notice stands under the card of what needs the person, and is none of the layout's.
    if (view.notice) return []
    if (view.showOnlyWhenNoProjectSelected && !all) return []
    const View = view.View
    // A view of this computer's is about the computer: it is on every Overview, given every project shown.
    // So is a view of every project on the Overview of all: what it counts is each one's, whether its package is on there or not.
    const having = view.computer || (all && view.showAllProjectsWhenNoneSelected) ? projectsHaving(projects.map(project => project.id), projects, label) : projectsHaving(view.projects, projects, label)
    if (having.length === 0 && !view.computer) return []
    const needsYou = !needsYouTaken && view.needsYou === true
    if (needsYou) needsYouTaken = true
    return [
      {
        id: `${view.package}/${view.id}`,
        label: view.label,
        order: view.order ?? CARD_ORDER.RARELY,
        width: view.width ?? '1/2',
        minWidth: view.minWidth ?? '1/3',
        ...(needsYou ? { needsYou } : {}),
        node: (
          <ModuleSlot package={view.package} label={`${view.id} card`}>
            <View projects={having} />
          </ModuleSlot>
        ),
      },
    ]
  })
  const needsYou = cards.find(card => card.needsYou)
  // Until every package's code is in, the card of what needs the person the last load drew holds its
  // room, first as it stood: coming in later, it would push down every card of the page.
  const [kept] = useState(readKeptCard)
  const keeps = needsYou && { id: needsYou.id, label: needsYou.label, order: needsYou.order, width: needsYou.width, minWidth: needsYou.minWidth }
  const keptNow = keeps ? JSON.stringify(keeps) : undefined
  useEffect(() => {
    if (!loaded) return
    try {
      if (keptNow === undefined) globalThis.localStorage?.removeItem(NEEDS_YOU_KEY)
      else globalThis.localStorage?.setItem(NEEDS_YOU_KEY, keptNow)
    } catch {
      // No room, or no storage: the next load draws the card once its code is in.
    }
  }, [keptNow, loaded])
  const held: OverviewCard[] =
    !loaded && !needsYou && kept
      ? [
          {
            ...kept,
            needsYou: true,
            holding: true,
            node: <SentenceShape />,
          },
        ]
      : []
  return [...cards, ...held]
}

/** The modules' notices (`overview.card` with `notice`), each in its slot, given the projects shown that have its package: news of this computer, such as a disk almost full. */
export function OverviewNotices({ projects }: { projects: ProjectSummary[] }) {
  const { views } = useMountedModules()
  const label = useProjectLabel()
  return (
    <>
      {views['overview.card'].map(view => {
        if (!view.notice) return null
        const View = view.View
        const having = view.computer ? projectsHaving(projects.map(project => project.id), projects, label) : projectsHaving(view.projects, projects, label)
        if (having.length === 0 && !view.computer) return null
        return (
          <ModuleSlot key={`${view.package}/${view.id}`} package={view.package} label={`${view.id} notice`}>
            <View projects={having} />
          </ModuleSlot>
        )
      })}
    </>
  )
}

function readKeptCard(): KeptCard | undefined {
  try {
    const kept: unknown = JSON.parse(globalThis.localStorage?.getItem(NEEDS_YOU_KEY) ?? 'null')
    if (!kept || typeof kept !== 'object') return undefined
    const { id, label, order, width, minWidth } = kept as Record<string, unknown>
    const isWidth = (value: unknown): value is CardWidth => typeof value === 'string' && (CARD_WIDTHS as readonly string[]).includes(value)
    return typeof id === 'string' && typeof label === 'string' && typeof order === 'number' && isWidth(width) && isWidth(minWidth) ? { id, label, order, width, minWidth } : undefined
  } catch {
    return undefined
  }
}
