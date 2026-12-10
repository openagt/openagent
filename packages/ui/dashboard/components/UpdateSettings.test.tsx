import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TeamContext, type TeamState } from '../lib/team.js'
import { heardBuild, reloadWith, resetBuildWatch } from '../lib/build-watch.js'

// Settings › Updates (#2452): the commit that runs, a look at origin's main as the page opens, the
// owner's Update now once a newer main is out, and the update's steps to its end. First, whether
// this page runs the build OpenAgent serves (#2637).

const update = vi.hoisted(() => ({ onCheckoutUpdate: vi.fn(), checkCheckoutUpdate: vi.fn(), startCheckoutUpdate: vi.fn(), onKeepLatest: vi.fn(), setKeepLatest: vi.fn() }))
vi.mock('../rpc/update.js', () => update)
const { UpdateSettings } = await import('./UpdateSettings.js')
const { UpdateNoticeContext } = await import('../lib/update-notice.js')

const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const NEXT = 'fedcba9876543210fedcba9876543210fedcba98'
const owner = { login: 'dan', name: 'Dan', id: 1 }
const available = { step: 'available', commit: NEXT, behind: 3, at: '2026-12-04T09:00:00Z' } as const

// A machine that does not keep itself on main says so; a test that cares says otherwise.
// The look as the page opens answers with what the read says, unless a test says otherwise.
beforeEach(() => {
  update.onKeepLatest.mockResolvedValue(false)
  update.checkCheckoutUpdate.mockImplementation(() => update.onCheckoutUpdate())
})

afterEach(() => {
  cleanup()
  resetBuildWatch()
  update.onCheckoutUpdate.mockReset()
  update.checkCheckoutUpdate.mockReset()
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

test('opened on the latest main, the page looks by itself and says it is up to date: no Update now, only Check again', async () => {
  let looked = false
  update.onCheckoutUpdate.mockImplementation(async () => ({ commit: COMMIT, state: looked ? { step: 'current', at: '2026-12-04T09:00:00Z' } : { step: 'idle' } }))
  update.checkCheckoutUpdate.mockImplementation(async () => {
    looked = true
    return update.onCheckoutUpdate()
  })
  inTeam({ on: false })
  expect(await screen.findByText(/^Up to date with origin’s main, as of /)).toBeTruthy()
  expect(update.checkCheckoutUpdate).toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull()
  const calls = update.checkCheckoutUpdate.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
  await vi.waitFor(() => expect(update.checkCheckoutUpdate).toHaveBeenCalledTimes(calls + 1))
})

test('while the page looks, it says so and offers nothing', async () => {
  update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'idle' } })
  update.checkCheckoutUpdate.mockReturnValue(new Promise(() => {}))
  inTeam({ on: false })
  expect(await screen.findByText('Looking for a newer main on origin…')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})

test('a checkout says the commit it runs; a newer main out is said, Update now starts the update, and the page says its build', async () => {
  let pressed = false
  update.onCheckoutUpdate.mockImplementation(async () => ({ commit: COMMIT, state: pressed ? { step: 'building', commit: NEXT, since: '2026-12-03T21:00:00Z' } : available }))
  update.startCheckoutUpdate.mockImplementation(async () => {
    pressed = true
    return { step: 'checking' }
  })
  inTeam({ on: false })
  expect(await screen.findByText('012345678')).toBeTruthy()
  expect(await screen.findByText('A newer main is out: fedcba987, 3 commits past what runs.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull()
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
  update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: available })
  inTeam({ on: true, name: 'box', owner, person: { login: 'rom', name: 'Rom', id: 2 } })
  expect(await screen.findByText('Only @dan updates OpenAgent.')).toBeTruthy()
  expect(await screen.findByText('A newer main is out: fedcba987, 3 commits past what runs.')).toBeTruthy()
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

describe('whether this page runs the build OpenAgent serves (#2637)', () => {
  test('in sync, it says so; OpenAgent updated under it, it says the next page opened loads the new version, and Reload loads it now', async () => {
    const reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
    update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'idle' } })
    inTeam({ on: false })
    expect(await screen.findByText('This page runs the version OpenAgent serves.')).toBeTruthy()
    act(() => heardBuild('bbbb2222'))
    expect(screen.getByText('OpenAgent was updated under this page: the next page you open loads the new version.')).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  test('an install from npm says it too: it is the page\'s, not the checkout\'s', async () => {
    update.onCheckoutUpdate.mockResolvedValue(null)
    inTeam({ on: false })
    expect(await screen.findByText('This page runs the version OpenAgent serves.')).toBeTruthy()
  })

  test('the page that showed OpenAgent starting again into its update loads the new build once it answers', async () => {
    const reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
    update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'restarting', commit: NEXT, since: '2026-12-03T21:00:00Z' } })
    inTeam({ on: false })
    expect(await screen.findByText(/Starting again into fedcba987\. This page reloads once it is back\./)).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
    act(() => heardBuild('bbbb2222'))
    expect(reload).toHaveBeenCalledOnce()
  })

  test('a page that did not see that step does not reload for a new build', async () => {
    const reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
    update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'idle' } })
    inTeam({ on: false })
    await screen.findByText('This page runs the version OpenAgent serves.')
    act(() => heardBuild('bbbb2222'))
    expect(reload).not.toHaveBeenCalled()
  })
})

test("opened, the page sees the update the rail's gear marked: it says it, with what changed, and the mark goes", async () => {
  update.onCheckoutUpdate.mockResolvedValue({ commit: NEXT, state: { step: 'idle' } })
  const see = vi.fn()
  render(
    <UpdateNoticeContext.Provider value={{ updating: false, updated: { from: COMMIT, to: NEXT }, see, others: [] }}>
      <TeamContext.Provider value={{ team: { on: false }, reload: async () => {} }}>
        <UpdateSettings />
      </TeamContext.Provider>
    </UpdateNoticeContext.Provider>,
  )
  expect(await screen.findByText('OpenAgent was updated from 012345678 to fedcba987.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'What changed' })).toBeTruthy()
  expect(see).toHaveBeenCalled()
})
