import { describe, expect, test } from 'vitest'
import { ADD_TO_QUEUE } from './add-to-queue.js'
import { fakeHost, placed } from './test-host.js'
import { fakeHost as ticketsHost } from '../test-host.js'
import { planLink, ticketLink } from '../../src/module.js'

describe('"Add to queue"', () => {
  test('a link the queue holds an entry for is done already, read from the queue once; another is not', async () => {
    const host = fakeHost({ p1: placed('[Login page](tickets/login.md) after the review', 'Tidy the loader') })
    const done = await ADD_TO_QUEUE.done!(host, { projectId: 'p1' })
    expect(done({ text: 'Login', href: 'tickets/login.md' })).toBe(true)
    expect(done({ text: 'Tidy the loader' })).toBe(true)
    expect(done({ text: 'Signup', href: 'tickets/signup.md' })).toBe(false)
    expect(host.call.mock.calls).toEqual([['p1', 'queueEntries', {}]])
  })

  test("a ticket, and the ask for its plan, are queued in the section of the ticket's priority, which the link does not say", async () => {
    const urgent = { file: 'urgent.md', title: 'Urgent', summary: '', date: '2026-08-01T00:00:00.000Z', planned: false, priority: '8' }
    const host = ticketsHost({ p1: { list: [urgent], queueEntries: [] } })
    host.act.mockResolvedValue({ ok: true, output: { ok: true } })
    expect(await ADD_TO_QUEUE.run!(host, { projectId: 'p1', links: [ticketLink(urgent), planLink(urgent), { text: 'Tidy the loader' }] })).toEqual({ ok: true })
    expect(host.act.mock.calls.map(([, args]) => args)).toEqual([
      ['add', '[Urgent](tickets/urgent.md)', '--priority', '8'],
      ['add', 'Create tickets/urgent.plan.md', '--priority', '8'],
      ['add', 'Tidy the loader'],
    ])
  })

  test('with tickets that cannot be read nothing is queued, and it says why', async () => {
    const host = ticketsHost({})
    expect(await ADD_TO_QUEUE.run!(host, { projectId: 'p1', links: [{ text: 'Urgent', href: 'tickets/urgent.md' }] })).toMatchObject({ ok: false, error: expect.any(String) })
    expect(host.act).not.toHaveBeenCalled()
  })
})
