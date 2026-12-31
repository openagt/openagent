import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { ALL_PROJECTS, arrangeCards, responsiveFrom, sanitizeOverviewLayouts, widthsFor, type LayoutCard } from './overview-layout.js'

const cards: LayoutCard[] = [
  { id: 'summary', width: '1', minWidth: '1/2' },
  { id: 'queue', width: '1/2', minWidth: '1/3' },
  { id: 'tickets', width: '1/2', minWidth: '1/4' },
]
const ids = (arranged: ReturnType<typeof arrangeCards>) => arranged.map(({ card, width, hidden }) => `${card.id}:${width}${hidden ? ':hidden' : ''}`)

test('with no layout the cards stand in their own order, a Full one Full and the others responsive', () => {
  assert.deepEqual(ids(arrangeCards(cards, undefined, ALL_PROJECTS)), ['summary:1', 'queue:responsive', 'tickets:responsive'])
})

test('a layout orders, sizes and hides; a card it does not name comes after, shown as it is on its own; a name no card has is passed over', () => {
  const layouts = { [ALL_PROJECTS]: [{ id: 'tickets', width: '1/4' as const }, { id: 'gone' }, { id: 'summary', hidden: true as const }] }
  assert.deepEqual(ids(arrangeCards(cards, layouts, ALL_PROJECTS)), ['tickets:1/4', 'summary:1:hidden', 'queue:responsive'])
})

test('a width narrower than a card fits is not kept: the card stands as it does on its own', () => {
  const layouts = { [ALL_PROJECTS]: [{ id: 'summary', width: '1/3' as const }, { id: 'queue', width: '1/4' as const }] }
  assert.deepEqual(ids(arrangeCards(cards, layouts, ALL_PROJECTS)), ['summary:1', 'queue:responsive', 'tickets:responsive'])
  assert.deepEqual(widthsFor({ minWidth: '1/3' }), ['1/3', '1/2', '2/3', '3/4', '1', 'responsive'])
  assert.deepEqual(widthsFor({ minWidth: '1' }), ['1'])
})

test('a width picked for a card is kept, its own one too, and so is responsive, which takes at least its own width, or the narrowest it fits when that is Full', () => {
  const layouts = { [ALL_PROJECTS]: [{ id: 'queue', width: '1/2' as const }, { id: 'summary', width: 'responsive' as const }] }
  assert.deepEqual(ids(arrangeCards(cards, layouts, ALL_PROJECTS)), ['queue:1/2', 'summary:responsive', 'tickets:responsive'])
  assert.deepEqual(cards.map(responsiveFrom), ['1/2', '1/2', '1/2'])
})

test("a project's layout is its own; a project never arranged is laid out as all projects are", () => {
  const layouts = { [ALL_PROJECTS]: [{ id: 'queue' }], p1: [{ id: 'tickets' }] }
  assert.equal(arrangeCards(cards, layouts, 'p1')[0]!.card.id, 'tickets')
  assert.equal(arrangeCards(cards, layouts, 'p2')[0]!.card.id, 'queue')
})

test('only well-formed layouts are kept: a malformed place or a repeated card is dropped, an unknown width forgotten', () => {
  assert.deepEqual(sanitizeOverviewLayouts(null), {})
  assert.deepEqual(sanitizeOverviewLayouts(['*']), {})
  assert.deepEqual(
    sanitizeOverviewLayouts({ '*': [{ id: 'a', width: '1/2', hidden: true }, { id: 'a' }, { id: '' }, 'b', { id: 'c', width: '5/6', hidden: 'yes' }, { id: 'd', width: 'responsive' }], p1: 'x', '': [] }),
    { '*': [{ id: 'a', hidden: true, width: '1/2' }, { id: 'c' }, { id: 'd', width: 'responsive' }] },
  )
})
