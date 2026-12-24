import { expect, test } from 'vitest'
import profiles from './index.js'

test('the module adds Settings › Agent profiles, the gear\'s first line and the link at the menu\'s foot', () => {
  const views = profiles.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['settings.section agent-profiles', 'composer.control profile', 'composer.control defaults'])
  const [page, control, foot] = views
  expect(page?.place === 'settings.section' && [page.title, page.order]).toEqual(['Agent profiles', 15])
  expect(control?.place === 'composer.control' && [control.at, control.order]).toEqual(['setup', 10])
  expect(foot?.place === 'composer.control' && foot.at).toBe('foot')
})
