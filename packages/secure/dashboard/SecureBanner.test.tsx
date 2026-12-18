import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { Warning, WarningsRead } from './calls.js'
import secure from './index.js'
import { SecureBanner } from './SecureBanner.js'

const GH: Warning = { id: 'gh:ann', critical: true, words: 'Agents can use @ann: `gh` is signed in on this computer.' }
const HERE: Warning = { id: 'outside-vm', critical: true, words: "Agents you run here don't run in the VM.", bar: "**NOT SECURE**: agents you run here don't run in the VM.", fix: { label: 'Open the VM', href: 'https://openagent.build' } }

let read: WarningsRead
const callComputer = vi.fn(async (name: string): Promise<ModuleCallResult> => ({ ok: true, output: name === 'warnings' ? read : { ok: true } }))

beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
  callComputer.mockClear()
})
afterEach(cleanup)

const render = () => {
  const host = fakeHost('@openagt/secure', { callComputer })
  const shown = vi.fn()
  renderWithHost(<SecureBanner shown={shown} pinned={false} />, host)
  return { host, shown }
}

test('the module puts its banner across the top of every page', () => {
  expect((secure.hooks['ui.view'] ?? []).map(view => `${view.place} ${view.id}`)).toEqual(['app.page secure', 'app.banner critical'])
})

test('it says how many critical warnings there are, and opens the page that says how to fix them; nothing closes it', async () => {
  read = { items: [GH, { ...GH, id: 'ssh:ann' }, { id: 'browser:Chrome', words: 'Chrome is signed in to GitHub on this computer.' }], whole: true, secureMode: true }
  const { host, shown } = render()
  const bar = await screen.findByRole('alert')
  // Its words in full, their markdown drawn by the module that draws it, here none.
  expect(within(bar).getByTitle('2 critical warnings: your agents can access your personal accounts.')).toBeTruthy()
  expect(shown).toHaveBeenLastCalledWith(true)
  expect(within(bar).getAllByRole('button')).toHaveLength(1)
  fireEvent.click(within(bar).getByRole('button', { name: 'See how to fix it' }))
  expect(host.openPage).toHaveBeenCalledWith('secure')
})

test('a warning with words of its own for the bar says them, its fix the press', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  read = { items: [GH, HERE], whole: true, secureMode: true, vm: 'on' }
  render()
  const bar = await screen.findByRole('alert')
  expect(within(bar).getByTitle("NOT SECURE: agents you run here don't run in the VM.")).toBeTruthy()
  fireEvent.click(within(bar).getByRole('button', { name: 'Open the VM' }))
  expect(open).toHaveBeenCalledWith('https://openagent.build', '_blank', 'noreferrer')
  open.mockRestore()
})

test('with nothing critical, there is no bar, and the shell is told so', async () => {
  read = { items: [{ id: 'browser:Chrome', words: 'Chrome is signed in to GitHub on this computer.' }], whole: true, secureMode: true }
  const { shown } = render()
  await waitFor(() => expect(callComputer).toHaveBeenCalledWith('warnings', {}))
  await waitFor(() => expect(shown).toHaveBeenLastCalledWith(false))
  expect(screen.queryByRole('alert')).toBeNull()
})
