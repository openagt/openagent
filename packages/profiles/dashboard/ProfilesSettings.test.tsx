import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DropdownMenuCheckboxItem, SetupLine, forgetRemembered, type ModuleCallResult, type UiComposerControlProps } from '@openagt/ui/module'
import { fakeHost, mountedOf, openMenu, renderWithHost, type MountedView } from '@openagt/ui/module/testing'
import type { Profile } from './calls.js'
import { ProfilesSettings } from './ProfilesSettings.js'

// Settings › Agent profiles, its module's calls as a test answers them, beside one other module whose
// control of the message box leaves a plugin out: what a profile's editor draws and saves.

const DEFAULT: Profile = { id: 'default', name: 'Default', options: {} }
const REVIEWER: Profile = { id: 'reviewer', name: 'Reviewer', options: { plugins: { without: ['logs'] } } }
let listed = [DEFAULT, REVIEWER]
let saved: ModuleCallResult | Promise<ModuleCallResult> = { ok: true, output: { ok: true, id: 'social' } }
const callComputer = vi.fn(async (name: string, _input: object): Promise<ModuleCallResult> => {
  if (name === 'profiles') return { ok: true, output: listed }
  if (name === 'saveProfile') return saved
  if (name === 'removeProfile') return { ok: true, output: { ok: true } }
  return { ok: false, error: `no ${name} here` }
})
const sent = (name: string) => callComputer.mock.calls.filter(([called]) => called === name).map(([, input]) => input)
const host = fakeHost('@openagt/profiles', { callComputer })

/** Another module's line of the gear: whether runs get its plugin, as a tick in its list, and in a few words. */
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
const CONTROL: MountedView<'composer.control'> = { place: 'composer.control', id: 'logs', at: 'setup', View: LogsControl, package: '@acme/logs', module: 'logs', projects: ['p1'] }
/** How far a run's work may go, as another module offers it: "When it finishes". */
const level = (id: string, label: string) => ({ place: 'composer.auto' as const, id, label, package: '@acme/git', projects: ['p1'] })
const MODULES = mountedOf({ views: { 'composer.control': [CONTROL] }, options: { 'composer.auto': [level('commit', 'Commit'), level('pr', 'Open PR')] } })
const render = (item?: string) => renderWithHost(<ProfilesSettings projects={[]} {...(item !== undefined ? { item } : {})} />, host, MODULES)

beforeEach(() => {
  listed = [DEFAULT, REVIEWER]
  saved = { ok: true, output: { ok: true, id: 'social' } }
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
  callComputer.mockClear()
  host.openSettings.mockClear()
})

/** "New profile", once the profiles are read: before, it is there and takes no press. */
async function newProfilePress(): Promise<HTMLElement> {
  const press = await screen.findByRole('button', { name: 'New profile' })
  await waitFor(() => expect((press as HTMLButtonElement).disabled).toBe(false))
  return press
}

/** The profiles' rows, top to bottom, without what is said under one; `hidden`, also while a dialog over the page hides them. */
async function profileRows(hidden = false): Promise<HTMLElement[]> {
  const list = await screen.findByRole('list', { name: 'Agent profiles', hidden })
  return within(list).getAllByRole('listitem', { hidden }).filter(item => item.parentElement === list && item.classList.contains('group/row'))
}

describe('Settings › Agent profiles', () => {
  test("while the profiles are first read, rows' shapes stand where the profiles will, and the profiles take their place", async () => {
    let answer = () => {}
    callComputer.mockImplementationOnce(() => new Promise(resolve => (answer = () => resolve({ ok: true, output: listed }))))
    render()
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    answer()
    expect(await profileRows()).toHaveLength(2)
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  test('one row per profile, Default first and marked; under each, what its runs get, as the message box\'s controls say it; Default is never removed', async () => {
    render()
    const rows = await profileRows()
    expect(rows.map(row => row.querySelector('.font-medium')?.firstChild?.textContent)).toEqual(['Default', 'Reviewer'])
    expect(within(rows[0]!).getByText(/used unless you pick another/)).toBeTruthy()
    const facts = (row: HTMLElement) => row.querySelector('.text-faint-foreground')?.textContent
    await waitFor(() => expect([facts(rows[0]!), facts(rows[1]!)]).toEqual(['Every plugin·Commit', 'Without logs·Commit']))
    expect(within(rows[0]!).queryByRole('button', { name: 'Remove Default' })).toBeNull()
    expect(within(rows[1]!).getByRole('button', { name: 'Remove Reviewer' })).toBeTruthy()
  })

  test("a profile's editor draws the message box's controls on its options, each a row of a form, its pick at the right: a pick there is the profile's, saved under its own id", async () => {
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Reviewer' }))
    const editor = screen.getByRole('dialog', { name: 'Editing Reviewer' })
    // The line is a row: what it sets, then its pick, which says its value and opens its list.
    const pick = within(editor).getByRole('button', { name: 'Plugins' })
    expect(pick.textContent).toBe('Without logs')
    expect(pick.closest('div')!.textContent).toBe('PluginsWithout logs')
    await openMenu(pick)
    const tick = await screen.findByRole('menuitemcheckbox', { name: 'Plugin logs' })
    expect(tick.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(tick)
    await waitFor(() => expect(within(editor).getByText('Every plugin')).toBeTruthy())
    fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('saveProfile')).toEqual([{ id: 'reviewer', name: 'Reviewer', options: { plugins: { without: [] } } }]))
  })

  test('a new profile: its name, typed at once; saved with what its controls picked, and the list read again', async () => {
    render()
    fireEvent.click(await newProfilePress())
    const editor = screen.getByRole('dialog', { name: 'New profile' })
    await waitFor(() => expect(document.activeElement).toBe(within(editor).getByLabelText('Name')))
    fireEvent.change(within(editor).getByLabelText('Name'), { target: { value: 'Social Media' } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('saveProfile')).toEqual([{ name: 'Social Media', options: {} }]))
    await waitFor(() => expect(sent('profiles')).toHaveLength(2))
    expect(screen.queryByRole('dialog', { name: 'New profile' })).toBeNull()
  })

  test('after a new profile is saved, the focus goes to its row’s Edit once the list is read with it', async () => {
    render()
    fireEvent.click(await newProfilePress())
    fireEvent.change(within(screen.getByRole('dialog', { name: 'New profile' })).getByLabelText('Name'), { target: { value: 'Social' } })
    listed = [DEFAULT, REVIEWER, { id: 'social', name: 'Social', options: {} }]
    fireEvent.click(within(screen.getByRole('dialog', { name: 'New profile' })).getByRole('button', { name: 'Save' }))
    const edit = await screen.findByRole('button', { name: 'Edit Social' })
    await waitFor(() => expect(document.activeElement).toBe(edit))
  })

  test('the editor is a form: Enter in the name saves; with no name, Save says what it needs under the field and saves nothing', async () => {
    render()
    fireEvent.click(await newProfilePress())
    const editor = screen.getByRole('dialog', { name: 'New profile' })
    const name = within(editor).getByLabelText('Name') as HTMLInputElement
    fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    expect(name.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(name.getAttribute('aria-describedby')!)!.textContent).toBe('Give the profile a name.')
    expect(sent('saveProfile')).toEqual([])
    fireEvent.change(name, { target: { value: 'Social media' } })
    expect(name.getAttribute('aria-invalid')).toBe('false')
    fireEvent.submit(name.form!)
    await waitFor(() => expect(sent('saveProfile')).toEqual([expect.objectContaining({ name: 'Social media' })]))
  })

  test('a name OpenAgent refuses marks the field with the refusal; a refusal of something else leaves the field alone; while it saves, the field and Save keep the focus, and Save sends nothing more', async () => {
    let refuse = (_outcome: ModuleCallResult) => {}
    saved = new Promise(resolve => (refuse = resolve))
    render()
    fireEvent.click(await newProfilePress())
    const editor = screen.getByRole('dialog', { name: 'New profile' })
    const name = within(editor).getByLabelText('Name') as HTMLInputElement
    fireEvent.change(name, { target: { value: 'Default!' } })
    name.focus()
    fireEvent.submit(name.form!)
    const save = (await within(editor).findByRole('button', { name: 'Saving…' })) as HTMLButtonElement
    expect([name.disabled, name.readOnly, save.disabled, save.getAttribute('aria-disabled')]).toEqual([false, true, false, 'true'])
    fireEvent.click(save)
    expect(sent('saveProfile')).toHaveLength(1)
    await act(async () => refuse({ ok: true, output: { ok: false, error: 'There is a profile Default already: pick another name.', field: 'name' } }))
    await waitFor(() => expect(name.getAttribute('aria-invalid')).toBe('true'))
    expect(document.activeElement).toBe(name)
    expect(document.getElementById(name.getAttribute('aria-describedby')!)!.textContent).toBe('There is a profile Default already: pick another name.')
    fireEvent.change(name, { target: { value: 'Defaults' } })
    expect(name.getAttribute('aria-invalid')).toBe('false')
    saved = { ok: true, output: { ok: false, error: 'That profile is gone: make it again.' } }
    fireEvent.submit(name.form!)
    await screen.findByText('That profile is gone: make it again.')
    expect(name.getAttribute('aria-invalid')).toBe('false')
  })

  test('Cancel, Esc or the ✕ on an editor with something changed asks first: Cancel there keeps what was typed, Discard closes it; with nothing changed it closes at once', async () => {
    render()
    fireEvent.click(await newProfilePress())
    const editor = screen.getByRole('dialog', { name: 'New profile' })
    fireEvent.change(within(editor).getByLabelText('Name'), { target: { value: 'Reviewer two' } })
    fireEvent.keyDown(within(editor).getByLabelText('Name'), { key: 'Escape' })
    const asked = await screen.findByRole('alertdialog', { name: 'Discard the new profile?' })
    fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect((within(screen.getByRole('dialog', { name: 'New profile' })).getByLabelText('Name') as HTMLInputElement).value).toBe('Reviewer two')
    fireEvent.click(within(screen.getByRole('dialog', { name: 'New profile' })).getByRole('button', { name: 'Close' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New profile' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Edit Reviewer' }))
    fireEvent.keyDown(within(screen.getByRole('dialog', { name: 'Editing Reviewer' })).getByLabelText('Name'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(sent('saveProfile')).toEqual([])
  })

  test('a reload with a name typed asks first; once discarded, nothing is held', async () => {
    render()
    fireEvent.click(await newProfilePress())
    fireEvent.change(within(screen.getByRole('dialog', { name: 'New profile' })).getByLabelText('Name'), { target: { value: 'Backtest' } })
    const reload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(reload)
    expect(reload.defaultPrevented).toBe(true)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'New profile' })).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New profile' })).toBeNull())
    const after = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
  })

  test("Default's name is not for editing: the editor says what it is for in its place", async () => {
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Default' }))
    expect(screen.queryByLabelText('Name')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Editing Default' }).textContent).toMatch(/What every session starts with, unless you pick something else for it, or another profile\./)
  })

  test("the address that names a profile opens its editor, as \"Edit default choice\" does Default's; closed, the page's own address is back, so a reload does not open it again (#3072)", async () => {
    render('default')
    const editor = await screen.findByRole('dialog', { name: 'Editing Default' })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    fireEvent.click(within(editor).getByRole('button', { name: 'Cancel' }))
    expect(host.openSettings).toHaveBeenCalledWith('profiles')
  })

  test('"When it finishes" is a row of the editor: Default\'s where the profile picks none, a pick kept with the profile while another control changes the rest (#3072)', async () => {
    listed = [{ ...DEFAULT, options: { publish: 'pr' } }, REVIEWER]
    render()
    const rows = await profileRows()
    await waitFor(() => expect(rows[1]!.querySelector('.text-faint-foreground')?.textContent).toBe('Without logs·Open PR'))
    fireEvent.click(screen.getByRole('button', { name: 'Edit Reviewer' }))
    const editor = screen.getByRole('dialog', { name: 'Editing Reviewer' })
    expect(within(editor).getByText('What you leave as it is follows Default.')).toBeTruthy()
    const row = within(editor).getByRole('radiogroup', { name: 'When it finishes' })
    const on = () => within(row).getAllByRole('radio').find(level => level.getAttribute('aria-checked') === 'true')?.textContent
    expect(within(row).getAllByRole('radio').map(level => level.textContent)).toEqual(['Off', 'Commit', 'Open PR'])
    expect(on()).toBe('Open PR')
    fireEvent.click(within(row).getByRole('radio', { name: 'Commit' }))
    expect(on()).toBe('Commit')
    await openMenu(within(editor).getByRole('button', { name: 'Plugins' }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Plugin logs' }))
    fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('saveProfile')).toEqual([{ id: 'reviewer', name: 'Reviewer', options: { plugins: { without: [] }, publish: 'commit' } }]))
  })

  test('the editor is a dialog over the page: the profile’s row stays under it, and a click beside it closes nothing', async () => {
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Reviewer' }))
    const editor = screen.getByRole('dialog', { name: 'Editing Reviewer' })
    expect((await profileRows(true)).some(row => row.textContent?.startsWith('Reviewer'))).toBe(true)
    fireEvent.change(within(editor).getByLabelText('Name'), { target: { value: 'Reviewer two' } })
    const backdrop = document.querySelector('.fixed.inset-0')!
    for (const press of [fireEvent.pointerDown, fireEvent.mouseDown, fireEvent.pointerUp, fireEvent.mouseUp, fireEvent.click]) press(backdrop)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect((within(screen.getByRole('dialog', { name: 'Editing Reviewer' })).getByLabelText('Name') as HTMLInputElement).value).toBe('Reviewer two')
  })

  test('removing a profile asks first, then removes it and reads the list again; the focus its press leaves goes to "New profile"', async () => {
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Reviewer' }))
    listed = [DEFAULT]
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(sent('removeProfile')).toEqual([{ id: 'reviewer' }]))
    await waitFor(() => expect(screen.queryByText('Reviewer')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New profile' })))
  })
})
