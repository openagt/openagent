import { expect, test } from 'vitest'
import cleanup from './index.js'

test('the module adds Settings › Cleanup', () => {
  const views = cleanup.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['settings.section cleanup'])
  const entry = views[0]
  expect(entry?.place === 'settings.section' && [entry.title, entry.order]).toEqual(['Cleanup', 44])
})
