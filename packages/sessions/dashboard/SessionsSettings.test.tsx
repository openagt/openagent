import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { checked } from '../../ui/dashboard/test-controls.js'

// Settings › Sessions: whether sessions are named, and what their chat shows. The agent provider and model a session is on are its profile's (#3072).

// The person's preferences as OpenAgent stores them, and what the page saves, one call per switch.
const stored = vi.hoisted(() => ({ read: vi.fn(async (): Promise<object> => ({})), save: vi.fn(async (patch: object) => ({ ok: true as const, preferences: patch })) }))
vi.mock('../../ui/dashboard/rpc/preferences.js', async importOriginal => ({ ...(await importOriginal<object>()), onPreferences: stored.read, patchPreferences: stored.save }))
const { refreshPreferences } = await import('../../ui/dashboard/lib/preferences.js')
const { SessionsSettings } = await import('./SessionsSettings.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
  stored.save.mockClear()
})

/** Settings' section on a server part that keeps what is switched. */
function open({ refused, on = true }: { refused?: string; on?: boolean } = {}) {
  let naming = on
  const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'setNaming' && refused !== undefined) return { ok: false, error: refused }
    if (name === 'setNaming') naming = (input as { on: boolean }).on
    const output = { naming, setNaming: null }[name]
    return output === undefined ? { ok: false, error: `no ${name}` } : { ok: true, output }
  })
  renderWithHost(<SessionsSettings />, fakeHost('@openagt/sessions', { callComputer }))
  return { saves: () => callComputer.mock.calls.filter(([name]) => name === 'setNaming').map(([name, input]) => [name, input]) }
}

describe('Settings › Sessions', () => {
  test('"Name each session" is a switch, on until turned off; switching it, or a click on its name, saves it at once', async () => {
    const { saves } = open()
    const row = () => screen.getByRole('switch', { name: 'Name each session' })
    expect(checked(await screen.findByRole('switch', { name: 'Name each session' }))).toBe(true)
    // The agent provider and the model are the Default profile's to set, in one place: no row for them here.
    expect(screen.queryAllByRole('combobox')).toEqual([])
    fireEvent.click(row())
    await waitFor(() => expect(checked(row())).toBe(false))
    expect((await screen.findByRole('status')).textContent).toBe('Saved')
    fireEvent.click(screen.getByText('Name each session'))
    await waitFor(() => expect(checked(row())).toBe(true))
    expect(saves()).toEqual([
      ['setNaming', { on: false }],
      ['setNaming', { on: true }],
    ])
  })

  test('turned off, it is never shown on: there is no switch until its setting is read', async () => {
    open({ on: false })
    expect(screen.queryByRole('switch', { name: 'Name each session' })).toBeNull()
    expect(checked(await screen.findByRole('switch', { name: 'Name each session' }))).toBe(false)
  })

  test('a switch that could not be saved says why, and stays as it was', async () => {
    open({ refused: 'The settings could not be written.' })
    const row = () => screen.getByRole('switch', { name: 'Name each session' })
    fireEvent.click(await screen.findByRole('switch', { name: 'Name each session' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The settings could not be written.')
    expect([checked(row()), screen.queryByRole('status')]).toEqual([true, null])
  })

  test("the agent's thoughts and the steps of finished turns show as the person set; switching either, or a click on its name, saves that one setting at once", async () => {
    stored.read.mockResolvedValueOnce({ showThinking: false })
    refreshPreferences()
    open()
    const row = (name: string) => screen.getByRole('switch', { name })
    await waitFor(() => expect(checked(row('Show what the agent thought'))).toBe(false))
    await screen.findByRole('switch', { name: 'Name each session' })
    expect(screen.getAllByRole('switch').map(each => [each.getAttribute('aria-label'), checked(each)])).toEqual([
      ['Name each session', true],
      ['Show what the agent thought', false],
      ['Keep finished turns open', false],
    ])
    fireEvent.click(screen.getByText('Show what the agent thought'))
    await waitFor(() => expect(checked(row('Show what the agent thought'))).toBe(true))
    expect((await screen.findByRole('status')).textContent).toBe('Saved')
    fireEvent.click(row('Keep finished turns open'))
    await waitFor(() => expect(checked(row('Keep finished turns open'))).toBe(true))
    expect(stored.save.mock.calls).toEqual([[{ showThinking: true }], [{ turnsOpen: true }]])
  })
})
