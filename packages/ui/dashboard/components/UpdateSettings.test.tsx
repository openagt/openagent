import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { TeamContext, type TeamState } from '../lib/team.js'
import { heardBuild, reloadWith, resetBuildWatch } from '../lib/build-watch.js'
import { forgetRemembered } from '../lib/use-async.js'
import { ModulesContext, mountedOf } from '../lib/use-modules.js'

// Settings › Updates (#2452), Suleiman's pick: a card says where the update stands ("Update to 9f2e1a4 (main)",
// linked), what runs, when it was released and how far behind (#2753), with the one press that fits,
// Check again over how long ago it looked; rows say where
// updates come from (GitHub main for a git checkout, npm's releases for an install from npm) and
// "Update automatically", then the latest updates, or those coming in the one out. A commit
// is named by its hash, then its place under main's newest: "e3ef5ac (main~3)" (#3182). The page looks for one as it opens. A tab
// OpenAgent was updated under (#2637) loads the new build at once (#2810). A copy's owner has it
// follow another branch of GitHub instead of main, and main again (#2855). To a teammate, the card
// offers Check again in place of Update now and says who updates (#2859). While OpenAgent updates
// automatically, the card says when it next does (#3216).

const update = vi.hoisted(() => ({
  onOpenAgentUpdate: vi.fn(),
  checkOpenAgentUpdate: vi.fn(),
  startOpenAgentUpdate: vi.fn(),
  followUpdateBranch: vi.fn(),
  onUpdateList: vi.fn(),
  onUpdateAutomatically: vi.fn(),
  setUpdateAutomatically: vi.fn(),
}))
vi.mock('../rpc/update.js', () => update)
const { UpdateSettings } = await import('./UpdateSettings.js')
const { UpdateNoticeContext } = await import('../lib/update-notice.js')

const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const NEXT = 'fedcba9876543210fedcba9876543210fedcba98'
const owner = { login: 'dan', name: 'Dan', id: 1 }
const teammate: TeamState = { on: true, name: 'box', owners: [owner], person: { login: 'rom', name: 'Rom', id: 2 } }
const available = { step: 'available', to: NEXT, behind: 3, at: '2026-12-04T09:00:00Z' } as const
const onlyDan = 'Only @dan can update OpenAgent on this computer.'

// Not updating automatically, and nothing listed, unless a test says otherwise; the look as the page
// opens answers with what the read says.
beforeEach(() => {
  update.onUpdateAutomatically.mockResolvedValue(false)
  update.onUpdateList.mockResolvedValue({ running: { id: COMMIT }, coming: false, changes: [] })
  update.checkOpenAgentUpdate.mockImplementation(() => update.onOpenAgentUpdate())
})

afterEach(() => {
  cleanup()
  resetBuildWatch()
  forgetRemembered()
  for (const fn of Object.values(update)) fn.mockReset()
})

function inTeam(team: TeamState) {
  return render(
    <TeamContext.Provider value={{ team, reload: async () => {} }}>
      <UpdateSettings />
    </TeamContext.Provider>,
  )
}

/** The card whose words are `title`. */
async function card(title: string): Promise<HTMLElement> {
  const words = await screen.findByText((_, element) => element?.matches('[role=status] > p:first-child') === true && element.textContent === title)
  return words.closest('[role=status]')!.parentElement!.parentElement!
}

/** The grey line under the card's words, once it reads `text`. */
async function line(status: HTMLElement, text: string): Promise<void> {
  await vi.waitFor(() => expect(status.querySelector('[role=status] p + p')?.textContent).toBe(text))
}

/** A moment `hours` ago. */
const ago = (hours: number): string => new Date(Date.now() - hours * 3600_000).toISOString()

test('a git checkout opened on the latest main: it looks by itself, says it is up to date, the commit that runs, main and when it was released, with Check again over how long ago it looked; its rows say GitHub main', async () => {
  let looked = false
  const at = new Date(Date.now() - 20_000).toISOString()
  update.onOpenAgentUpdate.mockImplementation(async () => ({ from: 'checkout', running: COMMIT, state: looked ? { step: 'current', at } : { step: 'idle' } }))
  update.checkOpenAgentUpdate.mockImplementation(async () => {
    looked = true
    return update.onOpenAgentUpdate()
  })
  const runs = { id: COMMIT, name: 'main', title: 'A box follows the other tab (#2729)', at: ago(3) }
  update.onUpdateList.mockResolvedValue({ running: { ...runs, url: `https://github.com/openagt/openagent/commit/${COMMIT}` }, coming: false, changes: [runs], newest: 'https://github.com/openagt/openagent/commits/main' })
  inTeam({ on: false })
  const status = await card('Up to date')
  await line(status, 'Currently using 0123456 (main released 3h ago)')
  expect(within(status).getByRole('link', { name: '0123456' }).getAttribute('href')).toBe(`https://github.com/openagt/openagent/commit/${COMMIT}`)
  expect(within(status).getByRole('link', { name: 'main' }).getAttribute('href')).toBe('https://github.com/openagt/openagent/commits/main')
  const checked = within(status).getByText(/^Checked 2\ds ago$/)
  expect(within(status).getByRole('button', { name: 'Check again' }).compareDocumentPosition(checked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull()
  expect(screen.getByText('Updates from')).toBeTruthy()
  expect(screen.getByText('GitHub main')).toBeTruthy()
  expect(screen.getByText('OpenAgent runs from a git checkout on this computer')).toBeTruthy()
  expect(screen.queryByText('Running')).toBeNull()
  const calls = update.checkOpenAgentUpdate.mock.calls.length
  fireEvent.click(within(status).getByRole('button', { name: 'Check again' }))
  await vi.waitFor(() => expect(update.checkOpenAgentUpdate).toHaveBeenCalledTimes(calls + 1))
})

test('looking again keeps the card as it stands: Check again says Checking… and takes no press, over the last look; once done, Checked just now', async () => {
  let at = new Date(Date.now() - 20_000).toISOString()
  update.onOpenAgentUpdate.mockImplementation(async () => ({ from: 'checkout', running: COMMIT, state: { step: 'current', at } }))
  inTeam({ on: false })
  const status = await card('Up to date')
  await within(status).findByText(/^Checked 2\ds ago$/)
  let done = (): void => {}
  update.checkOpenAgentUpdate.mockImplementation(
    () =>
      new Promise(resolve => {
        done = () => {
          at = new Date().toISOString()
          resolve(update.onOpenAgentUpdate())
        }
      }),
  )
  fireEvent.click(within(status).getByRole('button', { name: 'Check again' }))
  const looking = await within(status).findByRole('button', { name: 'Checking…' })
  expect(looking.getAttribute('aria-busy')).toBe('true')
  expect(within(status).getByText('Up to date')).toBeTruthy()
  expect(within(status).getByText(/^Checked 2\ds ago$/)).toBeTruthy()
  await act(async () => done())
  expect(await within(status).findByText('Checked just now')).toBeTruthy()
  expect(within(status).getByRole('button', { name: 'Check again' })).toBeTruthy()
})

test('while the page looks, the card says so and offers nothing; its line says what runs once known, where it looks before', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'idle' } })
  update.checkOpenAgentUpdate.mockReturnValue(new Promise(() => {}))
  update.onUpdateList.mockReturnValue(new Promise(() => {}))
  inTeam({ on: false })
  const looking = await card('Checking for updates')
  await line(looking, 'Looking at GitHub main…')
  expect(within(looking).queryByRole('button')).toBeNull()
  cleanup()
  forgetRemembered()

  const runs = { id: COMMIT, name: 'main', at: ago(3) }
  update.onUpdateList.mockResolvedValue({ running: runs, coming: false, changes: [runs] })
  inTeam({ on: false })
  await line(await card('Checking for updates'), 'Currently using 0123456 (main released 3h ago)')
})

test('a commit with no place under main, as of another branch followed, is said by its hash and when it was released', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', branch: 'agent-secure-mode', running: COMMIT, state: { step: 'current', at: '2026-12-04T09:00:00Z' } })
  update.onUpdateList.mockResolvedValue({ running: { id: COMMIT, at: ago(3) }, coming: false, changes: [], newest: 'https://github.com/openagt/openagent/commits/agent-secure-mode' })
  inTeam({ on: false })
  await line(await card('Up to date'), 'Currently using 0123456 (released 3h ago)')
})

test('updates on main: the card says to update to the newest of main, its hash linked to its page and main to its commits, what runs by its hash and its place under main, when it was released and how far behind, Update now starts the update, and the card follows its build', async () => {
  let pressed = false
  update.onOpenAgentUpdate.mockImplementation(async () => ({ from: 'checkout', running: COMMIT, state: pressed ? { step: 'building', to: NEXT, since: new Date(Date.now() - 72_000).toISOString() } : available }))
  update.onUpdateList.mockResolvedValue({
    running: { id: COMMIT, name: 'main~3', at: ago(26), url: `https://github.com/openagt/openagent/commit/${COMMIT}` },
    coming: true,
    changes: [{ id: NEXT, name: 'main', title: 'Next', commitUrl: `https://github.com/openagt/openagent/commit/${NEXT}` }],
    newest: 'https://github.com/openagt/openagent/commits/main',
  })
  update.startOpenAgentUpdate.mockImplementation(async () => {
    pressed = true
    return { step: 'checking' }
  })
  inTeam({ on: false })
  const status = await card('Update to fedcba9 (main)')
  await line(status, 'Currently using 0123456 (main~3 released 1d ago, 3 versions behind)')
  for (const name of ['main', 'main~3']) expect(within(status).getByRole('link', { name }).getAttribute('href')).toBe('https://github.com/openagt/openagent/commits/main')
  for (const [name, commit] of [['fedcba9', NEXT], ['0123456', COMMIT]] as const) expect(within(status).getByRole('link', { name }).getAttribute('href')).toBe(`https://github.com/openagt/openagent/commit/${commit}`)
  expect(within(status).queryByText(/^Checked /), 'said under Check again only').toBeNull()
  expect(within(status).queryByRole('button', { name: 'Check again' })).toBeNull()
  expect(within(status).queryByText(onlyDan), 'the owner updates').toBeNull()
  fireEvent.click(within(status).getByRole('button', { name: 'Update now' }))
  await card('Updating to fedcba9 (main)')
  expect(screen.getByText(/^Building… 1m 1\ds$/)).toBeTruthy()
  expect(update.startOpenAgentUpdate).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: /Update now|Check again/ })).toBeNull()
})

test('an install from npm: the card says to update to the release out, the version that runs, when it was released and how far behind, both linked to npm’s releases; the rows say npm releases', async () => {
  const releases = 'https://www.npmjs.com/package/@openagt/dashboard?activeTab=versions'
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'npm', running: '0.69.6', state: { step: 'available', to: '0.69.7', behind: 1, at: '2026-12-04T09:00:00Z' } })
  update.onUpdateList.mockResolvedValue({ running: { id: '0.69.6', at: ago(30), url: releases }, coming: true, changes: [{ id: '0.69.7', at: ago(1) }], newest: releases })
  inTeam({ on: false })
  const status = await card('Update to 0.69.7')
  expect(within(status).getByRole('button', { name: 'Update now' })).toBeTruthy()
  await line(status, 'Currently using 0.69.6 (released 1d ago, 1 version behind)')
  for (const name of ['0.69.7', '0.69.6']) expect(within(status).getByRole('link', { name }).getAttribute('href')).toBe(releases)
  expect(screen.getByText('npm releases')).toBeTruthy()
  expect(screen.getByText('OpenAgent is installed from npm on this computer')).toBeTruthy()
  expect(screen.getByText('Installs new releases, then restarts OpenAgent. Sessions keep working.')).toBeTruthy()
})

test('an install from npm up to date: the card says the version that runs and when it was released', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'npm', running: '0.69.7', state: { step: 'current', at: '2026-12-04T09:00:00Z' } })
  const runs = { id: '0.69.7', at: ago(48) }
  update.onUpdateList.mockResolvedValue({ running: runs, coming: false, changes: [runs, { id: '0.69.6' }] })
  inTeam({ on: false })
  const status = await card('Up to date')
  await line(status, 'Currently using 0.69.7 (released 2d ago)')
})

test('a failed build says so on the card with Try again, why, the end of its log, and that OpenAgent stays on its current version', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'failed', to: NEXT, error: 'The build of fedcba9 failed: `pnpm build` exited with code 1', at: ago(3), log: 'error TS2322: nope', logFile: '/home/me/.local/state/openagent/builds/0f1e2d3c4b5a/fedcba.log' } })
  inTeam({ on: false })
  const status = await card('The build of fedcba9 (main) failed')
  expect(within(status).getByText(/OpenAgent stays on its current version$/).textContent).toBe('3h ago. OpenAgent stays on its current version')
  expect(status.textContent).toContain('The build of fedcba9 failed: pnpm build exited with code 1')
  expect(within(status).getByText('pnpm build').tagName).toBe('CODE')
  expect(within(status).getByText('error TS2322: nope')).toBeTruthy()
  expect(within(status).getByText('The whole log: /home/me/.local/state/openagent/builds/0f1e2d3c4b5a/fedcba.log')).toBeTruthy()
  expect(within(status).getByRole('button', { name: 'Try again' })).toBeTruthy()
})

test('a look that failed says it could not check, and why', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'npm', running: '0.69.6', state: { step: 'failed', error: 'Could not look at npm’s releases: npm answered 503', at: '2026-12-03T21:00:00Z' } })
  inTeam({ on: false })
  const status = await card('Could not check for updates')
  expect(within(status).getByText('Could not look at npm’s releases: npm answered 503')).toBeTruthy()
  expect(within(status).getByRole('button', { name: 'Check again' })).toBeTruthy()
})

test('a teammate sees the page and checks again, but neither updates nor switches: the card and the switch say who does (#2859)', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: available })
  inTeam(teammate)
  const status = await card('Update to fedcba9 (main)')
  expect(within(status).queryByRole('button', { name: 'Update now' })).toBeNull()
  expect(within(status).getByRole('button', { name: 'Check again' })).toBeTruthy()
  expect(within(status).getByText(/^Checked /)).toBeTruthy()
  expect(within(status).getByText(onlyDan).closest('[role=status]'), 'read with the card').toBeTruthy()
  const theirs = await screen.findByRole('switch', { name: 'Update automatically' })
  expect(theirs.hasAttribute('disabled') || theirs.getAttribute('aria-disabled') === 'true' || theirs.hasAttribute('data-disabled')).toBe(true)
  expect(screen.getAllByText(onlyDan)).toHaveLength(2)
})

test('a teammate is not offered Try again after a failed build: the card says who updates', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'failed', to: NEXT, error: 'The build of fedcba9 failed', at: '2026-12-03T21:00:00Z' } })
  inTeam(teammate)
  const status = await card('The build of fedcba9 (main) failed')
  expect(within(status).queryByRole('button', { name: 'Try again' })).toBeNull()
  expect(within(status).getByRole('button', { name: 'Check again' })).toBeTruthy()
  expect(within(status).getByText(onlyDan)).toBeTruthy()
})

test('a teammate up to date is offered what the owner is: the card says nothing of who updates', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'current', at: '2026-12-04T09:00:00Z' } })
  inTeam(teammate)
  const status = await card('Up to date')
  expect(within(status).getByRole('button', { name: 'Check again' })).toBeTruthy()
  expect(within(status).queryByText(onlyDan)).toBeNull()
})

test('the owner switches updating automatically, off until then', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'idle' } })
  update.onUpdateAutomatically.mockResolvedValueOnce(false).mockResolvedValue(true)
  update.setUpdateAutomatically.mockResolvedValue(undefined)
  inTeam({ on: false })
  const toggle = await screen.findByRole('switch', { name: 'Update automatically' })
  expect(screen.getByText('Installs new commits of main, then restarts OpenAgent. Sessions keep working.')).toBeTruthy()
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  expect(update.setUpdateAutomatically).toHaveBeenCalledWith(true)
  await vi.waitFor(() => expect(screen.getByRole('switch', { name: 'Update automatically' }).getAttribute('aria-checked')).toBe('true'))
  expect(await screen.findByText('Saved')).toBeTruthy()
})

test('the latest updates are listed, each its commit by its hash, linked, and its place under main where it has one, title and when, linked, then All updates; with one out, those coming in it', async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'current', at: '2026-12-04T09:00:00Z' } })
  const runs = { id: COMMIT, name: 'main', title: 'A box follows the other tab (#2729)', at: ago(3), url: 'https://github.com/openagt/openagent/pull/2729', commitUrl: `https://github.com/openagt/openagent/commit/${COMMIT}` }
  update.onUpdateList.mockResolvedValue({ running: runs, coming: false, changes: [runs, { id: NEXT, title: 'Not on main', at: ago(5) }], all: 'https://github.com/openagt/openagent/commits/main' })
  inTeam({ on: false })
  const listed = within((await screen.findByRole('heading', { name: 'Recent updates' })).closest('section')!)
  expect(listed.getByRole('link', { name: 'A box follows the other tab (#2729)' }).getAttribute('href')).toBe('https://github.com/openagt/openagent/pull/2729')
  expect(listed.getByRole('link', { name: '0123456' }).getAttribute('href')).toBe(`https://github.com/openagt/openagent/commit/${COMMIT}`)
  expect(listed.getByText('main')).toBeTruthy()
  expect(listed.getByText('3h ago')).toBeTruthy()
  expect(listed.getByText('fedcba9')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'All updates' }).getAttribute('href')).toBe('https://github.com/openagt/openagent/commits/main')
  cleanup()

  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: available })
  update.onUpdateList.mockResolvedValue({ running: { id: COMMIT }, coming: true, changes: [{ id: NEXT, title: 'Next' }] })
  inTeam({ on: false })
  expect(await screen.findByRole('heading', { name: 'Coming in this update' })).toBeTruthy()
})

describe('when OpenAgent next updates automatically (#3216)', () => {
  /** The card's last grey line, once it reads `text`. */
  const says = async (status: HTMLElement, text: string | null): Promise<void> => {
    await vi.waitFor(() => expect(status.querySelector('p[aria-live=off]')?.textContent || null).toBe(text))
  }
  /** A moment `minutes` from now, and some seconds. */
  const inMinutes = (minutes: number): string => new Date(Date.now() + minutes * 60_000 + 30_000).toISOString()
  const read = (state: object, next: object = { at: inMinutes(3) }): void => void update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state, next })

  test('an update out: in how long, the moment itself in the tooltip', async () => {
    update.onUpdateAutomatically.mockResolvedValue(true)
    const at = inMinutes(3)
    read(available, { at })
    inTeam({ on: false })
    const status = await card('Update to fedcba9 (main)')
    await says(status, 'Updates automatically in 3m')
    expect(within(status).getByText('in 3m').getAttribute('datetime')).toBe(at)
    expect(within(status).getByText('in 3m').title).toBe(new Date(at).toLocaleString())
  })

  test('up to date, or after a failure: when it next checks; a teammate reads it too', async () => {
    update.onUpdateAutomatically.mockResolvedValue(true)
    read({ step: 'current', at: '2026-12-04T09:00:00Z' })
    inTeam(teammate)
    await says(await card('Up to date'), 'Updates automatically: next check in 3m')
    cleanup()
    forgetRemembered()

    read({ step: 'failed', to: NEXT, error: 'The build of fedcba9 failed', at: '2026-12-03T21:00:00Z' })
    inTeam({ on: false })
    await says(await card('The build of fedcba9 (main) failed'), 'Updates automatically: next check in 3m')
  })

  test('a checkout with commits of its own says that no update takes the one out, and what does, in place of Update now', async () => {
    for (const automatically of [true, false]) {
      update.onUpdateAutomatically.mockResolvedValue(automatically)
      read({ ...available, diverged: true })
      inTeam({ on: false })
      const status = await card('Update to fedcba9 (main)')
      expect(status.textContent).toContain('This checkout has commits of its own, so OpenAgent does not update it: merge main into it and build it, then restart OpenAgent')
      await says(status, null)
      expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy()
      cleanup()
      forgetRemembered()
    }
  })

  test('nothing while it is switched off, while an update goes, or once one waits for the next start', async () => {
    read(available)
    inTeam({ on: false })
    const status = await card('Update to fedcba9 (main)')
    await screen.findByRole('switch', { name: 'Update automatically' })
    await says(status, null)
    cleanup()
    forgetRemembered()

    update.onUpdateAutomatically.mockResolvedValue(true)
    for (const [state, title] of [
      [{ step: 'building', to: NEXT, since: ago(0) }, 'Updating to fedcba9 (main)'],
      [{ step: 'built', to: NEXT }, 'fedcba9 (main) is ready'],
    ] as const) {
      read(state)
      inTeam({ on: false })
      const going = await card(title)
      await vi.waitFor(() => expect(screen.getByRole('switch', { name: 'Update automatically' }).getAttribute('aria-checked')).toBe('true'))
      await says(going, null)
      cleanup()
      forgetRemembered()
    }
  })

  test('the page reads it again as it is due: it follows the update from its start', async () => {
    update.onUpdateAutomatically.mockResolvedValue(true)
    const at = new Date(Date.now() + 300).toISOString()
    update.onOpenAgentUpdate.mockImplementation(async () => ({
      from: 'checkout',
      running: COMMIT,
      state: Date.now() < Date.parse(at) ? available : { step: 'building', to: NEXT, since: at },
      next: { at },
    }))
    inTeam({ on: false })
    await card('Update to fedcba9 (main)')
    await vi.waitFor(() => expect(screen.getByText(/^Building… /)).toBeTruthy(), { timeout: 3_000 })
  })
})

describe('the branch a checkout follows (#2855)', () => {
  test('the owner picks a pull request’s branch by its name: it is followed, and updated to at once; the page then says it, and one press follows main again', async () => {
    let branch = 'main'
    update.onOpenAgentUpdate.mockImplementation(async () => ({ from: 'checkout', branch, running: COMMIT, state: branch === 'main' ? { step: 'current', at: '2026-12-18T09:00:00Z' } : available }))
    update.followUpdateBranch.mockImplementation(async (picked: string) => {
      branch = picked
      return { step: 'checking' }
    })
    inTeam({ on: false })
    expect(await screen.findByText('GitHub main')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Follow main' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Follow a branch' }))
    const follow = screen.getByRole('button', { name: 'Follow' })
    expect(follow.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: 'Branch' }), { target: { value: ' agent-secure-mode ' } })
    fireEvent.click(follow)
    expect(update.followUpdateBranch).toHaveBeenCalledWith('agent-secure-mode')
    await card('Update to fedcba9 (agent-secure-mode)')
    expect(screen.getByText((_, element) => element?.tagName === 'SPAN' && element.textContent === 'GitHub branch agent-secure-mode')).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: 'Branch' })).toBeNull()
    expect(screen.getByText(/This branch may save data in a way that main cannot read/)).toBeTruthy()
    expect(screen.getByText('Installs new commits of agent-secure-mode, then restarts OpenAgent. Sessions keep working.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Follow main' }))
    expect(update.followUpdateBranch).toHaveBeenLastCalledWith('main')
    expect(await screen.findByText('GitHub main')).toBeTruthy()
  })

  test('a branch refused says why, the name kept to fix it; Cancel puts it away', async () => {
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', branch: 'main', running: COMMIT, state: { step: 'idle' } })
    update.followUpdateBranch.mockRejectedValue(new Error('Origin has no branch nope.'))
    inTeam({ on: false })
    fireEvent.click(await screen.findByRole('button', { name: 'Follow a branch' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Branch' }), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: 'Follow' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Origin has no branch nope.')
    expect((screen.getByRole('textbox', { name: 'Branch' }) as HTMLInputElement).value).toBe('nope')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('textbox', { name: 'Branch' })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('a teammate reads the branch followed, and picks none', async () => {
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', branch: 'agent-secure-mode', running: COMMIT, state: { step: 'idle' } })
    update.onUpdateAutomatically.mockResolvedValue(true)
    inTeam(teammate)
    expect(await screen.findByText((_, element) => element?.tagName === 'SPAN' && element.textContent === 'GitHub branch agent-secure-mode')).toBeTruthy()
    expect(screen.getByText('OpenAgent runs from a git checkout on this computer')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Follow|Change branch/ })).toBeNull()
  })

  test('while an update goes, no branch is picked', async () => {
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', branch: 'agent-secure-mode', running: COMMIT, state: { step: 'building', to: NEXT, since: new Date().toISOString() } })
    inTeam({ on: false })
    for (const name of ['Change branch', 'Follow main']) expect((await screen.findByRole('button', { name })).hasAttribute('disabled')).toBe(true)
  })

  test('an install from npm picks no branch', async () => {
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'npm', running: '0.69.7', state: { step: 'idle' } })
    inTeam({ on: false })
    expect(await screen.findByText('npm releases')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Follow/ })).toBeNull()
  })
})

describe('whether this page runs the build OpenAgent serves (#2637)', () => {
  test('in sync, it stays; OpenAgent updated under it in another tab or automatically, it loads the new build at once (#2810)', async () => {
    const reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'idle' } })
    inTeam({ on: false })
    await screen.findByText('Updates from')
    heardBuild('aaaa1111')
    expect(reload).not.toHaveBeenCalled()
    act(() => heardBuild('bbbb2222'))
    expect(reload).toHaveBeenCalledOnce()
  })

  test('the page that showed OpenAgent starting again into its update loads the new build once it answers', async () => {
    const reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'restarting', to: NEXT } })
    inTeam({ on: false })
    await card('Updating to fedcba9 (main)')
    expect(screen.getByText('OpenAgent is restarting: sessions keep working meanwhile')).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
    act(() => heardBuild('bbbb2222'))
    expect(reload).toHaveBeenCalledOnce()
  })

  test('with no package to update, it loads the new build at once too', async () => {
    const reload = vi.fn()
    reloadWith(reload)
    heardBuild('aaaa1111')
    update.onOpenAgentUpdate.mockResolvedValue(null)
    inTeam({ on: false })
    await screen.findByText('OpenAgent cannot update itself here: its package was not found on this computer.')
    expect(reload).not.toHaveBeenCalled()
    act(() => heardBuild('bbbb2222'))
    expect(reload).toHaveBeenCalledOnce()
  })
})

test("under OpenAgent's, each module's part: what it keeps up to date on this computer, with no package of OpenAgent's to update too", async () => {
  const modules = mountedOf({ views: { 'settings.section': [{ place: 'settings.section', in: 'updates', id: 'agents', title: 'Agent providers', upToDate: async () => true, View: () => <p>The agent providers’ versions</p>, package: '@openagt/sessions', projects: [], computer: true }] } })
  const page = () =>
    render(
      <ModulesContext.Provider value={modules}>
        <UpdateSettings />
      </ModulesContext.Provider>,
    )
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'current', at: ago(1) } })
  page()
  const status = await card('Up to date')
  expect(status.compareDocumentPosition(screen.getByText('The agent providers’ versions')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  cleanup()
  forgetRemembered()
  update.onOpenAgentUpdate.mockResolvedValue(null)
  page()
  await screen.findByText('OpenAgent cannot update itself here: its package was not found on this computer.')
  expect(screen.getByText('The agent providers’ versions')).toBeTruthy()
})

test("opened, the page sees the update the rail's gear marked: the mark goes", async () => {
  update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: NEXT, state: { step: 'idle' } })
  const see = vi.fn()
  render(
    <UpdateNoticeContext.Provider value={{ updating: false, updated: { from: COMMIT, to: NEXT }, see, others: [] }}>
      <TeamContext.Provider value={{ team: { on: false }, reload: async () => {} }}>
        <UpdateSettings />
      </TeamContext.Provider>
    </UpdateNoticeContext.Provider>,
  )
  await screen.findByText('Updates from')
  expect(see).toHaveBeenCalled()
})
