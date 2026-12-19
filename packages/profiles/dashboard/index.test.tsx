import { expect, test } from 'vitest'
import profiles from './index.js'

test('the module adds Settings › Agent profiles and the gear\'s first line', () => {
  const views = profiles.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['settings.section profiles', 'composer.control profile'])
  const [page, control] = views
  expect(page?.place === 'settings.section' && [page.title, page.order]).toEqual(['Agent profiles', 15])
  expect(control?.place === 'composer.control' && [control.at, control.order]).toEqual(['setup', 10])
})
