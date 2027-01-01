import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DropdownMenuCheckboxItem, forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, mountedOf, openMenu, renderWithHost, type MountedView } from '@openagt/ui/module/testing'
import { SetupLine, type UiComposerControlProps } from '@openagt/sessions/parts'
import type { Profile } from './calls.js'
import { ProfilesSettings } from './ProfilesSettings.js'

// Settings › Agent profiles, its module's calls as a test answers them, beside one other module whose
// control of the message box leaves a plugin out: what a profile's rows draw and save.

const DEFAULT: Profile = { id: 'default', name: 'Default', options: {} }
const REVIEWER: Profile = { id: 'reviewer', name: 'Reviewer', options: { plugins: { without: ['logs'] } } }
let listed = [DEFAULT, REVIEWER]
let saved: ModuleCallResult | Promise<ModuleCallResult> = { ok: true, output: { ok: true, id: 'social' } }
const ANSWERS = async (name: string, _input: object): Promise<ModuleCallResult> => {
  if (name === 'profiles') return { ok: true, output: listed }
  if (name === 'saveProfile') return saved
  if (name === 'removeProfile') return { ok: true, output: { ok: true } }
  return { ok: false, error: `no ${name} here` }
}
const callComputer = vi.fn(ANSWERS)
const sent = (name: string) => callComputer.mock.calls.filter(([called]) => called === name).map(([, input]) => input)
const host = fakeHost('@openagt/profiles', { callComputer })

/** Another module's line of the gear: whether sessions get its plugin, as a tick in its list, and in a few words. */
function LogsControl({ options, onChange, say }: UiComposerControlProps) {
  const without = options.plugins?.without ?? []
  const off = without.includes('logs')
  useEffect(() => say({ words: off ? 'Without logs' : 'Every plugin' }), [say, off])
  return (
    <SetupLine icon={null} label="Plugins" value={off ? 'Without logs' : 'Every plugin'}>
      <DropdownMenuCheckboxItem checked={!off} onCheckedChange={() => onChange({ ...options, plugins: { without: off ? [] : ['logs'] } })}>
        Plugin logs
      </DropdownMenuCheckboxItem>
    </SetupLine>
  )
}
/** One more module's line: the account sessions work as, one press; Default's said where the profile picks none. */
function AccountControl({ options, defaults, onChange, busy }: UiComposerControlProps) {
  const under = defaults?.github?.account
  return (
    <button type="button" disabled={busy} onClick={() => onChange({ ...options, github: { account: 'octo' } })}>
      {options.github?.account ?? (under !== undefined ? `${under}, as Default` : 'No account')}
    </button>
  )
}
const CONTROL: MountedView<'composer.control'> = { place: 'composer.control', id: 'logs', at: 'setup', View: LogsControl, package: '@acme/logs', module: 'logs', projects: ['p1'] }
/** How far a session's work may go, as another module offers it: "When it finishes". */
const level = (id: string, label: string) => ({ place: 'composer.auto' as const, id, label, package: '@acme/git', projects: ['p1'] })
const MODULES = mountedOf({
  views: { 'composer.control': [CONTROL, { ...CONTROL, id: 'accounts', View: AccountControl, package: '@acme/accounts', module: 'accounts' }] },
  options: { 'composer.auto': [level('commit', 'Commit'), level('pr', 'Open PR')] },
})
const render = () => renderWithHost(<ProfilesSettings />, host, MODULES)

beforeEach(() => {
  listed = [DEFAULT, REVIEWER]
  saved = { ok: true, output: { ok: true, id: 'social' } }
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
  callComputer.mockClear()
  window.history.replaceState(null, '', '/')
})

/** A profile's part of the page, once the profiles are read. */
const section = (name: string) => screen.findByRole('region', { name })
const nameOf = (part: HTMLElement) => within(part).getByLabelText('Name') as HTMLInputElement

/** "New agent profile" pressed: it stands under Default once the profiles are read. */
async function newProfile(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'New agent profile' }))
  return section('New agent profile')
}

describe('Settings › Agent profiles', () => {
  test("while the profiles are first read, rows' shapes stand where the profiles will, and the profiles take their place", async () => {
    let answer = () => {}
    callComputer.mockImplementationOnce(() => new Promise(resolve => (answer = () => resolve({ ok: true, output: listed }))))
    render()
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    answer()
    await section('Reviewer')
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  test('every profile stands open on the page, Default first, with no dialog and nothing to press to edit it (#3078); Default has no name to change, and is never removed', async () => {
    render()
    await section('Default')
    expect(screen.getAllByRole('region').map(part => part.querySelector('h2, h3')?.textContent)).toEqual(['Default', 'Reviewer'])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull()
    const [first, reviewer] = [await section('Default'), await section('Reviewer')]
    expect(within(first).getByRole('button', { name: 'Plugins' }).textContent).toBe('Every plugin')
    expect(within(reviewer).getByRole('button', { name: 'Plugins' }).textContent).toBe('Without logs')
    expect(within(first).queryByLabelText('Name')).toBeNull()
    expect(within(first).queryByRole('button', { name: 'Remove Default' })).toBeNull()
    expect(nameOf(reviewer).value).toBe('Reviewer')
    expect(within(reviewer).getByRole('button', { name: 'Remove Reviewer' })).toBeTruthy()
  })

  test('Default stands first wherever the list has it, then "New agent profile" and the profile being named, then the others (#3110)', async () => {
    listed = [REVIEWER, DEFAULT]
    render()
    await newProfile()
    const regions = screen.getAllByRole('region')
    const press = screen.getByRole('button', { name: 'New agent profile' })
    const marks = [...document.querySelectorAll('*')].flatMap(part => (regions.includes(part as HTMLElement) ? [part.querySelector('h2, h3')!.textContent] : part === press ? ['+'] : []))
    expect(marks).toEqual(['Default', '+', 'New agent profile', 'Reviewer'])
  })

  test('what an agent profile is stands under "New agent profile", as the description of that button (#3131)', async () => {
    render()
    const button = await screen.findByRole('button', { name: 'New agent profile' })
    const about = screen.getByText('Create agent profiles so that you can choose between different sets of agent settings when starting a new agent session.')
    expect(button.getAttribute('aria-describedby')).toBe(about.id)
    expect(about.parentElement).toBe(button.parentElement)
  })

  test("a profile's heading is a link to it (#3078): a press names it in the address, with no step to go Back over", async () => {
    render()
    const link = within(await section('Reviewer')).getByRole('link', { name: 'Reviewer' })
    expect(link.getAttribute('href')).toBe('#reviewer')
    expect(document.getElementById('reviewer')!.contains(link)).toBe(true)
    expect(screen.getByRole('link', { name: 'Default' }).getAttribute('href')).toBe('#default')
    const steps = window.history.length
    fireEvent.click(link)
    expect([window.location.hash, window.history.length]).toEqual(['#reviewer', steps])
  })

  test("a pick shows at once and is saved at once, under the profile's own id, without its name", async () => {
    let answer = (_outcome: ModuleCallResult) => {}
    saved = new Promise(resolve => (answer = resolve))
    render()
    const reviewer = await section('Reviewer')
    const pick = within(reviewer).getByRole('button', { name: 'Plugins' })
    expect(pick.closest('div')!.textContent).toBe('PluginsWithout logs')
    await openMenu(pick)
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Plugin logs' }))
    await waitFor(() => expect(pick.textContent).toBe('Every plugin'))
    await waitFor(() => expect(sent('saveProfile')).toEqual([{ id: 'reviewer', options: { plugins: { without: [] } } }]))
    listed = [DEFAULT, { ...REVIEWER, options: { plugins: { without: [] } } }]
    await act(async () => answer({ ok: true, output: { ok: true, id: 'reviewer' } }))
    // Read as the page opened, before the pick was saved, and after.
    await waitFor(() => expect(sent('profiles')).toHaveLength(3))
    expect(pick.textContent).toBe('Every plugin')
  })

  test('a pick leaves what another device picked in the same profile since this page read it', async () => {
    render()
    const reviewer = await section('Reviewer')
    listed = [DEFAULT, { ...REVIEWER, options: { plugins: { without: ['logs'] }, publish: 'commit' } }]
    fireEvent.click(within(reviewer).getByRole('button', { name: /No account/ }))
    await waitFor(() => expect(sent('saveProfile')).toEqual([{ id: 'reviewer', options: { plugins: { without: ['logs'] }, publish: 'commit', github: { account: 'octo' } } }]))
  })

  test('a pick, "When it finishes" and a name each say "Saved" in their own row once they are stored, and nowhere else; one that could not be saved says nothing (#3142)', async () => {
    render()
    const reviewer = await section('Reviewer')
    const confirmed = () => within(document.body).queryAllByText('Saved').map(mark => mark.closest('[data-setup-line]')?.getAttribute('data-setup-line'))
    await openMenu(within(reviewer).getByRole('button', { name: 'Plugins' }))
    expect(confirmed()).toEqual([])
    // The list is drawn over the page, not in the row it was opened from.
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Plugin logs' }))
    await waitFor(() => expect(confirmed()).toEqual(['Plugins']))
    fireEvent.click(within(reviewer).getByRole('radio', { name: 'Open PR' }))
    await waitFor(() => expect(confirmed()).toEqual(['When it finishes']))
    fireEvent.change(nameOf(reviewer), { target: { value: 'Careful' } })
    fireEvent.click(within(reviewer).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(confirmed()).toEqual(['Name']))
    saved = { ok: true, output: { ok: false, error: 'That agent profile was removed. Create it again.' } }
    fireEvent.click(within(reviewer).getByRole('radio', { name: 'Off' }))
    await within(reviewer).findByRole('alert')
    expect(confirmed()).toEqual([])
  })

  test('two picks in a row: the second goes once the first is saved, with both in it, and stays shown meanwhile', async () => {
    const answers: ((outcome: ModuleCallResult) => void)[] = []
    callComputer.mockImplementation(async (name: string) => (name === 'saveProfile' ? new Promise(resolve => answers.push(resolve)) : { ok: true, output: listed }))
    try {
      render()
      const first = await section('Default')
      fireEvent.click(within(first).getByRole('button', { name: 'No account' }))
      await openMenu(within(first).getByRole('button', { name: 'Plugins' }))
      fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Plugin logs' }))
      await waitFor(() => expect(sent('saveProfile')).toEqual([{ id: 'default', options: { github: { account: 'octo' } } }]))
      listed = [{ ...DEFAULT, options: { github: { account: 'octo' } } }, REVIEWER]
      await act(async () => answers[0]!({ ok: true, output: { ok: true, id: 'default' } }))
      await waitFor(() => expect(sent('saveProfile')[1]).toEqual({ id: 'default', options: { github: { account: 'octo' }, plugins: { without: ['logs'] } } }))
      expect(within(first).getByRole('button', { name: 'Plugins' }).textContent).toBe('Without logs')
    } finally {
      callComputer.mockImplementation(ANSWERS)
    }
  })

  test('"When it finishes" is a row of every profile: Default\'s where the profile picks none, a pick saved at once and kept while another control changes the rest (#3072)', async () => {
    listed = [{ ...DEFAULT, options: { publish: 'pr' } }, REVIEWER]
    render()
    const reviewer = await section('Reviewer')
    const row = within(reviewer).getByRole('radiogroup', { name: 'When it finishes' })
    const on = () => within(row).getAllByRole('radio').find(one => one.getAttribute('aria-checked') === 'true')?.textContent
    expect(within(row).getAllByRole('radio').map(one => one.textContent)).toEqual(['Off', 'Commit', 'Open PR'])
    expect(on()).toBe('Open PR')
    listed = [listed[0]!, { ...REVIEWER, options: { ...REVIEWER.options, publish: 'commit' } }]
    fireEvent.click(within(row).getByRole('radio', { name: 'Commit' }))
    expect(on()).toBe('Commit')
    await waitFor(() => expect(sent('saveProfile')).toEqual([{ id: 'reviewer', options: { plugins: { without: ['logs'] }, publish: 'commit' } }]))
    fireEvent.click(within(reviewer).getByRole('button', { name: 'No account' }))
    await waitFor(() => expect(sent('saveProfile')[1]).toEqual({ id: 'reviewer', options: { plugins: { without: ['logs'] }, github: { account: 'octo' }, publish: 'commit' } }))
  })

  test('a control is given what Default has, beside what the profile picks itself; in Default, nothing stands under its own (#3072)', async () => {
    listed = [{ ...DEFAULT, options: { github: { account: 'ada-agent' }, publish: 'pr' } }, REVIEWER]
    render()
    expect(within(await section('Default')).getByRole('button', { name: 'ada-agent' })).toBeTruthy()
    expect(within(await section('Reviewer')).getByRole('button', { name: 'ada-agent, as Default' })).toBeTruthy()
  })

  test('a pick that could not be saved goes back to what is saved, and why is said under the rows', async () => {
    saved = { ok: true, output: { ok: false, error: 'That agent profile was removed. Create it again.' } }
    render()
    const reviewer = await section('Reviewer')
    fireEvent.click(within(reviewer).getByRole('button', { name: 'No account' }))
    expect(within(reviewer).getByRole('button', { name: 'octo' })).toBeTruthy()
    expect((await within(reviewer).findByRole('alert')).textContent).toBe('That agent profile was removed. Create it again.')
    expect(await within(reviewer).findByRole('button', { name: 'No account' })).toBeTruthy()
  })

  test('a name is saved by its Save or Enter, alone; as it stands, Save has nothing to do', async () => {
    render()
    const reviewer = await section('Reviewer')
    const save = within(reviewer).getByRole('button', { name: 'Save' })
    fireEvent.click(save)
    expect([save.getAttribute('aria-disabled'), sent('saveProfile')]).toEqual(['true', []])
    fireEvent.change(nameOf(reviewer), { target: { value: 'Careful' } })
    expect(save.getAttribute('aria-disabled')).toBeNull()
    listed = [DEFAULT, { ...REVIEWER, name: 'Careful' }]
    fireEvent.submit(nameOf(reviewer).form!)
    await waitFor(() => expect(sent('saveProfile')).toEqual([{ id: 'reviewer', name: 'Careful' }]))
    expect(nameOf(await section('Careful')).value).toBe('Careful')
  })

  test('a new profile: its name first, typed at once; saved, it stands among the others with its rows, and its heading has the focus', async () => {
    render()
    const made = await newProfile()
    expect(document.activeElement).toBe(nameOf(made))
    expect(within(made).queryByRole('button', { name: 'Plugins' })).toBeNull()
    fireEvent.change(nameOf(made), { target: { value: 'Social' } })
    listed = [DEFAULT, REVIEWER, { id: 'social', name: 'Social', options: {} }]
    fireEvent.click(within(made).getByRole('button', { name: 'Save' }))
    const social = await section('Social')
    expect(sent('saveProfile')).toEqual([{ name: 'Social' }])
    expect(within(social).getByRole('button', { name: 'Plugins' })).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(within(social).getByRole('link', { name: 'Social' })))
    expect(screen.queryByRole('region', { name: 'New agent profile' })).toBeNull()
  })

  test('a new profile canceled leaves nothing, and the focus goes back to "New agent profile"; pressed again while one is named, it goes to that name', async () => {
    render()
    const made = await newProfile()
    const press = screen.getByRole('button', { name: 'New agent profile' })
    press.focus()
    fireEvent.click(press)
    expect(document.activeElement).toBe(nameOf(made))
    fireEvent.click(within(made).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('region', { name: 'New agent profile' })).toBeNull()
    expect(document.activeElement).toBe(press)
    expect(sent('saveProfile')).toEqual([])
  })

  test('a refused name marks the field and says why under it, until it is typed on; while it saves, the field and Save keep the focus, and Save sends nothing more', async () => {
    let refuse = (_outcome: ModuleCallResult) => {}
    saved = new Promise(resolve => (refuse = resolve))
    render()
    const made = await newProfile()
    const name = nameOf(made)
    fireEvent.change(name, { target: { value: 'Default!' } })
    fireEvent.submit(name.form!)
    const save = (await within(made).findByRole('button', { name: 'Saving…' })) as HTMLButtonElement
    expect([name.disabled, name.readOnly, save.disabled, save.getAttribute('aria-disabled')]).toEqual([false, true, false, 'true'])
    fireEvent.click(save)
    expect(sent('saveProfile')).toHaveLength(1)
    await act(async () => refuse({ ok: true, output: { ok: false, error: 'There is already an agent profile named Default. Pick another name.' } }))
    await waitFor(() => expect(name.getAttribute('aria-invalid')).toBe('true'))
    expect(document.activeElement).toBe(name)
    expect(document.getElementById(name.getAttribute('aria-describedby')!)!.textContent).toBe('There is already an agent profile named Default. Pick another name.')
    fireEvent.change(name, { target: { value: 'Defaults' } })
    expect(name.getAttribute('aria-invalid')).toBe('false')
    expect(within(made).queryByRole('alert')).toBeNull()
  })

  test('removing a profile asks first, then removes it and reads the list again; the focus its press leaves goes to "New agent profile"', async () => {
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Reviewer' }))
    listed = [DEFAULT]
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(sent('removeProfile')).toEqual([{ id: 'reviewer' }]))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Reviewer' })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New agent profile' })))
  })
})
