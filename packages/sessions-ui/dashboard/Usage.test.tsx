import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { ACCOUNTS_SETTINGS, forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, mountedOf, renderWithHost, type MountedOption } from '@openagt/ui/module/testing'
import { Usage, paceWords, weekOf } from './Usage.js'
import type { AccountRow } from './accounts.js'

// The stop line a module puts on the bars: what its read answers, and its save, as the tests set them.
const sendSpendOffset = vi.fn(async (_points: number): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }))
let savedOffset: number | undefined = 0
const readOffset = vi.fn(async (): Promise<number> => {
  if (savedOffset === undefined) throw new Error('OpenAgent is down')
  return savedOffset
})

/** A module's line on the bars, as usage-limit's puts one there. */
const STOP_LINE: MountedOption<'usage.line'> = { place: 'usage.line', id: 'stop-line', label: 'Automations stop at', reach: 50, read: readOffset, move: (_host, points) => sendSpendOffset(points), package: '@openagt/usage-limit', module: 'usage-limit', projects: [], computer: true }
const NOTHING = mountedOf()
const WITH_LINE = mountedOf({ options: { 'usage.line': [STOP_LINE] } })

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const WEEK = 7 * DAY

/** A week that resets in `days`: its boundary is then at (7 - days) / 7 of it. */
function week(percentUsed: number, days: number) {
  return { window: 'seven_day', percentUsed, resetsAt: Date.now() + days * DAY }
}

/**
 * Suleiman's accounts on a machine shared by a team: two Claude ones of his, the first a limit
 * keeps out so the second is in use, Rom's shared with him, and his Codex login.
 */
const LISTED = {
  claude: [
    { name: 'This computer', who: 'Suleiman', own: true, of: 'suleimansh', mine: true },
    { name: 'Suleiman work', own: false, of: 'suleimansh', mine: true },
    { name: 'Rom', own: false, of: "@brillout's", mine: false },
  ],
  codex: [{ name: 'This computer', who: 'Sulieman', own: true, of: 'suleimansh', mine: true }],
  notInstalled: [],
}
const USED = {
  claude: [
    { name: 'This computer', windows: [{ window: 'five_hour', percentUsed: 3 }, week(20, 3)] },
    { name: 'Suleiman work', windows: [week(32, 5)] },
    { name: 'Rom', windows: [week(90, 1)] },
  ],
  codex: [{ name: 'This computer', windows: [week(100, 2)] }],
}

let listed: unknown = LISTED
let used: unknown = USED
const callComputer = vi.fn(async (name: string, _input: object): Promise<ModuleCallResult> => {
  if (name === 'list') return { ok: true, output: listed }
  if (name === 'usage') return { ok: true, output: used }
  return { ok: false, error: `no ${name}` }
})
const openSettings = vi.fn()

/** The card on the Overview, with the modules `modules` on. */
function render(modules = WITH_LINE) {
  return renderWithHost(<Usage />, fakeHost('@openagt/sessions-ui', { callComputer, openSettings }), modules)
}

/** The card with a module's stop line, once the module's first read has put the handle there. */
async function show() {
  const shown = render()
  await screen.findByLabelText('Automations stop at')
  return shown
}

/** The handle, as the native range it is. */
function handle(): HTMLInputElement {
  return screen.getByLabelText('Automations stop at') as HTMLInputElement
}

/** Each row's words, in order. */
async function rows(): Promise<string[]> {
  const list = await screen.findByLabelText('Accounts')
  return within(list)
    .getAllByRole('button')
    .map(row => row.textContent ?? '')
}

/** Where each row's line is, as a share of its bar; none for a row without one. */
function lines(): (number | undefined)[] {
  return within(screen.getByLabelText('Accounts'))
    .getAllByRole('button')
    .map(row => {
      const line = row.querySelector<HTMLElement>('[data-line]')
      return line ? parseFloat(line.style.left) : undefined
    })
}

beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
  listed = LISTED
  used = USED
  savedOffset = 0
  readOffset.mockClear()
  callComputer.mockClear()
  openSettings.mockClear()
  sendSpendOffset.mockClear()
  sendSpendOffset.mockImplementation(async () => ({ ok: true }))
})
afterEach(cleanup)

describe("the usage card shows every account the person's runs may take", () => {
  test("each is a row, by its agent's mark, a teammate's shared with them too, saying whose it is (#2710)", async () => {
    render()
    expect(await rows()).toEqual(['ClaudeSuleiman80% left', 'ClaudeSuleiman work68% left', 'ClaudeRom10% left', 'CodexSulieman0% left'])
    expect(within(screen.getByLabelText('Accounts')).getAllByRole('button').map(row => row.title)).toEqual(['', '', "@brillout's, shared with the team", ''])
    const list = screen.getByLabelText('Accounts')
    expect(within(list).getAllByRole('img', { name: 'Claude' })).toHaveLength(3)
    expect(within(list).getAllByRole('img', { name: 'Codex' })).toHaveLength(1)
  })

  test('the graph shows the account runs take first, said in use; a press on a row draws that one instead', async () => {
    listed = { ...LISTED, claude: [{ ...LISTED.claude[0]!, limitedUntil: Date.now() + 2 * HOUR }, ...LISTED.claude.slice(1)] }
    await show()
    expect(screen.getByText('in use')).toBeTruthy()
    const pressed = () => within(screen.getByLabelText('Accounts')).getByRole('button', { pressed: true }).textContent
    expect(pressed()).toBe('ClaudeSuleiman work68% left')
    expect(screen.getByText('68%', { selector: 'span.text-2xl' })).toBeTruthy()
    expect(screen.getByText(/^Resets \w+ .* · on pace$/)).toBeTruthy()

    fireEvent.click(within(screen.getByLabelText('Accounts')).getByRole('button', { name: 'Suleiman (Claude): limited' }))
    expect(pressed()).toBe('ClaudeSuleimanlimited')
    expect(screen.queryByText('in use')).toBeNull()
    expect(screen.getByText(/^Limited, free again in 2 h$/)).toBeTruthy()
  })

  test('the own login the agent has no login for is no account of theirs; one account alone is the graph, with no rows', async () => {
    listed = { claude: [LISTED.claude[0]], codex: [{ ...LISTED.codex[0], signedOut: true }], notInstalled: [] }
    await show()
    expect(screen.getByText('Suleiman')).toBeTruthy()
    expect(screen.queryByLabelText('Your accounts')).toBeNull()
  })

  test('one its agent refused, and one signed out, say so and why, never how much their last reading had left (#3249)', async () => {
    const why = 'This Claude account has no paid plan'
    listed = { ...LISTED, claude: [LISTED.claude[0], { ...LISTED.claude[1], limitedUntil: Date.now() + 5 * HOUR, refused: why }, { ...LISTED.claude[2], signedOut: true }], codex: [] }
    await show()
    expect(await rows()).toEqual(['ClaudeSuleiman80% left', 'ClaudeSuleiman workrefused', 'ClaudeRomsigned out'])
    expect(lines().slice(1)).toEqual([undefined, undefined])

    fireEvent.click(within(screen.getByLabelText('Accounts')).getByRole('button', { name: 'Suleiman work (Claude): refused' }))
    expect(screen.getByText('Refused, tried again in 5 h')).toBeTruthy()
    expect(screen.getByText(why)).toBeTruthy()
    expect(screen.queryByText('68%')).toBeNull()

    fireEvent.click(within(screen.getByLabelText('Accounts')).getByRole('button', { name: 'Rom (Claude): signed out' }))
    expect(screen.getByText(/^Signed out: runs skip it/)).toBeTruthy()
    expect(screen.queryByLabelText('Automations stop at')).toBeNull()
  })

  test("with each of theirs at a limit, the graph shows the teammate's their runs take, and whose it is", async () => {
    const out = { limitedUntil: Date.now() + 2 * HOUR }
    listed = { ...LISTED, claude: [{ ...LISTED.claude[0]!, ...out }, { ...LISTED.claude[1]!, ...out }, LISTED.claude[2]!], codex: [] }
    render()
    await rows()
    expect(within(screen.getByLabelText('Accounts')).getByRole('button', { pressed: true }).textContent).toBe('ClaudeRom10% left')
    expect(screen.getByText('in use')).toBeTruthy()
    expect(screen.getByText("@brillout's")).toBeTruthy()
  })

  test("with no account of theirs the team's shared ones are the card's; with none at all it says so, and adding one opens Settings' accounts", async () => {
    listed = { claude: [LISTED.claude[2]], codex: [], notInstalled: [] }
    render()
    expect(await screen.findByText('Rom')).toBeTruthy()
    expect(screen.queryByText('No accounts of yours here')).toBeNull()
    cleanup()
    forgetRemembered()
    localStorage.clear()
    listed = { claude: [], codex: [], notInstalled: [] }
    render()
    expect(await screen.findByText('No accounts of yours here')).toBeTruthy()
    // A link to Settings' accounts: a Ctrl+click is the browser's, a new tab; a plain click opens it here.
    const add = screen.getByRole('link', { name: 'Add an account' })
    expect(add.getAttribute('href')).toBe('/settings/accounts')
    fireEvent.click(add, { ctrlKey: true })
    expect(openSettings).not.toHaveBeenCalled()
    fireEvent.click(add)
    expect(openSettings).toHaveBeenCalledWith(ACCOUNTS_SETTINGS)
  })
})

describe("the usage card's stop line is a module's, the same on every account", () => {
  test('with no module that declares one the card shows the accounts only: no handle, no sentence, no line on a row', async () => {
    render(NOTHING)
    await rows()
    expect(screen.queryByLabelText('Automations stop at')).toBeNull()
    expect(screen.queryByText(/Automations stop at/)).toBeNull()
    expect(lines()).toEqual([undefined, undefined, undefined, undefined])
    expect(readOffset).not.toHaveBeenCalled()
  })

  test("the module's answer is where the handle rests, said in one sentence, in the module's words", async () => {
    savedOffset = 4
    await show()
    // The own login, in use, resets in 3 days: its boundary is at 4/7 of the week.
    expect(Number(handle().value)).toBeCloseTo((3 / 7) * 100 - 4, 1)
    expect(screen.getByText(/^Automations stop at/).textContent).toBe('Automations stop at 39% left on this account. Drag to change.')
    expect(screen.getByText('39%', { selector: 'span.rounded-sm' })).toBeTruthy()
  })

  test("each row's line is the same line on that account's own week, a teammate's too", async () => {
    savedOffset = 10
    await show()
    const [own, work, shared, codex] = lines()
    expect(shared).toEqual(expect.any(Number))
    expect(own).toBeCloseTo((3 / 7) * 100 - 10, 1)
    expect(work).toBeCloseTo((5 / 7) * 100 - 10, 1)
    expect(codex).toBeCloseTo((2 / 7) * 100 - 10, 1)
  })

  test("a teammate's account, picked, has the handle too: one line for every account", async () => {
    savedOffset = 4
    await show()
    fireEvent.click(within(screen.getByLabelText('Accounts')).getByRole('button', { name: /^Rom/ }))
    expect(screen.getByRole('img', { name: /^10% of the week left/ })).toBeTruthy()
    expect(screen.getByLabelText('Automations stop at')).toBeTruthy()
    expect(screen.getByText(/^Automations stop at/).textContent).toMatch(/^Automations stop at \d+% left on this account\. Drag to change\.$/)
  })

  test('an account with a month\'s limit and no week, picked, says so in place of the graph, and no sentence of where automations stop', async () => {
    savedOffset = 4
    used = { ...USED, codex: [{ name: 'This computer', windows: [{ window: 'thirty_day', percentUsed: 10, resetsAt: Date.now() + 9 * DAY }] }] }
    await show()
    expect(screen.queryByText(/^No weekly limit/)).toBeNull()
    fireEvent.click(within(screen.getByLabelText('Accounts')).getByRole('button', { name: /\(Codex\)/ }))
    expect(screen.getByText('No weekly limit: automations use this account until the month is used up.')).toBeTruthy()
    expect(screen.queryByLabelText('Automations stop at')).toBeNull()
    expect(screen.queryByText(/Automations stop at/)).toBeNull()
    expect(lines()).toEqual([expect.any(Number), expect.any(Number), expect.any(Number), undefined])
  })

  test('a line that cannot be read leaves the card without a handle', async () => {
    savedOffset = undefined
    render()
    await waitFor(() => expect(readOffset).toHaveBeenCalled())
    await rows()
    expect(screen.queryByLabelText('Automations stop at')).toBeNull()
  })

  // The saved offset only comes back on the module's next read: a handle bound to it snapped back
  // after every keypress, so twenty presses of an arrow key moved the line by one (#960).
  test('successive moves accumulate instead of snapping back to the last read, and one save goes out once the handle rests', async () => {
    await show()
    const boundary = Number(handle().value)
    fireEvent.change(handle(), { target: { value: String(boundary - 5) } })
    expect(Number(handle().value)).toBeCloseTo(boundary - 5, 5)
    fireEvent.change(handle(), { target: { value: String(boundary - 12) } })
    expect(Number(handle().value)).toBeCloseTo(boundary - 12, 5)
    // The rows' lines follow the handle at once, not the next read.
    expect(lines()[1]).toBeCloseTo((5 / 7) * 100 - 12, 1)
    await waitFor(() => expect(sendSpendOffset).toHaveBeenCalledWith(12))
    expect(sendSpendOffset).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Saved')).toBeTruthy()
  })

  test('a save that fails says why, and the handle goes back to the value the module reads', async () => {
    sendSpendOffset.mockImplementation(async () => ({ ok: false, error: 'not inside a git repository' }))
    await show()
    const boundary = Number(handle().value)
    fireEvent.change(handle(), { target: { value: String(boundary - 10) } })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The line was not saved: not inside a git repository'))
    expect(Number(handle().value)).toBeCloseTo(boundary, 5)
  })

  // The handle is valued 0-100, the track's own scale, so the thumb lands where the line is: the
  // module's reach, ±50 here, is held by the change handler.
  test('dragged to either end of the track, the saved offset still holds to the reach the module gives', async () => {
    used = { claude: [{ name: 'This computer', windows: [week(20, 6)] }], codex: [] }
    listed = { claude: [LISTED.claude[0]], codex: [], notInstalled: [] }
    await show()
    fireEvent.change(handle(), { target: { value: '0' } })
    await waitFor(() => expect(sendSpendOffset).toHaveBeenLastCalledWith(50))
    cleanup()
    forgetRemembered()
    used = { claude: [{ name: 'This computer', windows: [week(20, 1)] }], codex: [] }
    await show()
    fireEvent.change(handle(), { target: { value: '100' } })
    await waitFor(() => expect(sendSpendOffset).toHaveBeenLastCalledWith(-50))
  })

  test('the week is one bar of what is left, a mark where an even pace would have it, colored by how much is left (#3230)', async () => {
    render(NOTHING)
    await rows()
    const bar = () => screen.getByRole('img', { name: /of the week left/ })
    const fill = () => bar().firstElementChild as HTMLElement
    expect(bar().getAttribute('aria-label')).toBe('80% of the week left, 43% at an even pace')
    expect(fill().style.width).toBe('80%')
    expect(fill().className).toContain('bg-success')
    expect(parseFloat(bar().querySelector<HTMLElement>('[data-even-pace]')!.style.left)).toBeCloseTo((3 / 7) * 100, 1)
    expect(screen.getByText('even pace: 43%')).toBeTruthy()
    // None left: an empty bar, reddish.
    fireEvent.click(within(screen.getByLabelText('Accounts')).getByRole('button', { name: 'Sulieman (Codex): 0% left' }))
    expect(fill().style.width).toBe('0%')
    expect(bar().className).toContain('bg-danger/20')
  })
})

describe("an account's week", () => {
  const account = (windows: AccountRow['windows']): AccountRow => ({ id: 'a', name: 'a', own: false, windows })

  test('is placed by when it resets; one past its reset has begun again, empty', () => {
    const now = Date.parse('2026-12-10T12:00:00Z')
    expect(weekOf(account([{ label: 'week', percent: 40, resetsAt: now + 2 * DAY }]), now)).toEqual({ percent: 40, boundary: { startsAt: now - 5 * DAY, resetsAt: now + 2 * DAY, day: 6, percent: (5 / 7) * 100 } })
    expect(weekOf(account([{ label: 'week', percent: 40, resetsAt: now - DAY }]), now)).toEqual({ percent: 0, boundary: { startsAt: now - DAY, resetsAt: now - DAY + WEEK, day: 2, percent: (1 / 7) * 100 } })
    // Nothing to place without when it resets, or without a week.
    expect(weekOf(account([{ label: 'week', percent: 40 }]), now)).toBeUndefined()
    expect(weekOf(account([{ label: 'month', percent: 40, resetsAt: now + DAY }]), now)).toBeUndefined()
  })

  test('says how it is going: on pace near the boundary, else how far over or under', () => {
    const boundary = { startsAt: 0, resetsAt: WEEK, day: 4, percent: 50 }
    expect(paceWords({ percent: 52, boundary })).toBe('on pace')
    expect(paceWords({ percent: 19, boundary })).toBe('2d under pace')
    expect(paceWords({ percent: 70, boundary })).toBe('1d over pace')
  })
})
