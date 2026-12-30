import { expect, test } from 'vitest'
import computerResources from './index.js'

test('the module adds the card, on the Overview of every project alone, and its page, which no row of the sidebar lists', () => {
  const views = computerResources.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['app.page computer', 'overview.card this-computer'])
  const [page, card] = views
  expect(page?.place === 'app.page' && page.unlisted).toBe(true)
  expect(card?.place === 'overview.card' && !card.notice && card.showOnlyWhenNoProjectSelected).toBe(true)
})
