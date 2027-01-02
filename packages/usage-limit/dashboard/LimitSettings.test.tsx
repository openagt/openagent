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

const slider = async () => (await screen.findByRole('slider', { name: 'Automations’ pace' })) as HTMLInputElement
const drag = (to: HTMLInputElement, days: number) => fireEvent.change(to, { target: { value: String(days) } })
/** Each account's row, by its words, and where the line is on its bar. */
const rows = () => within(screen.getByRole('list', { name: 'Accounts' })).getAllByRole('listitem').map(row => row.textContent)
const lines = () => within(screen.getByRole('list', { name: 'Accounts' })).getAllByRole('listitem').map(row => row.querySelector<HTMLElement>('[data-line]')?.style.left)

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

describe('the line, in days from an even pace', () => {
  test("it is this computer's, read in no project, and said in words", async () => {
    const call = show(-1)
    const line = await slider()
    expect([line.value, line.min, line.max, line.step]).toEqual(['-1', '-3.5', '3.5', '0.5'])
    expect(line.getAttribute('aria-valuetext')).toBe('1 day behind an even pace')
    expect(screen.getByText('1 day behind an even pace')).toBeTruthy()
    expect(call).toHaveBeenCalledWith('line', {})
    expect(screen.getByText(/^Beta\. Keeps usage for the sessions you start/)).toBeTruthy()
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
    expect(screen.getByText('½ day ahead of an even pace')).toBeTruthy()
    expect((await screen.findByRole('status')).textContent).toBe('Saved')
    expect(saves(call)).toEqual([points(0.5)])
    drag(line, 1.5)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('1½ days ahead of an even pace')).toBeTruthy()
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
    expect(line.value).toBe('-1')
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
  test('whether automations can use it now, or have reached the limit and until when they wait, with the line on its bar', async () => {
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
    expect(rows()).toEqual([
      // 11% used and a day behind: once 11% + 1/7 of the week has gone by, 1.77 days into it, to the next quarter of an hour.
      'Rom89% leftLimit reached, wait until Thu 1:30pm',
      'Suleiman96% leftCan use it until 64% is left',
      'Dani0% leftUsed up, resets Sun 7:00pm',
      'Dani_4Refused, next try in 1 h',
      'Sulieman99% leftCan use it until the month is used up',
      'NewWait until its usage can be read',
      'Old99% leftWait until its usage can be read',
    ])
    expect(lines().map(left => left && Math.round(parseFloat(left)))).toEqual([100, 64, undefined, undefined, undefined, undefined, undefined])
  })

  test('the accounts follow the line as it is dragged, before it is saved', async () => {
    const call = show(-1)
    const line = await slider()
    expect(rows()).toEqual(['Rom89% leftLimit reached, wait until Thu 1:30pm'])
    drag(line, 0)
    expect(rows()).toEqual(['Rom89% leftCan use it until 86% is left'])
    drag(line, 3.5)
    expect(rows()).toEqual(['Rom89% leftCan use it until 36% is left'])
    expect(saves(call)).toEqual([])
  })

  test('with no account, it says so and leads to where one is added', async () => {
    accounts = []
    show()
    fireEvent.click(await screen.findByRole('link', { name: 'Add one' }))
    expect(openSettings).toHaveBeenCalledWith(ACCOUNTS_SETTINGS)
  })
})
