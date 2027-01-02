import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '../lib/use-async.js'
import type { Attention } from '../../src/index.js'
import { HostServicesContext, INERT_HOST_SERVICES } from '../lib/host-services.js'

// The first steps read their state over several RPC stubs and hooks; stub them all so nothing
// reaches for OpenAgent and each step comes from a fixture instead.
const onAttention = vi.hoisted(() => vi.fn())
vi.mock('../rpc/attention.js', () => ({ onAttention }))
vi.mock('../rpc/person.js', () => ({ onPerson: vi.fn(async () => ({ name: 'Ada Lovelace' })) }))
const updatePreferences = vi.hoisted(() => vi.fn())
vi.mock('../lib/preferences.js', () => ({
  usePreferences: () => ({}),
  updatePreferences,
}))
/** A module's item about this computer, with the press its package fixes it with. */
const CONNECT_AGENT = { module: '@openagt/sessions', kind: 'setup', scope: 'computer', id: 'connect', words: 'Connect an agent provider', detail: 'Sessions run on an agent provider, with your own account.', fix: { label: 'Connect an agent provider…', href: '/accounts' } }
/** `projects`'s item while this computer has no project yet. */
const NO_PROJECT_YET = { module: 'projects', kind: 'setup', scope: 'computer', id: 'no-project', words: 'Add your first project', detail: 'A git repo your agents work in, each in its own copy and on its own branch. Your files and your branch stay as they are.', fix: { label: 'Add a project', action: 'add-project' } }

const { OnboardingChecklist } = await import('./OnboardingChecklist.js')

/** What github says while OpenAgent has no GitHub account: a step, its fix a link here. */
const CONNECT_GITHUB = { module: 'github', kind: 'setup', scope: 'computer', id: 'no-account', words: 'Connect GitHub', detail: 'OpenAgent pushes and opens pull requests with an account of its own, never your own login.', fix: { label: 'Add a GitHub account', href: '/accounts' } }

beforeEach(() => {
  onAttention.mockResolvedValue({ items: [], whole: true })
})

afterEach(() => {
  cleanup()
  forgetRemembered()
  updatePreferences.mockReset()
})

/** What a module says needs setting up on this computer, as the tickets say there are none yet. */
const NO_TICKETS: Attention = {
  module: 'tickets',
  kind: 'setup',
  scope: 'computer',
  id: 'populate:shop-1',
  words: 'Populate the tickets',
  detail: 'The bigger things to work on.',
  fix: { label: 'Open the Tickets', href: '/tickets' },
}

const steps = () => render(<OnboardingChecklist />)

/** A step's row, by its title. */
const row = (label: string) => screen.getByRole('listitem', { name: label })

/** Open a step that is not the next one: its title is the press. */
const openStep = async (label: string) => fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${label.replace(/[/]/g, '\\/')}`) }))

describe('the first steps on the Overview', () => {
  test('is named "Set up OpenAgent", and says in words how many steps are left', async () => {
    onAttention.mockResolvedValue({ items: [NO_PROJECT_YET, CONNECT_GITHUB], whole: true })
    steps()
    // A part's heading like every other, the steps left beside it as every part's count stands.
    const heading = await screen.findByRole('heading', { level: 2, name: 'Set up OpenAgent 2 steps left' })
    expect(heading.className).toContain('text-sm')
    expect(within(heading).getByText('2 steps left').className).toContain('font-normal')
    expect(await screen.findByRole('list', { name: '2 steps left' })).toBeTruthy()
  })

  test('says "Loading…" and no step until what the modules say is read', async () => {
    const asked: ((value: unknown) => void)[] = []
    onAttention.mockImplementation(() => new Promise(resolve => asked.push(resolve)))
    steps()
    expect(await screen.findByText('Loading…')).toBeTruthy()
    expect(screen.queryAllByRole('listitem')).toEqual([])
    await act(async () => asked.forEach(answer => answer({ items: [NO_TICKETS], whole: true })))
    expect(row('Populate the tickets')).toBeTruthy()
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  test('one step open at a time, numbered: the next to do with its words and its press; the others only their titles, each a press from open', async () => {
    onAttention.mockResolvedValue({ items: [NO_PROJECT_YET, CONNECT_GITHUB], whole: true })
    steps()
    await waitFor(() => expect(row('Add your first project').getAttribute('aria-current')).toBe('step'))
    expect(within(row('Add your first project')).getByText(/A git repo your agents work in/)).toBeTruthy()
    // Numbers, not boxes: a box invites a click that can tick nothing.
    expect(within(row('Connect GitHub')).getByText('2')).toBeTruthy()
    expect(within(row('Connect GitHub')).queryByRole('link', { name: 'Add a GitHub account' })).toBeNull()

    await openStep('Connect GitHub')
    expect(row('Connect GitHub').getAttribute('aria-current')).toBe('step')
    expect(within(row('Connect GitHub')).getByText(/an account of its own, never your own login/)).toBeTruthy()
    expect(within(row('Connect GitHub')).getByRole('link', { name: 'Add a GitHub account' })).toBeTruthy()
    expect(within(row('Add your first project')).queryByText(/A git repo your agents work in/)).toBeNull()
  })

  test("a module's item about this computer is a step, in the modules' order: its words, what it adds, and its fix's press", async () => {
    onAttention.mockResolvedValue({ items: [CONNECT_AGENT, CONNECT_GITHUB], whole: true })
    const openPage = vi.fn()
    render(
      <HostServicesContext.Provider value={{ ...INERT_HOST_SERVICES, openPage }}>
        <OnboardingChecklist />
      </HostServicesContext.Provider>,
    )
    await waitFor(() => expect(row('Connect an agent provider').getAttribute('aria-current')).toBe('step'))
    expect(screen.getAllByRole('listitem').map(item => item.getAttribute('aria-label'))).toEqual(['Connect an agent provider', 'Connect GitHub'])
    const step = within(row('Connect an agent provider'))
    expect(step.getByText('Sessions run on an agent provider, with your own account.')).toBeTruthy()
    // A fix that opens a page is a link to it: a Ctrl+click is the browser's, a new tab; a plain click opens it here.
    const fix = step.getByRole('link', { name: 'Connect an agent provider…' })
    expect(fix.getAttribute('href')).toBe('/accounts')
    fireEvent.click(fix, { ctrlKey: true })
    expect(openPage).not.toHaveBeenCalled()
    fireEvent.click(fix)
    expect(openPage).toHaveBeenCalledWith('accounts', [])
  })

  test('what a module says needs setting up on this computer is a step, with its words and its fix', async () => {
    onAttention.mockResolvedValue({ items: [NO_TICKETS] })
    const openPage = vi.fn()
    render(
      <HostServicesContext.Provider value={{ ...INERT_HOST_SERVICES, openPage }}>
        <OnboardingChecklist />
      </HostServicesContext.Provider>,
    )
    await waitFor(() => expect(row('Populate the tickets').getAttribute('aria-current')).toBe('step'))
    expect(within(row('Populate the tickets')).getByText('The bigger things to work on.')).toBeTruthy()
    fireEvent.click(within(row('Populate the tickets')).getByRole('link', { name: 'Open the Tickets' }))
    expect(openPage).toHaveBeenCalledWith('tickets', [])
    // Asked with no project: what this computer needs.
    expect(onAttention).toHaveBeenCalledWith(null, undefined)
  })

  test("only what this computer needs set up is a step: not what a project or a session needs, nor what waits on the person", async () => {
    onAttention.mockResolvedValue({ items: [CONNECT_GITHUB, { ...NO_TICKETS, scope: 'project', words: 'A project' }, { ...NO_TICKETS, scope: 'session', words: 'A session' }, { ...NO_TICKETS, kind: 'waiting', words: 'Waiting' }] })
    steps()
    await waitFor(() => expect(row('Connect GitHub')).toBeTruthy())
    expect(screen.getAllByRole('listitem').map(item => item.getAttribute('aria-label'))).toEqual(['Connect GitHub'])
  })

  test('with no step left it is gone: the box under it is how a session starts', async () => {
    const { container } = steps()
    await waitFor(() => expect(onAttention).toHaveBeenCalled())
    await waitFor(() => expect(container.textContent).toBe(''))
    expect(screen.queryByRole('button', { name: 'Start your first session' })).toBeNull()
  })

  test("a module's step left keeps it", async () => {
    onAttention.mockResolvedValue({ items: [NO_TICKETS] })
    steps()
    expect(await screen.findByRole('heading', { level: 2, name: 'Set up OpenAgent 1 step left' })).toBeTruthy()
  })
})
