import { expect, test } from 'vitest'
import { CARD_ORDER } from '@openagt/ui/module'
import waiting from './index.js'

test("the module adds the Overview's card of what needs the person, before the others, two thirds wide", () => {
  const views = waiting.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['overview.card waiting'])
  const card = views[0]
  expect(card).toMatchObject({ label: 'Waiting on human', order: CARD_ORDER.URGENT, width: '2/3', minWidth: '1/2', needsYou: true })
})
