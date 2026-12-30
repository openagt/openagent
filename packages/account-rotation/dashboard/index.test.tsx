import { expect, test } from 'vitest'
import accountRotation from './index.js'

test("the module fills the coding agent accounts card's places: its Add, an agent's press for an account, and an account's name and presses", () => {
  const views = accountRotation.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}${'at' in view ? ` ${view.at}` : ''}`)).toEqual(['accounts.add add', 'accounts.connect connect', 'accounts.account name name', 'accounts.account presses press'])
})
