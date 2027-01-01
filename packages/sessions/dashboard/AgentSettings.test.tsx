import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { checked } from '../../ui/dashboard/test-controls.js'
import { AgentSettings } from './AgentSettings.js'

// Settings › Coding agent: whether sessions are named. The agent and model a session is on are its profile's (#3072).

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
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
  renderWithHost(<AgentSettings />, fakeHost('@openagt/sessions', { callComputer }))
  return { saves: () => callComputer.mock.calls.filter(([name]) => name === 'setNaming').map(([name, input]) => [name, input]) }
}

describe('Settings › Coding agent', () => {
  test('"Name each session" is a switch, on until turned off; switching it, or a click on its name, saves it at once', async () => {
    const { saves } = open()
    const row = () => screen.getByRole('switch', { name: 'Name each session' })
    expect(checked(await screen.findByRole('switch'))).toBe(true)
    // The coding agent and the model are the Default profile's to set, in one place: no row for them here.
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
    expect(screen.queryByRole('switch')).toBeNull()
    expect(checked(await screen.findByRole('switch', { name: 'Name each session' }))).toBe(false)
  })

  test('a switch that could not be saved says why, and stays as it was', async () => {
    open({ refused: 'The settings could not be written.' })
    const row = () => screen.getByRole('switch', { name: 'Name each session' })
    fireEvent.click(await screen.findByRole('switch'))
    expect((await screen.findByRole('alert')).textContent).toBe('The settings could not be written.')
    expect([checked(row()), screen.queryByRole('status')]).toEqual([true, null])
  })
})
