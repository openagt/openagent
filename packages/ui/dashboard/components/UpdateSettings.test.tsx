import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TeamContext, type TeamState } from '../lib/team.js'

// Settings › Updates (#2452): the commit that runs, the owner's Update now, and the update's steps to its end.

const update = vi.hoisted(() => ({ onCheckoutUpdate: vi.fn(), startCheckoutUpdate: vi.fn(), onKeepLatest: vi.fn(), setKeepLatest: vi.fn() }))
vi.mock('../rpc/update.js', () => update)
const { UpdateSettings } = await import('./UpdateSettings.js')

const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const owner = { login: 'dan', name: 'Dan', id: 1 }

// A machine that does not keep itself on main says so; a test that cares says otherwise.
beforeEach(() => void update.onKeepLatest.mockResolvedValue(false))

afterEach(() => {
  cleanup()
  update.onCheckoutUpdate.mockReset()
  update.startCheckoutUpdate.mockReset()
  update.onKeepLatest.mockReset()
  update.setKeepLatest.mockReset()
})

function inTeam(team: TeamState) {
  return render(
    <TeamContext.Provider value={{ team, reload: async () => {} }}>
      <UpdateSettings />
    </TeamContext.Provider>,
  )
}

test('a checkout says the commit it runs; Update now starts the update, and the page says its build', async () => {
  update.onCheckoutUpdate.mockResolvedValueOnce({ commit: COMMIT, state: { step: 'idle' } }).mockResolvedValue({ commit: COMMIT, state: { step: 'building', commit: 'fedcba9876543210fedcba9876543210fedcba98', since: '2026-12-03T21:00:00Z' } })
  update.startCheckoutUpdate.mockResolvedValue({ step: 'checking' })
  inTeam({ on: false })
  expect(await screen.findByText('012345678')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Update now' }))
  expect(await screen.findByText(/Installing and building fedcba987… The running OpenAgent is not touched meanwhile\./)).toBeTruthy()
  expect(update.startCheckoutUpdate).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Updating…' })).toBeTruthy()
})

test('a failed build says why, with the end of its log, and that OpenAgent goes on as it was', async () => {
  update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'failed', error: 'The build of fedcba987 failed: `pnpm build` exited with code 1', at: '2026-12-03T21:00:00Z', log: 'error TS2322: nope', logFile: '/home/me/.local/state/openagent/builds/0f1e2d3c4b5a/fedcba.log' } })
  inTeam({ on: false })
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('exited with code 1 OpenAgent goes on as it was.')
  expect(alert.textContent).toContain('error TS2322: nope')
  expect(alert.textContent).toContain('The whole log: /home/me/.local/state/openagent/builds/0f1e2d3c4b5a/fedcba.log')
})

test('a teammate sees where it stands, and no press: only the owner updates', async () => {
  update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'idle' } })
  inTeam({ on: true, name: 'box', owner, person: { login: 'rom', name: 'Rom', id: 2 } })
  expect(await screen.findByText('Only @dan updates OpenAgent.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull()
})

test('an install from npm says its installer updates it', async () => {
  update.onCheckoutUpdate.mockResolvedValue(null)
  inTeam({ on: false })
  expect(await screen.findByText('OpenAgent is installed from npm on this machine: its installer updates it.')).toBeTruthy()
})

test('the owner switches keeping the machine on the latest main, off until then; a teammate sees the switch and cannot', async () => {
  update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'idle' } })
  update.onKeepLatest.mockResolvedValueOnce(false).mockResolvedValue(true)
  update.setKeepLatest.mockResolvedValue(undefined)
  inTeam({ on: false })
  const toggle = await screen.findByRole('switch', { name: 'Keep this machine on the latest main' })
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  expect(update.setKeepLatest).toHaveBeenCalledWith(true)
  await vi.waitFor(() => expect(screen.getByRole('switch', { name: 'Keep this machine on the latest main' }).getAttribute('aria-checked')).toBe('true'))
  cleanup()

  inTeam({ on: true, name: 'box', owner, person: { login: 'rom', name: 'Rom', id: 2 } })
  const theirs = await screen.findByRole('switch', { name: 'Keep this machine on the latest main' })
  expect(theirs.hasAttribute('disabled') || theirs.getAttribute('aria-disabled') === 'true' || theirs.hasAttribute('data-disabled')).toBe(true)
})
