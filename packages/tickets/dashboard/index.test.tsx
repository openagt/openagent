import { describe, expect, test } from 'vitest'
import type { UiAction, UiActionAt, UiOption } from '@openagt/ui/module'
import tickets from './index.js'
import { fakeHost } from './test-host.js'
import { POPULATE_ACTION, populateId, UPDATE_TICKETS_PROMPT } from '../src/module.js'

// "Update tickets", the fix of this computer's step "Populate the tickets" (`../src/attention.ts`):
// a run on the update prompt, in the project the step's item names.
const fix = tickets.hooks['ui.action']!.find((action: UiAction): action is UiActionAt<'attention.fix'> => action.place === 'attention.fix' && action.id === POPULATE_ACTION)!

describe('the fix of "Populate the tickets"', () => {
  test("starts the update in the item's project", async () => {
    const host = fakeHost()
    expect(await fix.run!(host, { item: populateId('shop-1') })).toEqual({ ok: true })
    expect(host.startRun.mock.calls).toEqual([['shop-1', UPDATE_TICKETS_PROMPT]])
  })

  test('a refused start says why; an item that names no project starts nothing', async () => {
    const host = fakeHost()
    host.startRun.mockResolvedValueOnce({ ok: false, error: 'a session is already active' })
    expect(await fix.run!(host, { item: populateId('shop-1') })).toEqual({ ok: false, error: 'a session is already active' })
    expect(await fix.run!(host, { item: 'other' })).toEqual({ ok: false, error: 'No project to update the tickets of.' })
    expect(host.startRun).toHaveBeenCalledOnce()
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
      { id: '2026-12-03_seat-map.md', name: 'Venues with a seat map: pick your seat', also: ['2026-12-03_seat-map.md'], projectId: 'p1', page: 'tickets', path: ['2026-12-03_seat-map.md'] },
      { id: '2026-12-03_refunds.md', name: 'Refunds', also: ['2026-12-03_refunds.md'], projectId: 'p2', page: 'tickets', path: ['2026-12-03_refunds.md'] },
    ])
  })
})
