import { readSessions } from '@openagt/sessions/parts'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { mountedOf, type MountedModules } from '@openagt/ui/module/testing'
import { HotTicketsCard } from './HotTicketsCard.js'
import { priorityTone } from './lib/ticket-priority.js'
import { fakeHost, renderWithHost, NO_MODULES, type Answers, type FakeHost } from './test-host.js'
import { hiddenAtRest } from '../../ui/dashboard/test-controls.js'

// "Add to queue"'s two calls, spies: what is put on the queue, and what is on it already (nothing, unless a test says).
const queueing = vi.hoisted(() => ({ queueLinks: vi.fn(), queuedLinks: vi.fn() }))
vi.mock('./queue/add-to-queue.js', () => queueing)
beforeEach(() => {
  queueing.queueLinks.mockReset().mockResolvedValue({ ok: true })
  queueing.queuedLinks.mockReset().mockResolvedValue(() => false)
})

// The card on the Overview, rendered from nothing but this package: a host answering the tickets
// command and the project's sessions, and, unless a test mounts one, no other module. Whether a row
// leads to a queue is the installed modules' business, not the card's.

const alpha = { id: 'p1', name: 'alpha', remote: 'github.com/me/project' }
const beta = { id: 'p2', name: 'beta', remote: 'github.com/me/project' }

const ticket = (file: string, over: Record<string, unknown> = {}) => ({ file, title: file.replace(/\.md$/, ''), summary: '', date: '2026-08-01T00:00:00.000Z', planned: false, ...over })

let host: FakeHost
const render = (answers: Answers, sessions: Parameters<typeof fakeHost>[1] = {}, modules: MountedModules = NO_MODULES) => {
  host = fakeHost(answers, sessions)
  return renderWithHost(<HotTicketsCard projects={[alpha, beta]} />, host, modules)
}

afterEach(cleanup)

describe('HotTicketsCard', () => {
  test('pools every project: a claimed ticket, an unclaimed one at 7+ by its priority, the rest off the card', async () => {
    render({
      p1: { list: [ticket('held.md', { locked: true, lockedBy: 'someone', priority: '2' }), ticket('urgent.md', { priority: '9' }), ticket('later.md', { priority: '3' })] },
      p2: { list: [ticket('also-urgent.md', { priority: '7' })] },
    })
    expect(await screen.findByText('held')).toBeTruthy()
    expect(screen.getByText('urgent')).toBeTruthy()
    expect(screen.getByText('also-urgent')).toBeTruthy()
    expect(screen.queryByText('later')).toBeNull()
    // Held by no session of the project's: held for nobody, and who claimed it said on its mark.
    expect(screen.getByLabelText('No session works on it, claimed by someone')).toBeTruthy()
    // A priority reads as it does on Tickets: in the same words and the same tone.
    expect(screen.getByLabelText('Priority 9').className).toContain(priorityTone('9'))
    expect(screen.getByLabelText('Priority 7').className).toContain(priorityTone('7'))
    // The project said at each row's end, beside its fact when it has one.
    expect(screen.getAllByText(/alpha/)).toHaveLength(2)
    expect(screen.getByText(/beta/)).toBeTruthy()
    expect(host.call).toHaveBeenCalledWith('p1', 'list', {})
    // Only the sessions holding a claim are asked for; a project with none claimed asks for no session.
    expect(readSessions).toHaveBeenCalledWith('p1', { ids: ['someone'] })
    expect(readSessions).toHaveBeenCalledTimes(1)
  })

  test('a high-priority ticket in review stays off the card; a waiting one, of any priority, is in Waiting with what it waits on', async () => {
    render({
      p1: {
        list: [
          ticket('urgent.md', { priority: '9' }),
          ticket('reviewed.md', { priority: '9', pr: { label: '#12', url: 'u' } }),
          ticket('blocked.md', { priority: '9', waiting: 'the vendor' }),
          ticket('low-blocked.md', { priority: '2', waiting: 'the design review' }),
        ],
      },
      p2: { list: [] },
    })
    expect(await screen.findByText('urgent')).toBeTruthy()
    expect(screen.queryByText('reviewed')).toBeNull()
    expect(screen.getByLabelText('Waiting on the vendor')).toBeTruthy()
    expect(screen.getByText('blocked')).toBeTruthy()
    expect(screen.getByText('low-blocked')).toBeTruthy()
    expect(screen.getByText(/the vendor/)).toBeTruthy()
    expect(screen.getByText(/the design review/)).toBeTruthy()
    // The heading's count: the two waiting tickets.
    expect(within(screen.getByRole('region', { name: 'Waiting' })).getAllByRole('listitem')).toHaveLength(2)
  })

  test('a row opens the ticket\'s page; a claim held by one of the project\'s sessions opens that session', async () => {
    render(
      { p1: { list: [ticket('held.md', { locked: true, lockedBy: 'session-1' })] }, p2: { list: [] } },
      { p1: [{ id: 'session-1', name: 'login-page', status: 'running', startedAt: '2026-08-01T00:00:00.000Z' }] },
    )
    fireEvent.click(await screen.findByText('held'))
    expect(host.openPage).toHaveBeenCalledWith('tickets', ['held.md'], 'p1')
    expect(screen.getByRole('link', { name: 'held' }).getAttribute('href')).toBe('/p1/tickets/held.md')
    // The session at work opens from the mark that says so.
    fireEvent.click(screen.getByRole('link', { name: 'Its session is working, claimed by login-page: open the session' }))
    expect(host.openSession).toHaveBeenCalledWith('p1', 'session-1')
  })

  test('a claim is told apart by its session: one at work, or waiting on an answer, is being worked on; one whose session stopped holds the ticket for nobody', async () => {
    render(
      {
        p1: {
          list: [
            ticket('busy.md', { locked: true, lockedBy: 'session-1' }),
            ticket('asking.md', { locked: true, lockedBy: 'session-2' }),
            ticket('left.md', { locked: true, lockedBy: 'session-3' }),
          ],
        },
        p2: { list: [] },
      },
      {
        p1: [
          { id: 'session-1', status: 'running', startedAt: '2026-08-01T00:00:00.000Z' },
          { id: 'session-2', status: 'waiting', startedAt: '2026-08-01T00:00:00.000Z' },
          { id: 'session-3', status: 'stopped', startedAt: '2026-08-01T00:00:00.000Z' },
        ],
      },
    )
    await screen.findByText('busy')
    const working = screen.getByRole('region', { name: 'Being worked on' }).textContent
    expect(working).toContain('busy')
    expect(working).toContain('asking')
    expect(screen.getByRole('region', { name: 'Claimed, session stopped' }).textContent).toContain('left')
    expect(screen.getByLabelText('Its session waits on your answer, claimed by session-2: open the session')).toBeTruthy()
    // The claims held for nobody come first: they are the ones a person has to act on.
    expect(within(screen.getByRole('region', { name: 'Hot tickets' })).getAllByRole('region')[0]!.getAttribute('aria-label')).toBe('Claimed, session stopped')
  })

  test('a claim whose session stopped is gone on with in its session, or let go: the claim is lifted, whoever holds it, and the card reads again; it is not offered to the queue meanwhile', async () => {
    render(
      { p1: { list: [ticket('left.md', { locked: true, lockedBy: 'session-3' })], 'release left.md --force': { ok: true } }, p2: { list: [] } },
      { p1: [{ id: 'session-3', status: 'stopped', startedAt: '2026-08-01T00:00:00.000Z' }] },
    )
    await screen.findByText('left')
    expect(screen.queryByRole('button', { name: 'Add to queue' })).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: 'Continue' }))
    expect(host.openSession).toHaveBeenCalledWith('p1', 'session-3')
    const reads = host.call.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Release' }))
    await waitFor(() => expect(host.act).toHaveBeenCalledWith('p1', ['release', 'left.md', '--force'], 'tickets'))
    await waitFor(() => expect(host.call.mock.calls.length).toBeGreaterThan(reads))
  })

  test('a release that is refused says why on a line of its own, under the title and the presses', async () => {
    render(
      { p1: { list: [ticket('left.md', { locked: true, lockedBy: 'session-3' })] }, p2: { list: [] } },
      { p1: [{ id: 'session-3', status: 'stopped', startedAt: '2026-08-01T00:00:00.000Z' }] },
    )
    await screen.findByText('left')
    fireEvent.click(screen.getByRole('button', { name: 'Release' }))
    const why = await screen.findByRole('alert')
    expect(why.className.split(' ')).toEqual(expect.arrayContaining(['order-last', 'basis-full']))
    expect(why.closest('li')!.className).toContain('flex-wrap')
  })

  test('a claimed ticket in review stays in Claimed but is not offered to the queue', async () => {
    render(
      { p1: { list: [ticket('held.md', { locked: true, lockedBy: 'someone', pr: { label: '#12', url: 'u' } }), ticket('urgent.md', { priority: '8' })] }, p2: { list: [] } },
      {},
    )
    expect(await screen.findByText('held')).toBeTruthy()
    // Only the ready ticket's row offers the action.
    expect(screen.getAllByRole('button', { name: 'Add to queue' })).toHaveLength(1)
  })

  test('each row offers its ticket to the queue, as a link', async () => {
    render({ p1: { list: [ticket('urgent.md', { priority: '8' })] }, p2: { list: [] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Add to queue' }))
    await waitFor(() => expect(queueing.queueLinks).toHaveBeenCalledTimes(1))
    expect(queueing.queueLinks.mock.calls[0]![1]).toEqual({ projectId: 'p1', links: [{ text: 'urgent', href: 'tickets/urgent.md' }] })
    expect(await screen.findByRole('button', { name: 'Queued' })).toBeTruthy()
  })

  test('a row\'s press always shows, just after its priority (#2986)', async () => {
    render({ p1: { list: [ticket('urgent.md', { priority: '8' })] }, p2: { list: [] } }, {})
    const press = await screen.findByRole('button', { name: 'Add to queue' })
    const fact = screen.getByText(/^Priority 8/)
    expect(fact.compareDocumentPosition(press) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(hiddenAtRest(press.closest('li')!)).toEqual([])
  })

  test('says what the empty state means, and names a project whose command failed while the others show', async () => {
    render({ p1: { list: [] }, p2: { list: [] } })
    expect(await screen.findByText('No ticket is claimed, high priority or waiting.')).toBeTruthy()
    cleanup()
    render({ p1: { list: [ticket('urgent.md', { priority: '8' })] } })
    expect((await screen.findByRole('alert')).textContent).toBe('Could not read the tickets of beta: no answer for p2: list')
    expect(screen.getByText('urgent')).toBeTruthy()
  })

  test("OpenAgent not answering (restarting, say) is not the card's to say: no red line, the read just waits for the next one", async () => {
    // Projects of its own: a read of a project is shared while it is on its way, and an earlier test's may be; no read kept from one either.
    forgetRemembered()
    const one = { id: 'p8', name: 'one', remote: 'github.com/me/one' }
    const two = { id: 'p9', name: 'two', remote: 'github.com/me/two' }
    const unreachable = Object.assign(new Error('OpenAgent did not answer'), { name: 'Unreachable' })
    host = fakeHost({ p8: { list: [ticket('urgent.md', { priority: '8' })] }, p9: { list: [] } })
    const answered = host.call.getMockImplementation()!
    host.call.mockImplementation(async (projectId, name, input) => {
      if (projectId === 'p9') throw unreachable
      return answered(projectId, name, input)
    })
    renderWithHost(<HotTicketsCard projects={[one, two]} />, host, NO_MODULES)
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p9', 'list', {}))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/did not answer|Try again/)).toBeNull()
  })

  test('a kind with nothing in it has no heading', async () => {
    render({ p1: { list: [ticket('urgent.md', { priority: '9' })] }, p2: { list: [] } })
    expect(await screen.findByText('urgent')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'High priority' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Waiting' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Claimed, session stopped' })).toBeNull()
  })

  test('the link at its heading opens the Tickets page', async () => {
    render({ p1: { list: [] }, p2: { list: [] } })
    await screen.findByText('No ticket is claimed, high priority or waiting.')
    const title = screen.getByRole('link', { name: 'Tickets' })
    expect(title.getAttribute('href')).toBe('/tickets')
    fireEvent.click(title)
    expect(host.openPage).toHaveBeenCalledWith('tickets')
  })
})
