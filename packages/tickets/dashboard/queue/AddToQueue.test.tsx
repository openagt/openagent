import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { forgetRemembered } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '../test-host.js'
import type { TicketAsLink } from '../../src/module.js'

const queueing = vi.hoisted(() => ({ queueLinks: vi.fn(), queuedLinks: vi.fn() }))
vi.mock('./add-to-queue.js', () => queueing)
const { AddToQueue } = await import('./AddToQueue.js')

const LINK = { text: 'Do the thing', href: 'tickets/t.md' }
const host = fakeHost()
const render = (ui: ReactElement) => renderWithHost(ui, host)

beforeEach(() => {
  queueing.queueLinks.mockReset().mockResolvedValue({ ok: true })
  queueing.queuedLinks.mockReset().mockResolvedValue(() => false)
})
afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('AddToQueue', () => {
  test('links on the queue already: it rests as Queued from the start; one that is not is offered', async () => {
    queueing.queuedLinks.mockResolvedValue((link: TicketAsLink) => link.href === 'tickets/t.md')
    render(<AddToQueue targets={[{ projectId: 'p1', links: [LINK] }]} resetKey="a" />)
    expect((await screen.findByRole('button', { name: 'Queued' })).getAttribute('aria-disabled')).toBe('true')
    cleanup()
    render(<AddToQueue targets={[{ projectId: 'p1', links: [LINK, { text: 'Other', href: 'tickets/other.md' }] }]} resetKey="a" />)
    await waitFor(() => expect(queueing.queuedLinks).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: 'Add to queue' })).toBeTruthy()
  })

  test('a press queues the links, in order, a project at a time, none for a project with no link; done, it rests with the keyboard still on it', async () => {
    const onDone = vi.fn()
    const first = { projectId: 'p1', links: [LINK, { text: 'Second' }] }
    const second = { projectId: 'p2', links: [{ text: 'Third', href: 'tickets/c.md' }] }
    render(<AddToQueue targets={[first, { projectId: 'p3', links: [] }, second]} resetKey="a" onDone={onDone} />)
    const press = screen.getByRole('button', { name: 'Add to queue' })
    press.focus()
    fireEvent.click(press)
    const rested = await screen.findByRole('button', { name: 'Queued' })
    expect(queueing.queueLinks.mock.calls.map(([, group]) => group)).toEqual([first, second])
    expect(onDone).toHaveBeenCalledOnce()
    expect(rested.getAttribute('aria-disabled')).toBe('true')
    // Not `disabled`: a browser moves the focus off a disabled button, to the page.
    expect((rested as HTMLButtonElement).disabled).toBe(false)
    expect(document.activeElement).toBe(rested)
    fireEvent.click(rested)
    expect(queueing.queueLinks).toHaveBeenCalledTimes(2)
  })

  test('while it adds, it says so', async () => {
    queueing.queueLinks.mockReturnValue(new Promise(() => {}))
    render(<AddToQueue targets={[{ projectId: 'p1', links: [LINK] }]} resetKey="a" />)
    fireEvent.click(screen.getByRole('button', { name: 'Add to queue' }))
    expect(await screen.findByRole('button', { name: 'Adding…' })).toBeTruthy()
  })

  test('a failure stops at its project, says why and leaves the press ready to try again', async () => {
    queueing.queueLinks.mockResolvedValue({ ok: false, error: 'the repository has no remote' })
    render(<AddToQueue targets={[{ projectId: 'p1', links: [LINK] }, { projectId: 'p2', links: [LINK] }]} resetKey="a" />)
    fireEvent.click(screen.getByRole('button', { name: 'Add to queue' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'the repository has no remote')
    expect(queueing.queueLinks).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Add to queue' }).getAttribute('aria-disabled')).toBeNull()
  })

  test('a rested press arms again when the set it acted on changes; `label` words it with how the set stands', async () => {
    const page = (key: string) => <AddToQueue targets={[{ projectId: 'p1', links: [LINK] }]} resetKey={key} label={(done, { left }) => `${done ? 'Queued' : 'Add'}: ${left} of 3`} />
    const { rerender } = render(page('a'))
    fireEvent.click(screen.getByRole('button', { name: 'Add: 1 of 3' }))
    await screen.findByRole('button', { name: 'Queued: 1 of 3' })
    rerender(page('b'))
    expect(await screen.findByRole('button', { name: 'Add: 1 of 3' })).toBeTruthy()
  })
})
