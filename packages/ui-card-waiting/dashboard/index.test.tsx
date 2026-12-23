import { expect, test } from 'vitest'
import waiting from './index.js'

test("the module adds the Overview's card of what needs the person, before the others, two thirds wide", () => {
  const views = waiting.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['overview.card waiting'])
  const card = views[0]
  expect(card).toMatchObject({ label: 'Waiting on human', order: 5, width: '2/3', minWidth: '1/2', needsYou: true })
})
