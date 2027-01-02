import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TeamContext, type TeamState } from '../lib/team.js'
import { TeamSettings } from './TeamSettings.js'
import { TeamSignInPage } from './TeamSignIn.js'

// Team mode's pages: the sign-in a browser not signed in gets, and Settings › Team. The server is
// played by a fetch that answers `/_team/*` as src/team/team-gate.ts does.

const DANI = { login: 'nitedani', id: 1, name: 'Dani' }
const SULEIMAN = { login: 'suleimansh', id: 2, name: 'Suleiman Shahbari' }
const CODE = { id: 'abc', userCode: 'K7QM-2XRD', verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 0 }

let answers: Record<string, unknown[]>
/** How long the server takes to answer a path (ms). */
let slow: Record<string, number>
const calls: { path: string; body: unknown }[] = []
const reload = vi.fn()

beforeEach(() => {
  answers = {}
  slow = {}
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace('/_team', '')
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (slow[path]) await new Promise(resolve => setTimeout(resolve, slow[path]))
      const queue = answers[path] ?? []
      const answer = queue.length > 1 ? queue.shift() : queue[0]
      return new Response(JSON.stringify(answer ?? { error: 'no answer' }), { headers: { 'content-type': 'application/json' } })
    }),
  )
  Object.defineProperty(window, 'location', { value: { ...window.location, reload }, configurable: true })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  reload.mockReset()
})

function inTeam(team: TeamState, node: React.ReactNode) {
  return render(<TeamContext.Provider value={{ team, reload: async () => {} }}>{node}</TeamContext.Provider>)
}

describe('the sign-in page', () => {
  test('asks GitHub for a code, shows it with GitHub’s page, and goes on by itself once GitHub says yes', async () => {
    answers['/sign-in'] = [CODE]
    answers['/sign-in/wait'] = [{ state: 'pending', interval: 0 }, { state: 'done', person: SULEIMAN }]
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    expect(screen.getByText('Sign in to experiment')).toBeTruthy()
    // Which account signs in: theirs, never the one their agents work as (#3201).
    expect(screen.getByText('Use your own GitHub account, not your agent’s.')).toBeTruthy()
    // GitHub says who they are, and that is all: no access to their account or repos.
    expect(screen.getByText('OpenAgent only learns who you are: it gets no access to your account or your repos.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByText('K7QM-2XRD')).toBeTruthy()
    // Both are said beside the code too, where the person goes on to GitHub.
    expect(screen.getByText('Use your own GitHub account, not your agent’s.')).toBeTruthy()
    expect(screen.getByText('OpenAgent only learns who you are: it gets no access to your account or your repos.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open github.com/login/device' }).getAttribute('href')).toBe('https://github.com/login/device')
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.find(c => c.path === '/sign-in')?.body).toEqual({ turnOn: false })
  })

  test('shows the mark in color, not the gray knot of a dashboard where no agent works', () => {
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    expect(screen.getByRole('img', { name: 'OpenAgent' }).getAttribute('src')).toBe('/logo.svg')
  })

  test('says the code is copied once the clipboard took it, and nothing of it where the browser refused', async () => {
    answers['/sign-in'] = [{ ...CODE, interval: 60 }]
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByText(/It’s already copied\./)).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith('K7QM-2XRD')
    cleanup()
    localStorage.clear()
    writeText.mockRejectedValueOnce(new Error('not allowed'))
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByText('K7QM-2XRD')).toBeTruthy()
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(/already copied/)).toBeNull()
  })

  test('cancelled, the server stops waiting on the code', async () => {
    answers['/sign-in'] = [{ ...CODE, interval: 60 }]
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByText('K7QM-2XRD')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(calls.find(c => c.path === '/sign-in/cancel')?.body).toEqual({ id: 'abc' }))
  })

  test('one wait that fails is asked again: GitHub’s yes still signs in (#3206)', async () => {
    answers['/sign-in'] = [CODE]
    answers['/sign-in/wait'] = [{ error: 'GitHub answered 502' }, { state: 'done', person: SULEIMAN }]
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
  })

  test('a wait that keeps failing says so beside the code, and says why once the code expired', async () => {
    answers['/sign-in'] = [{ ...CODE, expiresIn: 0.2 }]
    answers['/sign-in/wait'] = [{ error: 'GitHub answered 502' }]
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByText('Could not get GitHub’s answer. Trying again…')).toBeTruthy()
    expect(screen.getByText('K7QM-2XRD')).toBeTruthy()
    expect((await screen.findByRole('alert')).textContent).toBe('GitHub answered 502')
  })

  test('a code another tab signed in with signs this one in too', async () => {
    answers['/sign-in'] = [CODE]
    answers['/sign-in/wait'] = [{ state: 'ended', reason: 'The code expired. Sign in again.' }]
    answers['/me'] = [{ on: true, name: 'experiment', owners: [DANI], person: DANI }]
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('reloaded while it waits, the page goes on with the same code (#3206)', async () => {
    answers['/sign-in'] = [{ ...CODE, interval: 60 }]
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByText('K7QM-2XRD')).toBeTruthy()
    cleanup()
    answers['/sign-in/wait'] = [{ state: 'done', person: SULEIMAN }]
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    expect(screen.getByText('K7QM-2XRD')).toBeTruthy()
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.filter(c => c.path === '/sign-in')).toHaveLength(1)
    expect(calls.find(c => c.path === '/sign-in/wait')?.body).toEqual({ id: 'abc' })
  })

  test('someone no owner has added is told whom to ask', async () => {
    answers['/sign-in'] = [CODE]
    answers['/sign-in/wait'] = [{ state: 'not-member', login: 'jo-dev', owners: ['nitedani', 'suleimansh'] }]
    render(<TeamSignInPage team={{ on: true, name: 'experiment', owners: [DANI] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByText('@jo-dev isn’t on this computer’s team')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('Ask @nitedani or @suleimansh to add jo-dev in Settings › Team')
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('Settings › Team', () => {
  test('off: the switch turns it on by signing in, as the owner', async () => {
    answers['/sign-in'] = [CODE]
    answers['/sign-in/wait'] = [{ state: 'done', person: DANI }]
    inTeam({ on: false }, <TeamSettings />)
    expect(screen.queryByRole('button', { name: 'Sign in with GitHub' })).toBeNull()
    fireEvent.click(screen.getByRole('switch'))
    expect(screen.getByText('Sign in with GitHub first')).toBeTruthy()
    expect(screen.getByText('Use your own GitHub account, not your agent’s.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.find(c => c.path === '/sign-in')?.body).toEqual({ turnOn: true })
  })

  test('drawn again while it waits, as Settings is, GitHub’s yes is not lost', async () => {
    answers['/sign-in'] = [CODE]
    // GitHub says yes to the first asking, while the page is drawn again; a second asking would find the code used.
    answers['/sign-in/wait'] = [{ state: 'done', person: DANI }, { state: 'ended', reason: 'The code expired. Sign in again.' }]
    slow['/sign-in/wait'] = 60
    const drawn = inTeam({ on: false }, <TeamSettings />)
    fireEvent.click(screen.getByRole('switch'))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    await screen.findByText('K7QM-2XRD')
    await new Promise(resolve => setTimeout(resolve, 20))
    drawn.rerender(
      <TeamContext.Provider value={{ team: { on: false }, reload: async () => {} }}>
        <TeamSettings />
      </TeamContext.Provider>,
    )
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(screen.queryByText('The code expired. Sign in again.')).toBeNull()
  })

  test('on, for the first owner: the team, a way to add and remove people, and the switch', async () => {
    answers['/members/add'] = [{ ok: true }]
    const team: TeamState = { on: true, name: 'experiment', owners: [DANI], person: DANI, owner: true, first: true, members: [{ login: 'suleimansh', added: '2026-11-27T10:00:00Z', person: SULEIMAN, signedIn: new Date().toISOString() }, { login: 'brillout', added: '2026-11-27T10:00:00Z' }] }
    inTeam(team, <TeamSettings />)
    const rows = screen.getAllByRole('listitem').map(row => row.textContent)
    expect(rows[0]).toContain('Dani@nitedani · owner')
    expect(rows[1]).toMatch(/Suleiman Shahbari@suleimansh · member · signed in/)
    expect(rows[2]).toContain('brillout@brillout · member · invited, never signed in')
    expect((screen.getByRole('switch') as HTMLButtonElement).getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.change(screen.getByRole('textbox', { name: 'GitHub username' }), { target: { value: 'jo-dev' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add teammate' }))
    await waitFor(() => expect(calls.find(c => c.path === '/members/add')?.body).toEqual({ login: 'jo-dev' }))
  })

  test('on, for another owner: they make a teammate an owner and an owner a member, and remove them; the switch and the first owner’s row stay the first owner’s', async () => {
    answers['/members/role'] = [{ ok: true }, { error: '@brillout is not on the team.' }]
    answers['/members/remove'] = [{ ok: true }]
    const team: TeamState = { on: true, name: 'experiment', owners: [DANI, SULEIMAN, { login: 'ana', id: 4 }], person: SULEIMAN, owner: true, members: [{ login: 'suleimansh', added: '2026-11-27T10:00:00Z', owner: true, person: SULEIMAN }, { login: 'ana', added: '2026-11-27T10:00:00Z', owner: true }, { login: 'brillout', added: '2026-11-27T10:00:00Z' }] }
    inTeam(team, <TeamSettings />)
    const rows = screen.getAllByRole('listitem').map(row => row.textContent)
    // The first owner of before, once Team mode was turned off and on again: signed in once, no time of it kept.
    expect(rows[1]).toMatch(/Suleiman Shahbari@suleimansh · owner · not signed in$/)
    expect(rows[2]).toContain('ana@ana · owner · invited, never signed in')
    expect(screen.getByRole('switch').getAttribute('aria-disabled') === 'true' || (screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Only @nitedani can turn this off.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'More for @nitedani' })).toBeNull()
    expect(screen.getByRole('textbox', { name: 'GitHub username' })).toBeTruthy()
    const press = async (login: string, item: string) => {
      fireEvent.click(screen.getByRole('button', { name: `More for @${login}` }))
      fireEvent.click(await screen.findByRole('menuitem', { name: item }))
    }
    await press('ana', 'Make member')
    await waitFor(() => expect(calls.at(-1)).toEqual({ path: '/members/role', body: { login: 'ana', owner: false } }))
    await press('brillout', 'Make owner')
    await waitFor(() => expect(calls.at(-1)).toEqual({ path: '/members/role', body: { login: 'brillout', owner: true } }))
    expect((await screen.findByRole('alert')).textContent).toBe('@brillout is not on the team.')
    answers['/members/accounts'] = [{ accounts: [] }]
    await press('brillout', 'Remove from the team')
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove @brillout from the team?' })
    expect(await within(dialog).findByText('They added no accounts to this computer.')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(calls.at(-1)).toEqual({ path: '/members/remove', body: { login: 'brillout' } }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  describe('removing someone who added accounts', () => {
    const team: TeamState = { on: true, name: 'experiment', owners: [DANI], person: DANI, owner: true, first: true, members: [{ login: 'suleimansh', added: '2026-11-27T10:00:00Z', person: SULEIMAN }] }
    const ask = async () => {
      inTeam(team, <TeamSettings />)
      fireEvent.click(screen.getByRole('button', { name: 'More for @suleimansh' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from the team' }))
      return screen.findByRole('alertdialog', { name: 'Remove @suleimansh from the team?' })
    }

    test('lists them, with the ones everyone uses, before the yes; one that cannot be deleted is said, and the list is what is left (#3467)', async () => {
      const shared = { service: 'GitHub', name: '@suleiman-agent', shared: true }
      answers['/members/accounts'] = [{ accounts: [shared, { service: 'Claude', name: 'work' }] }, { accounts: [shared] }]
      answers['/members/remove'] = [{ error: '@suleimansh is off the team, but not every account they added could be deleted: the disk is full' }, { ok: true }]
      const dialog = await ask()
      const listed = () => within(within(dialog).getByRole('list', { name: 'Accounts to delete' })).getAllByRole('listitem').map(item => item.textContent)
      await waitFor(() => expect(listed()).toEqual(['@suleiman-agentGitHubshared with the team', 'workClaude']))
      expect(calls.some(c => c.path === '/members/remove')).toBe(false)
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove and delete accounts' }))
      expect(await within(dialog).findByText(/the disk is full/)).toBeTruthy()
      expect(listed()).toEqual(['@suleiman-agentGitHubshared with the team'])
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove and delete accounts' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    })

    test('accounts that cannot be read: said, and nobody is removed', async () => {
      answers['/members/accounts'] = [{ error: 'the disk is broken' }]
      const dialog = await ask()
      expect((await within(dialog).findByRole('alert')).textContent).toBe('Could not read which accounts they added: the disk is broken')
      const remove = within(dialog).getByRole('button', { name: 'Remove' }) as HTMLButtonElement
      expect(remove.disabled || remove.getAttribute('aria-disabled') === 'true').toBe(true)
    })
  })

  test('on, for a member: the team, and nothing to change', () => {
    const team: TeamState = { on: true, name: 'experiment', owners: [DANI], person: SULEIMAN, members: [{ login: 'suleimansh', added: '2026-11-27T10:00:00Z', person: SULEIMAN }] }
    inTeam(team, <TeamSettings />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByRole('textbox', { name: 'GitHub username' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'More for @suleimansh' })).toBeNull()
    expect(screen.getByText('Only @nitedani can turn this off.')).toBeTruthy()
    expect(screen.queryByText(/If you get locked out/)).toBeNull()
  })
})
