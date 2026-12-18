import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { SetUpAsks, VmRead, WarningsRead } from './calls.js'
import safe from './index.js'
import { SafePage } from './SafePage.js'

// The package's server part as a test answers it.
let warnings: WarningsRead
let vm: VmRead
let asks: SetUpAsks
let unpushed: { lines?: string[] }
const callComputer = vi.fn(async (name: string, _input: object): Promise<ModuleCallResult> => {
  const output = name === 'warnings' ? warnings : name === 'vm' ? vm : name === 'setUpAsks' ? asks : name === 'unpushed' ? unpushed : { ok: true }
  return { ok: true, output }
})

const room = { cpus: 8, memory: 16, freeDisk: 300 }

beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
  callComputer.mockClear()
  warnings = { items: [], whole: true, safeMode: true }
  vm = { vm: 'none', answers: false, room }
  asks = { size: { cpus: 4, memory: 8, disk: 100 } }
  unpushed = { lines: [] }
})
afterEach(cleanup)

const render = () => renderWithHost(<SafePage />, fakeHost('@openagt/safe', { callComputer }))
const calls = (name: string) => callComputer.mock.calls.filter(([called]) => called === name).map(([, input]) => input)

test('the module adds the page /safe, named Safe', () => {
  const [view] = safe.hooks['ui.view'] ?? []
  expect(view?.place === 'app.page' && [view.id, view.label]).toEqual(['safe', 'Safe'])
})

test('on top, how the computer stands; under it every warning, the critical ones first, each with how to end it', async () => {
  warnings = {
    whole: true,
    safeMode: true,
    items: [
      { id: 'reach:me-agent', words: '@me-agent can read **3** private repos', list: ['me/a', 'me/b', 'me/c'] },
      { id: 'gh:me', critical: true, words: 'Your own GitHub account @me is logged in with `gh`', fix: { label: 'Remove it', href: '/settings/accounts' } },
      { id: 'account:me', critical: true, words: '@me is in OpenAgent' },
    ],
  }
  render()
  expect((await screen.findByRole('status')).textContent).toBe('🛑2 critical warnings')
  const rows = within(screen.getByRole('region', { name: 'Warnings' }))
    .getAllByRole('listitem')
    .map(row => row.getAttribute('aria-label'))
  expect(rows).toEqual(['Your own GitHub account @me is logged in with `gh`', '@me is in OpenAgent', '@me-agent can read **3** private repos'])
  expect(screen.getByRole('link', { name: 'Remove it' }).getAttribute('href')).toBe('/settings/accounts')
  fireEvent.click(screen.getByRole('button', { name: 'Show all 3' }))
  expect(screen.getByText('me/b')).toBeTruthy()
})

test('"Check again" asks every check to look now', async () => {
  render()
  expect((await screen.findByRole('status')).textContent).toBe('✅No warnings')
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
  await waitFor(() => expect(calls('warnings')).toContainEqual({ again: true }))
})

test('with Safe Mode off nothing is checked, and its switch turns it on', async () => {
  warnings = { items: [], whole: true, safeMode: false }
  render()
  expect((await screen.findByRole('status')).textContent).toBe('⚪Safe Mode is off: nothing is checked')
  fireEvent.click(screen.getByRole('switch', { name: 'Safe Mode' }))
  await waitFor(() => expect(calls('setSafeMode')).toEqual([{ on: true }]))
})

test('the VM switch opens the set-up: half of the computer, changeable, the password once, and a recommendation under 4 GB of memory', async () => {
  asks = { size: { cpus: 4, memory: 8, disk: 100 }, password: ['install QEMU and passt'] }
  render()
  const toggle = await screen.findByRole('switch', { name: 'VM' })
  await waitFor(() => expect(toggle.getAttribute('aria-disabled')).not.toBe('true'))
  fireEvent.click(toggle)
  const dialog = await screen.findByRole('dialog', { name: 'Run your agents in a VM' })
  const memory = await within(dialog).findByLabelText('Memory (GB)')
  expect((memory as HTMLInputElement).value).toBe('8')
  expect(within(dialog).getByText('As the administrator, once, to install QEMU and passt. It is not saved.')).toBeTruthy()
  const start = within(dialog).getByRole('button', { name: 'Set up the VM' })
  expect(start.hasAttribute('disabled')).toBe(true)
  fireEvent.change(memory, { target: { value: '2' } })
  expect(within(dialog).getByText('We recommend at least 4 GB of memory and 10 GB of free disk.')).toBeTruthy()
  fireEvent.change(within(dialog).getByLabelText('Your password'), { target: { value: 'hunter2' } })
  fireEvent.click(start)
  await waitFor(() => expect(calls('setUp')).toEqual([{ size: { cpus: 4, memory: 2, disk: 100 }, password: 'hunter2' }]))
})

test('a set-up that runs, started in a terminal too, shows its steps in a dialog that closes, its step then in the row', async () => {
  vm = { vm: 'none', answers: false, room, doing: { what: 'set up', step: 'create' } }
  render()
  const dialog = await screen.findByRole('dialog', { name: 'Run your agents in a VM' })
  expect(within(dialog).getByText('This takes a few minutes. You can close this: it goes on.')).toBeTruthy()
  // Its own press, as the dialog's corner has one too.
  fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByText('Downloading Linux and making the VM')).toBeTruthy()
  const toggle = screen.getByRole('switch', { name: 'VM' })
  expect([toggle.getAttribute('aria-checked'), toggle.getAttribute('aria-disabled')]).toEqual(['true', 'true'])
})

test('a VM has its presses, and deleting it lists first the work in it that is pushed nowhere', async () => {
  vm = { vm: 'on', answers: true, room, size: { cpus: 4, memory: 8, disk: 100 } }
  unpushed = { lines: ['shop: 2 commits not pushed'] }
  render()
  expect(await screen.findByText('Running')).toBeTruthy()
  expect(screen.getByText('4 CPUs, 8 GB of memory, up to 100 GB of disk')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open the VM' }).getAttribute('href')).toBe('http://127.42.0.0:4200')
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  await waitFor(() => expect(calls('stop')).toEqual([{}]))
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  const dialog = await screen.findByRole('dialog', { name: 'Delete the VM?' })
  expect(await within(dialog).findByText('shop: 2 commits not pushed')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete the VM' }))
  await waitFor(() => expect(calls('remove')).toEqual([{}]))
})

test('in the VM, the page says agents are in one, with no switch for it', async () => {
  warnings = { items: [], whole: true, safeMode: true, vm: 'inside' }
  render()
  expect(await screen.findByText(/This OpenAgent runs in a VM/)).toBeTruthy()
  expect(screen.queryByRole('switch', { name: 'VM' })).toBeNull()
})

test("while the VM is on, the page recommends switching the computer's own automations off on their page, and switches nothing itself", async () => {
  warnings = { items: [], whole: true, safeMode: true, vm: 'on' }
  vm = { vm: 'on', answers: true, room, size: { cpus: 4, memory: 8, disk: 100 } }
  const host = fakeHost('@openagt/safe', { callComputer })
  renderWithHost(<SafePage />, host)
  const said = await screen.findByText(/Your automations on this computer still start agents here, outside the VM\. We recommend switching them off on the page/)
  expect(said.textContent).toBe('Your automations on this computer still start agents here, outside the VM. We recommend switching them off on the page Automations, and setting them up again in the VM.')
  const link = within(said).getByRole('link', { name: 'Automations' })
  expect(link.getAttribute('href')).toBe('/automations')
  fireEvent.click(link)
  expect(host.openPage).toHaveBeenCalledWith('automations')
  cleanup()
  forgetRemembered()
  warnings = { items: [], whole: true, safeMode: true, vm: 'off' }
  vm = { vm: 'off', answers: false, room, size: { cpus: 4, memory: 8, disk: 100 } }
  render()
  expect(await screen.findByText('Stopped')).toBeTruthy()
  await waitFor(() => expect(screen.queryByText(/Your automations on this computer/)).toBeNull())
})
