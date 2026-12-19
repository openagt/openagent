import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { forgetRemembered } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { AgentUpdates, agentsUpToDate } from './AgentUpdates.js'

// The coding agents' part of Settings › Updates: each with its version, up to date or with the press that updates it.

/** The server part's `updates` and `update`, which the part reads and presses through. */
const calls = { updates: vi.fn(), update: vi.fn() }

function render(ui: ReactElement) {
  const callComputer = vi.fn(async (name: string, input: object) => {
    if (name === 'updates') return { ok: true as const, output: await calls.updates() }
    if (name === 'update') return { ok: true as const, output: await calls.update(input) }
    return { ok: false as const, error: `no ${name}` }
  })
  return renderWithHost(ui, fakeHost('@openagt/agent-driver', { callComputer }))
}

const CODEX = { agent: 'codex', label: 'Codex', installed: '0.144.4', latest: '0.166.0', behind: true, command: 'codex update' }
const CLAUDE = { agent: 'claude-code', label: 'Claude Code', installed: '2.1.300', latest: '2.1.314', behind: true, command: 'claude update' }
const CODEX_NOW = { ...CODEX, installed: '0.166.0', behind: false }

afterEach(() => {
  cleanup()
  forgetRemembered()
  for (const fn of Object.values(calls)) fn.mockReset()
})

test('an agent behind is said with both versions; its press runs the update, then it is up to date', async () => {
  calls.updates.mockResolvedValueOnce([CODEX]).mockResolvedValue([CODEX_NOW])
  calls.update.mockResolvedValue({ ok: true, version: '0.166.0' })
  render(<AgentUpdates />)
  expect(await screen.findByText('0.166.0 is out. This computer has 0.144.4.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Update Codex' }))
  await waitFor(() => expect(screen.queryByText(/is out/)).toBeNull())
  expect(calls.update).toHaveBeenCalledWith({ agent: 'codex' })
  expect(screen.getByText('Up to date')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})

test('an update that fails says why, and the line stays', async () => {
  calls.updates.mockResolvedValue([CLAUDE])
  calls.update.mockResolvedValue({ ok: false, error: 'Could not reach the update server' })
  render(<AgentUpdates />)
  fireEvent.click(await screen.findByRole('button', { name: 'Update Claude Code' }))
  expect(await screen.findByText('Could not reach the update server')).toBeTruthy()
  expect(screen.getByText('2.1.314 is out. This computer has 2.1.300.')).toBeTruthy()
})

test('an update that worked is under way until the new version is read, then says it', async () => {
  let answer: (value: unknown) => void = () => {}
  calls.updates.mockResolvedValueOnce([CODEX]).mockReturnValue(new Promise(resolve => (answer = resolve)))
  calls.update.mockResolvedValue({ ok: true, version: '0.166.0' })
  render(<AgentUpdates />)
  fireEvent.click(await screen.findByRole('button', { name: 'Update Codex' }))
  await waitFor(() => expect(calls.updates).toHaveBeenCalledTimes(2))
  expect(screen.getByRole('button', { name: 'Updating…' })).toBeTruthy()
  answer([CODEX_NOW])
  expect(await screen.findByText('Updated to 0.166.0')).toBe(screen.getByRole('status'))
  expect(screen.queryByRole('button')).toBeNull()
})

test('a failed update says what failed and what to do before the program\'s line; the press keeps the focus throughout', async () => {
  calls.updates.mockResolvedValue([CLAUDE])
  let fail: (value: unknown) => void = () => {}
  calls.update.mockReturnValue(new Promise(resolve => (fail = resolve)))
  render(<AgentUpdates />)
  const press = await screen.findByRole('button', { name: 'Update Claude Code' })
  press.focus()
  fireEvent.click(press)
  expect(await screen.findByRole('button', { name: 'Updating…' })).toBe(document.activeElement)
  fail({ ok: false, error: "Error: EACCES: permission denied, mkdir '/usr/lib/node_modules/@anthropic-ai'" })
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe("Claude Code could not be updated. Run this in a terminal to see why, or try again:claude updateError: EACCES: permission denied, mkdir '/usr/lib/node_modules/@anthropic-ai'")
  // The command to run comes with the press that copies it, as every command on the page does.
  expect(within(alert).getByRole('button', { name: 'Copy the command' })).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Update Claude Code' }))
})

test('once the focused press worked, the focus is on the line that says the version it installed', async () => {
  calls.updates.mockResolvedValueOnce([CODEX]).mockResolvedValue([CODEX_NOW])
  calls.update.mockResolvedValue({ ok: true, version: '0.166.0' })
  render(<AgentUpdates />)
  const press = await screen.findByRole('button', { name: 'Update Codex' })
  press.focus()
  fireEvent.click(press)
  await screen.findByText('Updated to 0.166.0')
  await waitFor(() => expect(screen.getByRole('status')).toBe(document.activeElement))
})

test('a focus put elsewhere while the update runs stays there once it worked', async () => {
  calls.updates.mockResolvedValueOnce([CODEX]).mockResolvedValue([CODEX_NOW])
  let done: (value: unknown) => void = () => {}
  calls.update.mockReturnValue(new Promise(resolve => (done = resolve)))
  render(
    <>
      <AgentUpdates />
      <button type="button">Elsewhere</button>
    </>,
  )
  const press = await screen.findByRole('button', { name: 'Update Codex' })
  press.focus()
  fireEvent.click(press)
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
  elsewhere.focus()
  done({ ok: true, version: '0.166.0' })
  expect((await screen.findByText('Updated to 0.166.0')).getAttribute('role')).toBe('status')
  expect(document.activeElement).toBe(elsewhere)
})

test('each agent on this computer has its version and that it is up to date; one npm did not answer for says so, with no check; with no agent here, nothing', async () => {
  calls.updates.mockResolvedValue([CODEX_NOW, { agent: 'claude-code', label: 'Claude Code', installed: '2.1.300', behind: false, command: 'claude update' }])
  render(<AgentUpdates />)
  const part = await screen.findByRole('region', { name: 'Coding agents' })
  const [codex, claude] = within(part).getAllByRole('listitem')
  expect(codex!.textContent).toBe('Codex0.166.0Up to date')
  expect(claude!.textContent).toBe('Claude Code2.1.300. npm did not say whether a newer one is out.')
  cleanup()
  calls.updates.mockReset().mockResolvedValue([])
  const { container } = render(<AgentUpdates />)
  await waitFor(() => expect(calls.updates).toHaveBeenCalled())
  expect(container.textContent).toBe('')
})

test('all is up to date once every agent here is known to be at its newest', async () => {
  const said = (agents: unknown[]) => agentsUpToDate(fakeHost('@openagt/agent-driver', { callComputer: async () => ({ ok: true, output: agents }) }))
  expect(await said([CODEX_NOW])).toBe(true)
  expect(await said([CODEX_NOW, CLAUDE])).toBe(false)
  expect(await said([{ ...CODEX_NOW, latest: undefined }])).toBe(false)
  expect(await said([])).toBe(true)
})

test('an update another tab or computer started says "Updating…" here too, with a spinner, and takes no second press', async () => {
  calls.updates.mockResolvedValue([{ ...CODEX, updating: true }])
  render(<AgentUpdates />)
  const press = await screen.findByRole('button', { name: 'Updating…' })
  expect(press.querySelector('svg.animate-spin')).toBeTruthy()
  fireEvent.click(press)
  expect(calls.update).not.toHaveBeenCalled()
})
