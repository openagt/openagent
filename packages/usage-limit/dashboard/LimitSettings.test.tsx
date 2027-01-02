import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { ACCOUNTS_SETTINGS, forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { CodingAgentAccount } from '@openagt/sessions/parts'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
/** A Wednesday. */
const NOW = new Date(2026, 11, 30, 19, 0).getTime()

let accounts: CodingAgentAccount[] | undefined
vi.mock('@openagt/sessions/parts', async original => ({ ...(await original<object>()), useCodingAgentAccounts: () => accounts && { accounts, now: NOW } }))

const { LimitSettings } = await import('./LimitSettings.js')
const { default: definition } = await import('./index.js')

const Logo = () => null
const account = (name: string, more: Partial<CodingAgentAccount>): CodingAgentAccount => ({ id: `claude:${name}`, name, agent: 'Claude', Logo, windows: [], ...more })
/** A week `used` percent gone that resets in `days`. */
const week = (used: number, days: number) => [{ window: 'seven_day', percentUsed: used, resetsAt: NOW + days * DAY }]

/** Half days, in the points the server part keeps the line in. */
const points = (days: number): number => days * (100 / 7)

const openSettings = vi.fn()

/** Settings › Usage limit, its server part reading the line as `days` (`read` saying otherwise) and answering each save by `saved`. */
function show(days = -1, saved: (points: unknown) => ModuleCallResult = output => ({ ok: true, output }), read: () => ModuleCallResult = () => ({ ok: true, output: points(days) })) {
  const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => (name === 'saveLine' ? saved((input as { points: unknown }).points) : read()))
  renderWithHost(<LimitSettings />, fakeHost('@openagt/usage-limit', { callComputer, openSettings }))
  return callComputer
}

/** The points each save asked for, in order. */
function saves(call: ReturnType<typeof show>): unknown[] {
  return call.mock.calls.filter(([name]) => name === 'saveLine').map(([, input]) => (input as { points: unknown }).points)
}

const slider = async () => (await screen.findByRole('slider', { name: 'Kept for you' })) as HTMLInputElement
/** Drag it to where the line is `days` from an even pace: the slider runs the other way, towards more kept. */
const drag = (to: HTMLInputElement, days: number) => fireEvent.change(to, { target: { value: String(-days) } })
const items = (list: string) => within(screen.getByRole('list', { name: list })).getAllByRole('listitem')
/** Each account's row, by its words. */
const rows = () => items('Accounts').map(row => row.textContent)
/** What each account's bar shows: how much of the account is kept for the person, then how much automations can use. */
const bars = () => items('Accounts').map(row => ['[data-kept]', '[data-automations]'].map(part => Math.round(parseFloat(row.querySelector<HTMLElement>(part)?.style.width ?? '0'))))
/** How much is kept at the end of each day of a week, as the chart says it. */
const week7 = () => items('Kept for you at the end of each day of an account’s week').map(day => day.textContent)

beforeEach(() => {
  accounts = [account('Rom', { windows: week(11, 6) })]
})

afterEach(() => {
  cleanup()
  forgetRemembered()
  openSettings.mockClear()
})

test('the module adds Settings › Usage limit, and nothing else', () => {
  expect(Object.keys(definition.hooks)).toEqual(['ui.view'])
  expect(definition.hooks['ui.view']!.map(view => [view.place, view.id])).toEqual([['settings.section', 'usage-limit']])
})

describe('how much is kept for the person', () => {
  test("it is this computer's, read in no project, and said in words", async () => {
    const call = show(-1)
    const line = await slider()
    expect([line.value, line.min, line.max, line.step]).toEqual(['1', '-3.5', '3.5', '0.5'])
    expect(line.getAttribute('aria-valuetext')).toBe('At least 14% of each week')
    expect(screen.getByText('At least 14% of each week')).toBeTruthy()
    expect(call).toHaveBeenCalledWith('line', {})
    expect(screen.getByText(/^Beta\. Keeps part of each account’s weekly usage for you\./)).toBeTruthy()
  })

  test('while it is read, the section says so', () => {
    const call = show()
    call.mockImplementation(() => new Promise<ModuleCallResult>(() => {}))
    expect(screen.getByText('Loading…')).toBeTruthy()
    expect(screen.queryByRole('slider')).toBeNull()
  })

  test('dragged, it is said at once and saved once it rests, and that it was saved is said until it is moved again', async () => {
    const call = show(-1)
    const line = await slider()
    for (const days of [-0.5, 0, 0.5]) drag(line, days)
    expect(screen.getByText('Nothing in the last ½ day of the week')).toBeTruthy()
    expect((await screen.findByRole('status')).textContent).toBe('Saved')
    expect(saves(call)).toEqual([points(0.5)])
    drag(line, 1.5)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('Nothing in the last 1½ days of the week')).toBeTruthy()
  })

  test('the chart says how much is still kept as each day of a week ends, and follows the slider', async () => {
    show(-1)
    const line = await slider()
    expect(week7()).toEqual(['Day 1 100%', 'Day 2 86%', 'Day 3 71%', 'Day 4 57%', 'Day 5 43%', 'Day 6 29%', 'Day 7 14%'])
    drag(line, 1)
    expect(week7()).toEqual(['Day 1 71%', 'Day 2 57%', 'Day 3 43%', 'Day 4 29%', 'Day 5 14%', 'Day 6 0%', 'Day 7 0%'])
  })

  test('moved and the page left at once, it is saved all the same', async () => {
    const call = show(-1)
    drag(await slider(), 1)
    cleanup()
    await waitFor(() => expect(saves(call)).toEqual([points(1)]), { timeout: 200 })
  })

  test('a save that was refused says why, and the line is the saved one again', async () => {
    show(-1, () => ({ ok: false, error: 'a line is a number of percentage points' }))
    const line = await slider()
    drag(line, 2)
    expect((await screen.findByRole('alert')).textContent).toBe('Could not save the limit: a line is a number of percentage points')
    expect(line.value).toBe('1')
  })

  test('a save that could not even be asked says why, and the next one still saves', async () => {
    let down = true
    const call = show(-1, output => {
      if (down) throw new Error('Failed to fetch')
      return { ok: true, output }
    })
    const line = await slider()
    drag(line, 1)
    expect((await screen.findByRole('alert', undefined, { timeout: 3000 })).textContent).toBe('Could not save the limit: Failed to fetch')
    down = false
    drag(line, 2)
    await waitFor(() => expect(saves(call)).toEqual([points(1), points(2)]), { timeout: 3000 })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  test('one that cannot be read says so, with no slider and no account measured against it', async () => {
    show(0, undefined, () => ({ ok: false, error: 'not a number' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not read the limit.')
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.queryByRole('list', { name: 'Accounts' })).toBeNull()
  })
})

describe('where each account stands', () => {
  test('what is left, what of it is kept, whether the limit is reached, and what automations do', async () => {
    accounts = [
      account('Rom', { windows: week(11, 6) }),
      account('Suleiman', { windows: week(4, 3.5) }),
      account('Dani', { windows: week(100, 4) }),
      account('Dani_4', { windows: week(0, 5), out: 'refused, next try in 1 h' }),
      account('Sulieman', { windows: [{ window: 'thirty_day', percentUsed: 1, resetsAt: NOW + 20 * DAY }] }),
      account('New', {}),
      account('Old', { windows: week(1, 1), notReadNow: true }),
    ]
    show(-1)
    await slider()
    expect(screen.getByText('Automations can use 2 of 7')).toBeTruthy()
    expect(rows()).toEqual([
      // 11% used and a day's worth kept to the end: once 11% + 1/7 of the week has gone by, 1.77 days into it, to the next quarter of an hour.
      'Rom89% left100% kept for youLimit reachedAutomations wait until Thu 1:30pm',
      'Suleiman96% left64% kept for youLimit not reachedAutomations can use 32%',
      'Dani0% leftUsed upNobody can use it until Sun 7:00pm',
      'Dani_4Refused, next try in 1 hAutomations can’t use it now',
      'Sulieman99% left0% kept for youNo weekly limitAutomations can use 99%',
      'NewUsage unknownAutomations wait until it can be read',
      'Old99% leftUsage unknownAutomations wait until it can be read',
    ])
    expect(bars()).toEqual([[89, 0], [64, 32], [0, 0], [0, 0], [0, 99], [0, 0], [99, 0]])
  })

  test('the accounts follow the slider as it is dragged, before it is saved', async () => {
    const call = show(-1)
    const line = await slider()
    expect(rows()).toEqual(['Rom89% left100% kept for youLimit reachedAutomations wait until Thu 1:30pm'])
    drag(line, 0)
    expect(rows()).toEqual(['Rom89% left86% kept for youLimit not reachedAutomations can use 3%'])
    drag(line, 3.5)
    expect(rows()).toEqual(['Rom89% left36% kept for youLimit not reachedAutomations can use 53%'])
    expect(saves(call)).toEqual([])
  })

  test('an account automations can use is never said to have 0% for them', async () => {
    // A day into its week, 14.1% of it used: under the line by less than the percent its numbers are said in.
    accounts = [account('Rom', { windows: week(14.1, 6) })]
    show(0)
    await slider()
    expect(rows()).toEqual(['Rom86% left86% kept for youLimit not reachedAutomations can use 1%'])
  })

  test('with no account, it says so and leads to where one is added', async () => {
    accounts = []
    show()
    fireEvent.click(await screen.findByRole('link', { name: 'Add one' }))
    expect(openSettings).toHaveBeenCalledWith(ACCOUNTS_SETTINGS)
  })
})
