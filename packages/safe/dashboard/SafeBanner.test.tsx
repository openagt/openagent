import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { Warning, WarningsRead } from './calls.js'
import safe from './index.js'
import { SafeBanner } from './SafeBanner.js'

const GH: Warning = { id: 'gh:ann', critical: true, words: 'Agents can use @ann: `gh` is signed in on this computer.' }
const HERE: Warning = { id: 'outside-vm', critical: true, words: 'Agents you start in this OpenAgent run outside the VM.', bar: '**NOT SAFE**: agents you start in this OpenAgent run outside the VM.', fix: { label: 'Open the VM', href: 'http://127.42.0.0:4200' } }

let read: WarningsRead
const callComputer = vi.fn(async (name: string): Promise<ModuleCallResult> => ({ ok: true, output: name === 'warnings' ? read : { ok: true } }))

beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
  callComputer.mockClear()
})
afterEach(cleanup)

const render = () => {
  const host = fakeHost('@openagt/safe', { callComputer })
  const shown = vi.fn()
  renderWithHost(<SafeBanner shown={shown} pinned={false} />, host)
  return { host, shown }
}

test('the module puts its banner across the top of every page', () => {
  expect((safe.hooks['ui.view'] ?? []).map(view => `${view.place} ${view.id}`)).toEqual(['settings.section safe', 'app.banner critical'])
})

test('it says how many critical warnings there are, and opens Settings › Safe, which says how to fix them; nothing closes it', async () => {
  read = { items: [GH, { ...GH, id: 'ssh:ann' }, { id: 'browser:Chrome', words: 'Chrome is signed in to GitHub on this computer.' }], whole: true, safeMode: true }
  const { host, shown } = render()
  const bar = await screen.findByRole('alert')
  // Its words in full, their markdown drawn by the module that draws it, here none.
  expect(within(bar).getByTitle('2 critical warnings: your agents can access your personal accounts.')).toBeTruthy()
  await waitFor(() => expect(shown).toHaveBeenLastCalledWith(true))
  expect(within(bar).queryAllByRole('button')).toHaveLength(0)
  // A link to the entry: a Ctrl+click is the browser's, a new tab; a plain click opens it here.
  const press = within(bar).getByRole('link', { name: 'See how to fix it' })
  expect(press.getAttribute('href')).toBe('/settings/safe')
  fireEvent.click(press, { ctrlKey: true })
  expect(host.openSettings).not.toHaveBeenCalled()
  fireEvent.click(press)
  expect(host.openSettings).toHaveBeenCalledWith('safe')
})

test('a warning with words of its own for the bar says them, its fix the press', async () => {
  read = { items: [GH, HERE], whole: true, safeMode: true, vm: 'on' }
  render()
  const bar = await screen.findByRole('alert')
  expect(within(bar).getByTitle('NOT SAFE: agents you start in this OpenAgent run outside the VM.')).toBeTruthy()
  // Another site's page: a link that opens in a tab of its own.
  const press = within(bar).getByRole('link', { name: 'Open the VM' })
  expect([press.getAttribute('href'), press.getAttribute('target')]).toEqual(['http://127.42.0.0:4200', '_blank'])
})

test('with nothing critical, there is no bar, and the shell is told so', async () => {
  read = { items: [{ id: 'browser:Chrome', words: 'Chrome is signed in to GitHub on this computer.' }], whole: true, safeMode: true }
  const { shown } = render()
  await waitFor(() => expect(callComputer).toHaveBeenCalledWith('warnings', {}))
  await waitFor(() => expect(shown).toHaveBeenLastCalledWith(false))
  expect(screen.queryByRole('alert')).toBeNull()
})
