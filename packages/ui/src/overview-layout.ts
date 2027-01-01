
// How the Overview lays out its cards: which show, in what order, how wide. A layout is kept per
// project and one for "All projects" (his pick); a project never arranged is laid out as all
// projects are, without the cards it does not have. A card a layout does not name (a package
// installed after it was saved) comes after the ones it names, shown, at its own width: a new
// card is seen. Node-free: the daemon keeps the layouts with the preferences, the page arranges by
// them.

/** How wide a card stands, as a share of the Overview's column. */
export const CARD_WIDTHS = ['1/4', '1/3', '1/2', '2/3', '3/4', '1'] as const
export type CardWidth = (typeof CARD_WIDTHS)[number]

/**
 * What a card's width is picked to be (Rom's #3390): a width it keeps exactly, also where that leaves its row a gap, or
 * responsive, at least as wide as {@link responsiveFrom} says and filling what its row has left.
 */
export type WidthPick = CardWidth | 'responsive'

/** One card's place in a layout: its id, and what was picked for it. */
export interface CardPlace {
  id: string
  /** Picked to be hidden. */
  hidden?: true
  /** The width picked for it; {@link ownPick} when unsaid. */
  width?: WidthPick
}

/** The layouts, by project id, and {@link ALL_PROJECTS} for the Overview of every project. */
export type OverviewLayouts = Record<string, CardPlace[]>

/** The key of the layout of the Overview of every project. */
export const ALL_PROJECTS = '*'

/** What a card says of itself to be laid out: its id, and the widths it stands at. */
export interface LayoutCard {
  id: string
  /** Its width until one is picked: Full, or the least it takes, as a responsive card. */
  width: CardWidth
  /** The narrowest it fits: a narrower pick is not offered, and a saved one is not kept. */
  minWidth: CardWidth
}

const rank = (width: CardWidth): number => CARD_WIDTHS.indexOf(width)

/** What can be picked for a card: the widths it fits, narrowest first, then responsive; only Full for one that fits no other. */
export function widthsFor(card: Pick<LayoutCard, 'minWidth'>): WidthPick[] {
  return card.minWidth === '1' ? ['1'] : [...CARD_WIDTHS.filter(width => rank(width) >= rank(card.minWidth)), 'responsive']
}

/** What a card is until a width is picked for it: Full when that is its own width, else responsive, so a card that is not there on this install leaves no gap. */
export const ownPick = (card: Pick<LayoutCard, 'width'>): WidthPick => (card.width === '1' ? '1' : 'responsive')

/** The least a responsive card takes of its row: its own width; for one that is Full on its own, the narrowest it fits, or it would share no row. */
export const responsiveFrom = (card: Pick<LayoutCard, 'width' | 'minWidth'>): CardWidth => (card.width === '1' ? card.minWidth : card.width)

/**
 * The cards in their order, each with its width and whether it is hidden, by the layout of `key`
 * (else the all-projects one, else none): the cards it names first, in its order, then the rest in
 * their own. A name no card has any more is passed over.
 */
export function arrangeCards<C extends LayoutCard>(cards: readonly C[], layouts: OverviewLayouts | undefined, key: string): { card: C; width: WidthPick; hidden: boolean }[] {
  const places = layouts?.[key] ?? layouts?.[ALL_PROJECTS] ?? []
  const byId = new Map(cards.map(card => [card.id, card]))
  const named = places.flatMap(place => {
    const card = byId.get(place.id)
    if (!card) return []
    byId.delete(place.id)
    const width = place.width !== undefined && widthsFor(card).includes(place.width) ? place.width : ownPick(card)
    return [{ card, width, hidden: place.hidden === true }]
  })
  return [...named, ...[...byId.values()].map(card => ({ card, width: ownPick(card), hidden: false }))]
}

/** Caps on what a layout keeps, so a hand-edited or browser-supplied one never fills the settings file. */
const MAX_LAYOUTS = 200
const MAX_CARDS = 50
const MAX_ID = 200

/** Keep only well-formed layouts: string keys, each a list of places with a card id; a malformed place is dropped, not thrown. */
export function sanitizeOverviewLayouts(value: unknown): OverviewLayouts {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: OverviewLayouts = {}
  for (const [key, list] of Object.entries(value).slice(0, MAX_LAYOUTS)) {
    if (!key || key.length > MAX_ID || !Array.isArray(list)) continue
    const seen = new Set<string>()
    const places: CardPlace[] = []
    for (const raw of list.slice(0, MAX_CARDS)) {
      if (typeof raw !== 'object' || raw === null) continue
      const { id, hidden, width } = raw as Record<string, unknown>
      if (typeof id !== 'string' || !id || id.length > MAX_ID || seen.has(id)) continue
      seen.add(id)
      places.push({ id, ...(hidden === true ? { hidden: true as const } : {}), ...(width === 'responsive' || (CARD_WIDTHS as readonly unknown[]).includes(width) ? { width: width as WidthPick } : {}) })
    }
    out[key] = places
  }
  return out
}
