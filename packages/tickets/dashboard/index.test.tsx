import { describe, expect, test } from 'vitest'
import type { UiAction, UiActionAt, UiOption, UiView } from '@openagt/ui/module'
import tickets from './index.js'
import { fakeHost } from './test-host.js'
import { POPULATE_ACTION, populateId, UPDATE_TICKETS_PROMPT } from '../src/module.js'

// "Update tickets", the fix of this computer's step "Populate the tickets" (`../src/attention.ts`):
// a session on the update prompt, in the project the step's item names.
const fix = tickets.hooks['ui.action']!.find((action: UiAction): action is UiActionAt<'attention.fix'> => action.place === 'attention.fix' && action.id === POPULATE_ACTION)!

describe('the fix of "Populate the tickets"', () => {
  test("starts the update in the item's project", async () => {
    const host = fakeHost()
    expect(await fix.run!(host, { item: populateId('shop-1') })).toEqual({ ok: true })
    expect(host.startSession.mock.calls).toEqual([['shop-1', UPDATE_TICKETS_PROMPT]])
  })

  test('a refused start says why; an item that names no project starts nothing', async () => {
    const host = fakeHost()
    host.startSession.mockResolvedValueOnce({ ok: false, error: 'a session is already active' })
    expect(await fix.run!(host, { item: populateId('shop-1') })).toEqual({ ok: false, error: 'a session is already active' })
    expect(await fix.run!(host, { item: 'other' })).toEqual({ ok: false, error: 'No project to update the tickets of.' })
    expect(host.startSession).toHaveBeenCalledOnce()
  })
})

// The jump (⌘K) finds a project's tickets by their titles, each opening its own page.
describe('the tickets the jump finds', () => {
  const finder = tickets.hooks['ui.option']!.find(option => option.place === 'jump.places')! as Extract<UiOption, { place: 'jump.places' }>
  const ticket = (file: string, title: string) => ({ file, title, summary: '', date: '2026-08-01T00:00:00.000Z', planned: false })

  test("lists every project's tickets by title, each opening its page there; a project whose list fails lists none", async () => {
    const host = fakeHost({ p1: { list: [ticket('2026-12-03_seat-map.md', 'Venues with a seat map: pick your seat')] }, p2: { list: [ticket('2026-12-03_refunds.md', 'Refunds')] } })
    expect(finder.label).toBe('Tickets')
    expect(await finder.list(host, ['p1', 'p2', 'gone'])).toEqual([
      { name: 'Venues with a seat map: pick your seat', also: ['2026-12-03_seat-map.md'], projectId: 'p1', opens: { page: 'tickets', path: ['2026-12-03_seat-map.md'] }, facts: [{ label: 'In', text: 'Tickets' }] },
      { name: 'Refunds', also: ['2026-12-03_refunds.md'], projectId: 'p2', opens: { page: 'tickets', path: ['2026-12-03_refunds.md'] }, facts: [{ label: 'In', text: 'Tickets' }] },
    ])
  })
})

// Another page that shows `tickets/<file>` (a queue's entry) calls it by the ticket's title.
describe('the names of the tickets other pages show', () => {
  const page = tickets.hooks['ui.view']!.find(view => view.place === 'app.page')! as Extract<UiView, { place: 'app.page' }>
  const ticket = (file: string, title: string) => ({ file, title, summary: '', date: '2026-08-01T00:00:00.000Z', planned: false })

  test('an open ticket by the list, a closed one read by its own file, its plan too; one that is gone has none', async () => {
    const host = fakeHost({
      p1: {
        list: [ticket('2026-12-03_seat-map.md', 'Seat map')],
        'show 2026-12-01_refunds.md': { ticket: { ...ticket('2026-12-01_refunds.md', 'Refunds'), closed: {}, content: '' } },
        'show 2026-01-01_gone.md': null,
      },
    })
    expect(await page.names!(host, 'p1', ['tickets/2026-12-03_seat-map.md', 'tickets/2026-12-01_refunds.md', 'tickets/2026-12-01_refunds.plan.md', 'tickets/2026-01-01_gone.md'])).toEqual({
      'tickets/2026-12-03_seat-map.md': { title: 'Seat map' },
      'tickets/2026-12-01_refunds.md': { title: 'Refunds' },
      'tickets/2026-12-01_refunds.plan.md': { title: 'Plan: Refunds', href: 'tickets/2026-12-01_refunds.md' },
    })
  })
})
