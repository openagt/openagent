import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, mountedOf, renderWithHost } from '@openagt/ui/module/testing'
import type { SetUpAsks, VmRead, WarningsRead } from './calls.js'
import { ghSignOutAction } from './GhSignOut.js'
import safe from './index.js'
import { SafeBanner } from './SafeBanner.js'
import { SafeSettings } from './SafeSettings.js'

// The package's server part as a test answers it.
let warnings: WarningsRead
let vm: VmRead
let asks: SetUpAsks
let unpushed: { lines?: string[] }
const answer = async (name: string, _input: object): Promise<ModuleCallResult> => {
  const output = name === 'warnings' ? warnings : name === 'vm' ? vm : name === 'setUpAsks' ? asks : name === 'unpushed' ? unpushed : { ok: true }
  return { ok: true, output }
}
const callComputer = vi.fn(answer)

const room = { cpus: 8, memory: 16, freeDisk: 300 }

beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
  callComputer.mockReset()
  callComputer.mockImplementation(answer)
  warnings = { items: [], whole: true, safeMode: true }
  vm = { vm: 'none', answers: false, room }
  asks = { size: { cpus: 4, memory: 8, disk: 100 } }
  unpushed = { lines: [] }
})
afterEach(cleanup)

const render = () => renderWithHost(<SafeSettings />, fakeHost('@openagt/safe', { callComputer }))
const calls = (name: string) => callComputer.mock.calls.filter(([called]) => called === name).map(([, input]) => input)

test("the module adds the entry Safe to Settings, after Accounts and Team, and no page of its own", () => {
  const [view] = safe.hooks['ui.view'] ?? []
  expect(view?.place === 'settings.section' && [view.id, view.title, view.order]).toEqual(['safe', 'Safe', 43])
})

test('on top, how the computer stands; under it every warning, the critical ones first, each with how to end it', async () => {
  warnings = {
    whole: true,
    safeMode: true,
    items: [
      {
        id: 'reach:me-agent',
        words: '@me-agent can read **3** private repos',
        list: [
          { name: 'me/a', private: true, writes: true, own: true },
          { name: 'acme/b', private: true, writes: false, own: false },
          { name: 'vikejs/vike', private: false, writes: true, own: false },
        ],
      },
      { id: 'gh:me', critical: true, words: 'Your own GitHub account @me is signed in with `gh`', fix: { label: 'Remove it', href: '/settings/accounts' } },
      { id: 'account:me', critical: true, words: '@me is in OpenAgent' },
    ],
  }
  render()
  expect((await screen.findByRole('status')).textContent).toBe('🛑2 critical warnings')
  const list = within(screen.getByRole('region', { name: 'Warnings' }))
  expect(list.getByText('What your agents can access.')).toBeTruthy()
  const rows = list
    .getAllByRole('listitem')
    .map(row => row.getAttribute('aria-label'))
  expect(rows).toEqual(['Your own GitHub account @me is signed in with `gh`', '@me is in OpenAgent', '@me-agent can read **3** private repos'])
  expect(screen.getByRole('link', { name: 'Remove it' }).getAttribute('href')).toBe('/settings/accounts')
  fireEvent.click(screen.getByRole('button', { name: 'Show all 3' }))
  const table = screen.getByRole('table')
  expect(within(table).getAllByRole('row').map(row => [...row.querySelectorAll('th, td')].map(cell => cell.textContent))).toEqual([
    ['Repo', 'Repo visibility', 'Agent access'],
    ['me/a', '🔒 Private', '✏️ Read and write'],
    ['acme/b', '🔒 Private', '👀 Read only'],
    ['vikejs/vike', '🌐 Public', '✏️ Read and write'],
  ])
})

test('"Check again" asks every check to look now', async () => {
  render()
  expect((await screen.findByRole('status')).textContent).toBe('✅No warnings')
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
  await waitFor(() => expect(calls('warnings')).toContainEqual({ page: true, again: true }))
})

test('"Sign out" on the warning that `gh` is signed in asks first, naming the account', async () => {
  warnings = { whole: true, safeMode: true, items: [{ id: 'gh:ann', critical: true, words: 'Agents can use @ann', fix: { label: 'Sign out', action: 'gh-sign-out' } }] }
  const modules = mountedOf({ actions: { 'attention.fix': [{ ...ghSignOutAction, package: '@openagt/safe', module: 'safe', projects: [], computer: true }] } })
  renderWithHost(<SafeSettings />, fakeHost('@openagt/safe', { callComputer }), modules)
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
  expect(await screen.findByRole('alertdialog', { name: 'Sign out @ann?' })).toBeTruthy()
  expect(calls('ghSignOut')).toEqual([])
})

test('its confirm logs `gh` out of that account, and says so; a refusal stays in the dialog', async () => {
  const Dialog = ghSignOutAction.Dialog!
  const onDone = vi.fn()
  renderWithHost(<Dialog on={{ item: 'gh:ann' }} onDone={onDone} />, fakeHost('@openagt/safe', { callComputer }))
  callComputer.mockImplementationOnce(async () => ({ ok: true, output: { ok: false, error: 'Only @ann or @cy can sign it out.' } }))
  fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Sign out @ann?' })).getByRole('button', { name: 'Sign out' }))
  expect(await screen.findByText('Only @ann or @cy can sign it out.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await waitFor(() => expect(onDone.mock.calls).toEqual([[{ ok: true, said: '@ann is signed out.' }]]))
  expect(calls('ghSignOut')).toEqual([{ login: 'ann' }, { login: 'ann' }])
})

const GH = { id: 'gh:me', critical: true as const, words: 'Agents can use @me' }

test('with Safe Mode off this computer is checked all the same, and its switch, turned on, looks at everything now', async () => {
  warnings = { items: [GH], whole: true, safeMode: false }
  render()
  expect((await screen.findByRole('status')).textContent).toBe('🛑1 critical warning')
  expect(calls('warnings')).toEqual([{ page: true }])
  warnings = { ...warnings, safeMode: true }
  fireEvent.click(screen.getByRole('switch', { name: 'Safe Mode' }))
  await waitFor(() => expect(calls('setSafeMode')).toEqual([{ on: true }]))
  await waitFor(() => expect(calls('warnings')).toContainEqual({ page: true, again: true }))
  expect(await screen.findByText('Saved')).toBeTruthy()
})

test('Safe Mode switched off asks for no new look, and the red bar goes with it', async () => {
  warnings = { items: [GH], whole: true, safeMode: true }
  const withBar = (
    <>
      <SafeBanner shown={() => {}} pinned={false} />
      <SafeSettings />
    </>
  )
  renderWithHost(withBar, fakeHost('@openagt/safe', { callComputer }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  const toggle = screen.getByRole('switch', { name: 'Safe Mode' })
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
  // What the server answers the red bar with Safe Mode off: none of GitHub's.
  callComputer.mockImplementation(async (name, input) => ({ ok: true, output: name === 'warnings' ? { ...warnings, safeMode: false, items: 'page' in input ? [GH] : [] } : name === 'vm' ? vm : { ok: true } }))
  fireEvent.click(toggle)
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(screen.getAllByRole('status')[0]!.textContent).toBe('🛑1 critical warning')
  expect(calls('warnings').some(input => 'again' in input)).toBe(false)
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
  expect(within(dialog).getByText('Needed once, as administrator, to install QEMU and passt. It is not saved.')).toBeTruthy()
  const start = within(dialog).getByRole('button', { name: 'Set up the VM' })
  expect(start.hasAttribute('disabled')).toBe(true)
  fireEvent.change(memory, { target: { value: '2' } })
  expect(within(dialog).getByText('We recommend at least 4 GB of memory and 10 GB of free disk.')).toBeTruthy()
  fireEvent.change(within(dialog).getByLabelText('Your password on this computer'), { target: { value: 'hunter2' } })
  fireEvent.click(start)
  await waitFor(() => expect(calls('setUp')).toEqual([{ size: { cpus: 4, memory: 2, disk: 100 }, password: 'hunter2' }]))
})

test('a set-up that runs, started in a terminal too, shows its steps in a dialog that closes, its step then in the row', async () => {
  vm = { vm: 'none', answers: false, room, doing: { what: 'set up', step: 'create' } }
  render()
  const dialog = await screen.findByRole('dialog', { name: 'Run your agents in a VM' })
  expect(within(dialog).getByText('This takes a few minutes. It continues if you close this.')).toBeTruthy()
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

test('work on the VM that failed is said in its row, with what it was', async () => {
  vm = { vm: 'on', answers: true, room, size: { cpus: 4, memory: 8, disk: 100 }, failed: { what: 'resize', words: 'the disk is in use' } }
  render()
  expect(await screen.findByText('Could not resize the VM: the disk is in use')).toBeTruthy()
})

test('in the VM, it says agents are in one, with no switch for it', async () => {
  warnings = { items: [], whole: true, safeMode: true, vm: 'inside' }
  render()
  expect(await screen.findByText(/This OpenAgent runs in a VM/)).toBeTruthy()
  expect(screen.queryByRole('switch', { name: 'VM' })).toBeNull()
})

test("while the VM is on, it recommends switching the computer's own automations off on their page, and switches nothing itself", async () => {
  warnings = { items: [], whole: true, safeMode: true, vm: 'on' }
  vm = { vm: 'on', answers: true, room, size: { cpus: 4, memory: 8, disk: 100 } }
  const host = fakeHost('@openagt/safe', { callComputer })
  renderWithHost(<SafeSettings />, host)
  const said = await screen.findByText(/Your automations on this computer still start agents outside the VM\. We recommend switching them off on the/)
  expect(said.textContent).toBe('Your automations on this computer still start agents outside the VM. We recommend switching them off on the Automations page and setting them up again in the VM.')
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
