import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useState, type ReactElement } from 'react'
import { useAction, useModuleHost } from '@openagt/ui/module'
import { openMenu, phoneScreen } from '../../ui/dashboard/test-utils.js'
import { hiddenAtRest } from '../../ui/dashboard/test-controls.js'
import { mountedOf, type MountedModules } from '@openagt/ui/module/testing'
import { planTicketPrompt, workOnTicketPrompt } from '../src/module.js'
import type { WorkspaceTicket } from './lib/types.js'
import type { TicketsLayout } from './lib/ticket-filter.js'
import { configureFirst, fakeHost, renderWithHost, type FakeHost } from './test-host.js'
import { ProjectTicketsPresses, TicketsPanel, type ListedTicket } from './TicketsPanel.js'

// "Add to queue"'s two calls, spies: what is put on the queue, and what is on it already (nothing, unless a test says).
const queueing = vi.hoisted(() => ({ queueLinks: vi.fn(), queuedLinks: vi.fn() }))
vi.mock('./queue/add-to-queue.js', () => queueing)
beforeEach(() => {
  queueing.queueLinks.mockReset().mockResolvedValue({ ok: true })
  queueing.queuedLinks.mockReset().mockResolvedValue(() => false)
})

// The panel reaches the dashboard through the host: a session started with `startSession` (which lands
// on the session itself), a launcher opened with `configureSession`, and the last-update stamp read with
// the server part's `meta`.
let meta: Record<string, unknown> = {}
let host: FakeHost
const render = (ui: ReactElement, mounted?: MountedModules) => {
  host = fakeHost({ p1: { meta } })
  return renderWithHost(ui, host, mounted)
}
/** The starts the host was asked for: `[projectId, prompt]` each. */
const started = () => host.startSession.mock.calls.map(([projectId, prompt]) => [projectId, prompt])

const ticket = (over: Partial<WorkspaceTicket> = {}): WorkspaceTicket => ({
  file: '2026-07-20_do-the-thing.md',
  title: 'Do the thing',
  summary: 'The thing is not done.',
  date: '2026-01-01T00:00:00.000Z',
  planned: false,
  ...over,
})

/** One project's list as the page wires it: its starts go to the row's project, as the page's do. */
function Rows({ tickets, layout, hiddenByFilter, isSelected, onToggleSelect, onOpen = () => {}, onTopic, onClaimed }: {
  tickets: WorkspaceTicket[]
  layout?: TicketsLayout
  hiddenByFilter?: number
  isSelected?: (row: ListedTicket) => boolean
  onToggleSelect?: (row: ListedTicket) => void
  onOpen?: (row: ListedTicket) => void
  onTopic?: (topic: string) => void
  onClaimed?: () => void
}) {
  const host = useModuleHost()
  const { busy, error, run } = useAction()
  const [starting, setStarting] = useState<{ projectId: string; prompt: string } | null>(null)
  return (
    <>
      {error && <p>{error}</p>}
      <TicketsPanel
        projectId="p1"
        rows={tickets.map(t => ({ projectId: 'p1', ticket: t }))}
        {...(layout !== undefined ? { layout } : {})}
        {...(hiddenByFilter !== undefined ? { hiddenByFilter } : {})}
        busy={busy}
        starting={starting}
        isSelected={isSelected}
        onToggleSelect={onToggleSelect}
        onOpen={onOpen}
        onStart={async (row, prompt, failure) => {
          setStarting({ projectId: row.projectId, prompt })
          await run(() => host.startSession(row.projectId, prompt), failure)
          setStarting(null)
        }}
        onConfigure={(row, prompt) => host.configureSession(row.projectId, prompt)}
        onTopic={onTopic}
        onClaimed={onClaimed}
      />
    </>
  )
}

beforeEach(() => {
  meta = {}
})

afterEach(cleanup)

describe('the tickets list', () => {
  test('lists the tickets one a line, saying where each stands, and a claim held by none of the sessions by its holder\'s name', async () => {
    render(<Rows tickets={[ticket({ priority: '8', locked: true, lockedBy: 'agent-1' })]} />)
    expect(await screen.findByText('Do the thing')).toBeTruthy()
    expect(screen.getByText('agent-1').closest('[title]')?.getAttribute('title')).toBe('Claimed by agent-1')
    // The summary is the ticket's page's; the list row is one line.
    expect(screen.queryByText('The thing is not done.')).toBeNull()
  })

  test('a ticket with a plan reads Planned, one without Unplanned', async () => {
    render(<Rows tickets={[ticket({ planned: true }), ticket({ file: 'b.md', title: 'Other' })]} />)
    expect(await screen.findByText('Planned')).toBeTruthy()
    expect(screen.getByText('Unplanned')).toBeTruthy()
  })

  test('a ticket with no plan offers Plan, which starts a session to write it (#685), and no Start', async () => {
    render(<Rows tickets={[ticket({ planned: false })]} />)
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Plan' }))
    // Exactly the exported ask — no second, hidden copy to drift from the button (#1187).
    await waitFor(() => expect(started()).toEqual([['p1', planTicketPrompt('2026-07-20_do-the-thing.md')]]))
    expect(started()[0]?.[1]).toBe('Create tickets/2026-07-20_do-the-thing.plan.md')
  })

  test('a planned ticket offers Start, which spins up an agent working on it, and no Plan', async () => {
    const onOpen = vi.fn()
    render(<Rows tickets={[ticket({ planned: true })]} onOpen={onOpen} />)
    expect(screen.queryByRole('button', { name: 'Plan' })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }))
    await waitFor(() => expect(started()).toEqual([['p1', workOnTicketPrompt('2026-07-20_do-the-thing.md')]]))
    expect(started()[0]?.[1]).toBe('Work on tickets/2026-07-20_do-the-thing.md. Do not start any other ticket.')
    // A sibling of the row's link: starting must not also open the ticket.
    expect(onOpen).not.toHaveBeenCalled()
  })

  test("while a ticket's start is out, its own button spins, not another row's", async () => {
    render(<Rows tickets={[ticket(), ticket({ file: 'b.md', title: 'Other' })]} />)
    host.startSession.mockImplementation(() => new Promise(() => {}))
    const [start, other] = await screen.findAllByRole('button', { name: 'Plan' })
    fireEvent.click(start!)
    await waitFor(() => expect(start!.querySelector('.animate-spin')).not.toBeNull())
    expect(screen.getByText('Starting…').closest('button')).toBe(start)
    expect(other!.querySelector('.animate-spin')).toBeNull()
  })

  test('a ticket in review or waiting offers no start and no plan, and says why on the row', async () => {
    render(
      <Rows
        tickets={[
          ticket({ file: 'a.md', title: 'Reviewed', pr: { label: '#12', url: 'https://example.com/pull/12' } }),
          ticket({ file: 'b.md', title: 'Blocked', waiting: 'the vendor answer' }),
          ticket({ file: 'c.md', title: 'Planned too', planned: true, waiting: 'the vendor answer' }),
        ]}
      />,
    )
    expect(await screen.findByText('Reviewed')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^(start|plan)$/i })).toBeNull()
    for (const title of ['Reviewed', 'Blocked', 'Planned too']) {
      expect(screen.queryByRole('button', { name: new RegExp(`other ways to (work on|plan) ${title}`, 'i') })).toBeNull()
    }
    // Grouped by stage: the waiting rows keep their word with its mark, saying what they wait on.
    expect(within(screen.getByRole('region', { name: 'Waiting' })).getAllByText('Waiting', { selector: 'li *' })[0]?.closest('[title]')?.getAttribute('title')).toBe('Waiting: the vendor answer')
    cleanup()
    // Alone, the row in review says it, and its pull request.
    render(<Rows tickets={[ticket({ file: 'a.md', title: 'Reviewed', pr: { label: '#12', url: 'https://example.com/pull/12' } })]} />)
    expect((await screen.findByText('In review')).closest('[title]')?.getAttribute('title')).toBe('In review: #12')
  })

  test('a claimed ticket offers no start and no plan: an agent is on it', async () => {
    render(<Rows tickets={[ticket({ locked: true, lockedBy: 'agent-1' })]} />)
    expect(await screen.findByText('agent-1')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^(start|plan)$/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /other ways to (work on|plan) do the thing/i })).toBeNull()
  })

  test("a claim says how it stands, beside its session's own mark: working, moving and in colour; waiting on human, pulsing in its own colour; the session ended; any other holder by name, its mark still", async () => {
    const session = (holderStatus: string) => ticket({ locked: true, lockedBy: 'r1', lockedBySession: { id: 'r1', name: 'login-page' }, holderStatus })
    render(<Rows tickets={[session('running')]} />)
    const working = (await screen.findByText('Working')).closest('[title]')!
    expect(working.getAttribute('title')).toBe('Claimed by login-page')
    expect(working.querySelector('svg')?.getAttribute('class')).toContain('text-info')
    expect(working.querySelector('[class*="animate-around"]')).not.toBeNull()
    expect(working.className).toContain('text-info')
    cleanup()
    render(<Rows tickets={[session('waiting')]} />)
    const asking = (await screen.findByText('Waits on your answer')).closest('[title]')!
    expect(asking.querySelector('svg')?.getAttribute('class')).toContain('text-warning')
    expect(asking.querySelector('[class*="animate-pulse"]')).not.toBeNull()
    expect(asking.className).not.toContain('text-info')
    cleanup()
    render(<Rows tickets={[session('done')]} />)
    const ended = (await screen.findByText('Session done')).closest('[title]')!
    expect(ended.querySelector('[class*="animate"]')).toBeNull()
    expect(ended.querySelector('svg')?.getAttribute('class')).not.toContain('text-info')
    cleanup()
    render(<Rows tickets={[ticket({ locked: true, lockedBy: 'alice-laptop' })]} onClaimed={() => {}} />)
    const other = (await screen.findByText('alice-laptop')).closest('[title]')!
    expect(other.querySelector('svg')).not.toBeNull()
    expect(other.querySelector('[class*="animate"]')).toBeNull()
    // Said to a screen reader as well as shown.
    expect(screen.getByRole('button', { name: 'Claimed by alice-laptop' })).toBeTruthy()
  })

  test('topic badges filter on click when the page passes a handler, without opening the row (#1144)', async () => {
    const onOpen = vi.fn()
    const onTopic = vi.fn()
    render(<Rows tickets={[ticket({ topics: ['dx'] })]} onOpen={onOpen} onTopic={onTopic} />)
    const badge = await screen.findByRole('button', { name: 'dx' })
    expect(badge.getAttribute('title')).toBe('Filter by dx')
    fireEvent.click(badge)
    expect(onTopic).toHaveBeenCalledWith('dx')
    expect(onOpen).not.toHaveBeenCalled()
  })

  test('the claim marker filters to claimed tickets on click (#1144); a claim by one of the project\'s sessions opens that session (#1748)', async () => {
    const onClaimed = vi.fn()
    const onOpen = vi.fn()
    render(<Rows tickets={[ticket({ locked: true, lockedBy: 'agent-1' })]} onOpen={onOpen} onClaimed={onClaimed} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Claimed by agent-1' }))
    // A long name is cut, never drawn over the ticket's age.
    expect(screen.getByRole('button', { name: 'Claimed by agent-1' }).className.split(' ')).toContain('min-w-0')
    expect(onClaimed).toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
    cleanup()
    render(<Rows tickets={[ticket({ locked: true, lockedBy: 'r1', lockedBySession: { id: 'r1', name: 'login-page' }, holderStatus: 'running' })]} onClaimed={onClaimed} />)
    fireEvent.click(await screen.findByRole('link', { name: 'Claimed by login-page: working' }))
    expect(screen.getByRole('link', { name: 'Claimed by login-page: working' }).className.split(' ')).toContain('min-w-0')
    expect(host.openSession).toHaveBeenCalledWith('p1', 'r1')
    expect(onClaimed).toHaveBeenCalledTimes(1)
  })

  test('rows carry a selection checkbox only when the page wires one, toggling the row without opening it', async () => {
    const onToggleSelect = vi.fn()
    const onOpen = vi.fn()
    render(<Rows tickets={[ticket()]} isSelected={() => true} onToggleSelect={onToggleSelect} onOpen={onOpen} />)
    const box = await screen.findByRole('checkbox', { name: /select do the thing/i })
    expect(box.getAttribute('data-checked')).not.toBeNull()
    fireEvent.click(box)
    expect(onToggleSelect).toHaveBeenCalledWith({ projectId: 'p1', ticket: expect.objectContaining({ file: '2026-07-20_do-the-thing.md' }) })
    expect(onOpen).not.toHaveBeenCalled()
    cleanup()
    render(<Rows tickets={[ticket()]} />)
    await screen.findByText('Do the thing')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  test('shows the row\'s facts: its priority, its topics and its age (#1144/#1265)', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString()
    // Named with no day, it is dated by its file: two days ago.
    render(<Rows tickets={[ticket({ file: 'do-the-thing.md', priority: '8', topics: ['dx', 'ui'], date: twoDaysAgo })]} />)
    expect((await screen.findByText('P8')).getAttribute('title')).toBe('Priority 8')
    expect(screen.getByText('dx')).toBeTruthy()
    expect(screen.getByText('ui')).toBeTruthy()
    expect(screen.getByText('2d')).toBeTruthy()
  })

  test('a ticket named today reads today, at any hour: its filename holds a day, and its tooltip says the day', async () => {
    const now = new Date()
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    render(<Rows tickets={[ticket({ file: `${day}_dark-mode.md`, date: `${day}T00:00:00.000Z` })]} />)
    const age = await screen.findByText('today')
    expect(age.getAttribute('title')).toBe(now.toLocaleDateString())
  })

  test('the priority column is kept on every row, in a list where no ticket has one too, so the titles stand where the waiting rows put them', async () => {
    render(<Rows tickets={[ticket({ priority: '3' }), ticket({ file: 'b.md', title: 'Other' })]} />)
    const otherRow = (await screen.findByText('Other')).closest('li')!
    expect(otherRow.querySelector('.w-6')).not.toBeNull()
    cleanup()
    render(<Rows tickets={[ticket(), ticket({ file: 'b.md', title: 'Other' })]} />)
    expect((await screen.findByText('Other')).closest('li')!.querySelector('.w-6')).not.toBeNull()
  })

  test('the list renders whatever order it is given (#1144)', async () => {
    render(<Rows tickets={[ticket({ file: 'older.md', title: 'Older' }), ticket({ file: 'newer.md', title: 'Newer' })]} />)
    const titles = (await screen.findAllByRole('link')).map(b => b.textContent)
    expect(titles.findIndex(t => t?.includes('Older'))).toBeLessThan(titles.findIndex(t => t?.includes('Newer')))
  })

  test('opening a row hands back the row, its file the slug the detail route uses (#1144)', async () => {
    const onOpen = vi.fn()
    render(<Rows tickets={[ticket()]} onOpen={onOpen} />)
    fireEvent.click(await screen.findByText('Do the thing'))
    expect(onOpen).toHaveBeenCalledWith({ projectId: 'p1', ticket: expect.objectContaining({ file: '2026-07-20_do-the-thing.md' }) })
  })

  test('a list in more than one stage is grouped by stage, in the order agents take them, however short; one in a single stage is one card', async () => {
    const few = [
      ticket({ file: 'a.md', title: 'Ticket A', planned: true }),
      ticket({ file: 'b.md', title: 'Ticket B' }),
      ticket({ file: 'c.md', title: 'Ticket C', locked: true, lockedBy: 'agent-1' }),
    ]
    render(<Rows tickets={few} />)
    const headings = (await screen.findAllByRole('heading')).map(h => h.textContent)
    expect(headings).toEqual(['Claimed', 'Planned', 'Unplanned'])
    // A part's name says its rows' stage: they do not say it again.
    const planned = screen.getByRole('region', { name: 'Planned' })
    expect(within(planned).queryByText('Planned', { selector: 'li *' })).toBeNull()
    // A claim's mark keeps its word, in its own group too: how it stands, never the group's own name.
    const claimed = within(screen.getByRole('region', { name: 'Claimed' }))
    expect(claimed.getByText('agent-1', { selector: 'li *' }).parentElement!.querySelector('svg')).not.toBeNull()
    expect(claimed.queryByText('Claimed', { selector: 'li *' })).toBeNull()
    cleanup()
    render(<Rows tickets={[few[1]!, ticket({ file: 'd.md', title: 'Ticket D' })]} />)
    await screen.findByText('Ticket B')
    expect(screen.queryAllByRole('heading')).toEqual([])
  })

  test("a row queues its next step from the start button's menu: the plan's ask with no plan, the ticket with one", async () => {
    const addToQueue = queueing.queueLinks
    render(<Rows tickets={[ticket({ planned: false, priority: '8' })]} />)
    await openMenu(await screen.findByRole('button', { name: 'Other ways to plan Do the thing' }))
    fireEvent.click(await screen.findByText('Add to queue'))
    await waitFor(() => expect(addToQueue).toHaveBeenCalledWith(expect.anything(), { projectId: 'p1', links: [{ text: planTicketPrompt('2026-07-20_do-the-thing.md') }] }))
    // The row says it is queued, and starts nothing.
    expect(await screen.findByText('Queued')).toBeTruthy()
    expect(host.startSession).not.toHaveBeenCalled()
    cleanup()
    addToQueue.mockClear()
    render(<Rows tickets={[ticket({ planned: true })]} />)
    await openMenu(await screen.findByRole('button', { name: 'Other ways to work on Do the thing' }))
    fireEvent.click(await screen.findByText('Add to queue'))
    await waitFor(() => expect(addToQueue).toHaveBeenCalledWith(expect.anything(), { projectId: 'p1', links: [{ text: 'Do the thing', href: 'tickets/2026-07-20_do-the-thing.md' }] }))
  })

  test('a claimed row still says its plan is queued, and offers no start', async () => {
    queueing.queuedLinks.mockResolvedValue(() => true)
    render(<Rows tickets={[ticket({ locked: true, lockedBy: 'agent-1' })]} />)
    expect(await screen.findByText('Queued')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Plan/ })).toBeNull()
  })

  test('on a phone, where a row offers no menu, every queued row says so on its second line, after its stage where the row says it', async () => {
    const wide = phoneScreen()
    try {
      queueing.queuedLinks.mockResolvedValue((link: { text: string }) => link.text !== planTicketPrompt('c.md'))
      render(<Rows tickets={[ticket({ locked: true, lockedBy: 'agent-1' }), ticket({ file: 'b.md', title: 'Offered' }), ticket({ file: 'c.md', title: 'Not queued' })]} />)
      await waitFor(() => expect(screen.getAllByText('Queued')).toHaveLength(2))
      const line = (title: string) => screen.getByText(title).closest('li')!.textContent
      expect(line('Do the thing')).toMatch(/agent-1·\s*Queued$/)
      // In the Unplanned part, which names its stage.
      expect(line('Offered')).toMatch(/^Offered\s*Queued$/)
      expect(line('Not queued')).not.toContain('Queued')
    } finally {
      wide()
    }
  })

  test('on a screen narrower than a wide one its facts stand under its title, the claim still a press, and its next step beside it (#2986)', () => {
    const before = window.matchMedia
    window.matchMedia = query => ({ matches: query === '(width < 64rem)', media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList
    try {
      const onClaimed = vi.fn()
      render(<Rows tickets={[ticket(), ticket({ file: 'b.md', title: 'Held', locked: true, lockedBy: 'agent-1' })]} onClaimed={onClaimed} />)
      const row = screen.getByText('Do the thing').closest('li')!
      expect(row.firstElementChild!.textContent).toMatch(/ago$|today$/)
      expect(within(row).getByRole('button', { name: /^Plan/ })).toBeTruthy()
      expect(hiddenAtRest(row)).toEqual([])
      fireEvent.click(screen.getByRole('button', { name: /^Claimed by agent-1/ }))
      expect(onClaimed).toHaveBeenCalled()
    } finally {
      window.matchMedia = before
    }
  })

  test("Start work's Configure first opens the launcher with the ticket's own prompt", async () => {
    render(<Rows tickets={[ticket({ planned: true })]} />)
    await configureFirst('Other ways to work on Do the thing')
    await waitFor(() => expect(host.configureSession).toHaveBeenCalledWith('p1', workOnTicketPrompt('2026-07-20_do-the-thing.md')))
    expect(host.startSession).not.toHaveBeenCalled()
  })

  test("Plan now's Configure first carries the plan ask, not the work ask", async () => {
    render(<Rows tickets={[ticket({ planned: false })]} />)
    await configureFirst('Other ways to plan Do the thing')
    await waitFor(() => expect(host.configureSession).toHaveBeenCalledWith('p1', planTicketPrompt('2026-07-20_do-the-thing.md')))
    expect(host.startSession).not.toHaveBeenCalled()
  })

  test('an empty tickets/ says so where its rows would stand, and what fills it', async () => {
    render(<Rows tickets={[]} />)
    // One plain paragraph, as the look draws an empty page.
    expect((await screen.findByText('No tickets yet. Import your open issues with Update tickets, or write one with New ticket.')).tagName).toBe('P')
  })

  test('an empty list with tickets hidden by the filters says so, and clears them from right there (#1144/#1230)', async () => {
    render(<Rows tickets={[]} hiddenByFilter={3} />)
    expect(await screen.findByText('3 tickets hidden by the filters.')).toBeTruthy()
    expect(screen.queryByText(/No tickets yet/)).toBeNull()
  })
})

describe("a project's own presses", () => {
  test('the update starts the project\'s update command (#1501)', async () => {
    render(<ProjectTicketsPresses projectId="p1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Update tickets' }))
    await waitFor(() => expect(started()).toEqual([['p1', '/update-tickets']]))
  })

  test('a refused update says why (#1169)', async () => {
    render(<ProjectTicketsPresses projectId="p1" />)
    host.startSession.mockResolvedValue({ ok: false, error: 'a session is already active' })
    fireEvent.click(await screen.findByRole('button', { name: 'Update tickets' }))
    expect(await screen.findByText(/already active/i)).toBeTruthy()
  })

  test('beside the update, when tickets/ last caught up, read with `meta`, and that it never did (#1208)', async () => {
    meta = { lastImportedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString() }
    render(<ProjectTicketsPresses projectId="p1" />)
    expect(await screen.findByText('Updated 3h ago')).toBeTruthy()
    expect(host.call).toHaveBeenCalledWith('p1', 'meta', {})
    cleanup()
    meta = {}
    render(<ProjectTicketsPresses projectId="p1" />)
    expect(await screen.findByText('Never updated')).toBeTruthy()
  })

  test('until that is read, and where it cannot be, it is not said that it never did', async () => {
    host = fakeHost({})
    renderWithHost(<ProjectTicketsPresses projectId="p1" />, host)
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p1', 'meta', {}))
    await act(async () => {})
    expect(screen.queryByText('Never updated')).toBeNull()
  })

  test('New ticket is a link to the page a ticket is written on', async () => {
    render(<ProjectTicketsPresses projectId="p1" />)
    const press = await screen.findByRole('link', { name: 'New ticket' })
    expect(press.getAttribute('href')).toBe('/p1/tickets/new')
    fireEvent.click(press)
    expect(host.openPage).toHaveBeenCalledWith('tickets', ['new'], 'p1')
  })
})

describe('the tickets board', () => {
  const board = [
    ticket({ file: 'a.md', title: 'Planned one', planned: true, priority: '8', topics: ['ui'] }),
    ticket({ file: 'b.md', title: 'Unplanned one' }),
    ticket({ file: 'c.md', title: 'Claimed one', planned: true, locked: true, lockedBy: 'agent-1' }),
    ticket({ file: 'd.md', title: 'Waiting one', waiting: 'the API key' }),
  ]
  const column = (name: string) => screen.getByRole('region', { name })

  test('a column per stage, the way a ticket goes, an empty one too, each with its count; a card per ticket in its column', async () => {
    render(<Rows tickets={board} layout="board" />)
    await screen.findByText('Planned one')
    expect(screen.getAllByRole('heading').map(h => h.textContent)).toEqual(['Unplanned', 'Planned', 'Claimed', 'In review', 'Waiting'])
    expect(within(column('Planned')).getByText('Planned one')).toBeTruthy()
    expect(within(column('Claimed')).getByText('agent-1')).toBeTruthy()
    expect(within(column('Waiting')).getByText('the API key')).toBeTruthy()
    expect(within(column('In review')).getByText('No tickets')).toBeTruthy()
    expect(within(column('Unplanned')).getByText('1')).toBeTruthy()
    expect(within(column('Planned')).getByText('P8')).toBeTruthy()
  })

  test("a planned card's Start starts an agent on its work, as its row's does; no other card offers one", async () => {
    render(<Rows tickets={board} layout="board" />)
    fireEvent.click(await within(column('Planned')).findByRole('button', { name: 'Start' }))
    await waitFor(() => expect(started()).toEqual([['p1', workOnTicketPrompt('a.md')]]))
    expect(screen.getAllByRole('button', { name: 'Start' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /^Plan/ })).toBeNull()
  })

  test('a planned card dropped into Claimed starts an agent on its work; dropped anywhere else, or another card into Claimed, nothing', async () => {
    render(<Rows tickets={board} layout="board" />)
    const card = (title: string) => screen.getByText(title).closest('li')!
    await screen.findByText('Planned one')
    // Only a planned card can be taken up.
    expect(card('Planned one').getAttribute('draggable')).toBe('true')
    expect(card('Unplanned one').getAttribute('draggable')).toBe('false')
    expect(card('Claimed one').getAttribute('draggable')).toBe('false')
    // Over any other column, the drop is refused: the column does not take it.
    fireEvent.dragStart(card('Planned one'), { dataTransfer: dataTransfer() })
    for (const name of ['Unplanned', 'Planned', 'In review', 'Waiting']) {
      const over = createEvent.dragOver(column(name), { dataTransfer: dataTransfer() })
      fireEvent(column(name), over)
      expect(over.defaultPrevented).toBe(false)
    }
    fireEvent.drop(column('Waiting'), { dataTransfer: dataTransfer() })
    fireEvent.dragEnd(card('Planned one'))
    expect(host.startSession).not.toHaveBeenCalled()
    // Into Claimed it is taken, and the agent starts.
    fireEvent.dragStart(card('Planned one'), { dataTransfer: dataTransfer() })
    expect(within(column('Claimed')).getByText('Drop to start an agent on it')).toBeTruthy()
    const over = createEvent.dragOver(column('Claimed'), { dataTransfer: dataTransfer() })
    fireEvent(column('Claimed'), over)
    expect(over.defaultPrevented).toBe(true)
    fireEvent.drop(column('Claimed'), { dataTransfer: dataTransfer() })
    await waitFor(() => expect(started()).toEqual([['p1', workOnTicketPrompt('a.md')]]))
    expect(screen.queryByText('Drop to start an agent on it')).toBeNull()
  })

  test('a card opens its ticket', async () => {
    const onOpen = vi.fn()
    render(<Rows tickets={board} layout="board" onOpen={onOpen} />)
    fireEvent.click(await screen.findByText('Waiting one'))
    expect(onOpen).toHaveBeenCalledWith({ projectId: 'p1', ticket: expect.objectContaining({ file: 'd.md' }) })
  })
})

/** What a drag carries, as jsdom has none. */
function dataTransfer() {
  return { effectAllowed: 'all', dropEffect: 'none', setData: () => {}, getData: () => '', types: [] }
}
