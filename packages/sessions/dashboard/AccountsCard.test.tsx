import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'

const atWork = vi.hoisted(() => vi.fn(async (): Promise<unknown> => []))
vi.mock('./parts/server.js', async original => ({ ...(await original<object>()), sessionsServer: { atWork } }))
const { AccountsCard, ConnectAgent, UsageCard } = await import('./AccountsCard.js')

const HOUR = 3_600_000

/** The clipboard, as a press that copies writes to it. */
function stubClipboard() {
  const writeText = vi.fn(() => Promise.resolve())
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

type Agents = { claude: unknown[]; codex: unknown[] }

/** The words of a change of the accounts, with the sign-in's code where it hands one over. */
function changeOf(input: object): [args: string[], code?: string] {
  const { args, code } = input as { args: string[]; code?: string }
  return code !== undefined ? [args, code] : [args]
}

/**
 * The card on a host whose server part answers a read by its name, and a change of the accounts by its words
 * (`changeAccounts`). The changes the card asked for are answered.
 */
function hostFor(answer: (args: string[], input?: string) => Promise<ModuleCallResult>, others: () => Record<string, unknown[]> = () => ({})) {
  const change = vi.fn(async (args: string[], code?: string) => answer(args, code))
  // What each agent needs to run here, read by an agent's row with no account: every agent can run, unless the test answers `states` itself.
  const callComputer = vi.fn(async (name: string, input: object) => (name === 'changeAccounts' ? change(...changeOf(input)) : name === 'others' ? { ok: true as const, output: others() } : name === 'states' ? answer([name]).then(said => (said.ok && Array.isArray(said.output) ? said : { ok: true as const, output: [] })) : answer([name])))
  return { host: fakeHost('@openagt/sessions', { callComputer }), change, callComputer }
}

function renderCard(list: (args: string[]) => ModuleCallResult, usage: Agents | Promise<Agents> = { claude: [], codex: [] }) {
  const { host, change } = hostFor(async args => (args[0] === 'usage' ? { ok: true, output: await usage } : list(args)))
  renderWithHost(<AccountsCard />, host)
  return change
}

/** A card with one account each on a computer where `adding` answers what the test says, recording what was asked. */
function renderAdding(addingNow: () => Record<string, unknown>, more: (args: string[], input: string | undefined) => ModuleCallResult = () => ({ ok: true, output: {} }), list: Agents = { claude: [{ name: 'This computer', who: 'Ada', own: true }], codex: [] }) {
  const calls: { args: string[]; input: string | undefined }[] = []
  const { host } = hostFor(async (args, input) => {
    calls.push({ args, input })
    if (args[0] === 'list') return { ok: true, output: list }
    if (args[0] === 'usage') return { ok: true, output: { claude: [], codex: [] } }
    if (args[0] === 'adding') return { ok: true, output: addingNow() }
    return more(args, input)
  })
  renderWithHost(<AccountsCard />, host)
  return calls
}

/** Press "Add" at the card's title and pick the agent the account is for: its dialog opens, named for the account. */
const add = async (agent: 'Claude Code' | 'Codex'): Promise<HTMLElement> => {
  const trigger = await screen.findByRole('button', { name: 'Add an account' })
  await waitFor(() => {
    if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
    if (trigger.getAttribute('aria-expanded') !== 'true') throw new Error('the menu did not open')
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: agent === 'Claude Code' ? 'Add a Claude account' : 'Add a Codex account' }))
  return await screen.findByRole('dialog', { name: agent === 'Claude Code' ? 'Add a Claude account' : 'Add a Codex account' })
}

/** Open an account's row, where what can be done with it is. */
const openRow = async (name: string): Promise<void> => void fireEvent.click(await screen.findByRole('button', { name: `Details of ${name}` }))

/** An account's place on the card. */
const rowOf = (name: string): HTMLElement => screen.getByRole('button', { name: `Details of ${name}` }).closest('li')!

/** How much is left of each of an account's limits, as its row says it. */
const limitsOf = (name: string): (string | null)[] => within(rowOf(name)).queryAllByRole('meter').map(meter => `${meter.getAttribute('aria-label')}: ${meter.getAttribute('aria-valuetext')}`)

const listed = (claude: unknown[], codex: unknown[] = []) => (): ModuleCallResult => ({ ok: true, output: { claude, codex } })

describe('AccountsCard', () => {
  test('with one account an agent, nothing rotates: no word of what happens at a limit', async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }], [{ name: 'This computer', who: 'Ada C', own: true }]))
    await screen.findByRole('button', { name: 'Details of Ada' })
    expect(screen.queryByRole('button', { name: 'Which account a session uses' })).toBeNull()
  })

  afterEach(() => {
    cleanup()
    forgetRemembered()
    localStorage.clear()
  })

  test("a row says what is left of each of the account's limits and when it resets; the rest is behind it, its place in the order too; which one sessions start on is the Default profile's to say, not a press here (#3072, #3361)", async () => {
    const now = Date.now()
    renderCard(listed([{ name: 'Work', own: false, limitedUntil: now + 3 * HOUR, limitedAt: now - 2.5 * HOUR }, { name: 'This computer', who: 'Ada', own: true, computer: 'Mac', of: '@ada', mine: true, shared: true }, { name: 'Spare', own: false }, { name: 'Old', own: false }], [{ name: 'This computer', who: 'Ada C', own: true }]), {
      claude: [
        { name: 'Work', windows: [{ window: 'five_hour', percentUsed: 100 }] },
        { name: 'This computer', windows: [{ window: 'five_hour', percentUsed: 2 }, { window: 'seven_day', percentUsed: 61, resetsAt: now + 2 * 24 * HOUR }] },
        { name: 'Spare', windows: [] },
        { name: 'Old', windows: [{ window: 'five_hour', percentUsed: 40 }], at: new Date(2026, 9, 31, 14, 5).getTime() },
      ],
      codex: [{ name: 'This computer', windows: [{ window: 'thirty_day', percentUsed: 10 }] }],
    })
    // What the card does with the accounts, said by the card itself: behind an ⓘ, as an agent here has more than one.
    expect(await screen.findByText('Agent provider accounts')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Which account a session uses' })).toBeTruthy()
    await screen.findByRole('button', { name: 'Details of Ada' })
    await waitFor(() => expect(limitsOf('Ada')).toEqual(['5 h: 98% left', 'week: 39% left, resets in 2 days']))
    // A limit a session hit, its reading saying no reset.
    expect(within(rowOf('Work')).getByText('Limited, resets in 3 h')).toBeTruthy()
    expect(limitsOf('Old')).toEqual(['5 h: 60% left'])
    expect(limitsOf('Ada C')).toEqual(['month: 90% left'])
    // Two limits have their names on the row, and so has a lone 5 hours; a lone month goes without (#3367).
    const names = (name: string) => within(rowOf(name)).getAllByRole('meter').map(limit => /^(5 h|Week|Month)/.exec(limit.textContent!)?.[0])
    expect(names('Ada')).toEqual(['5 h', 'Week'])
    expect(names('Old')).toEqual(['5 h'])
    expect(names('Ada C')).toEqual([undefined])
    // Whose it is and where it comes from are behind the row.
    expect(rowOf('Ada').textContent).not.toMatch(/yours|shared|Mac/i)
    await openRow('Spare')
    const facts = (name: string) => Object.fromEntries([...rowOf(name).querySelectorAll('dl > div')].map(fact => [fact.querySelector('dt')!.textContent, fact.querySelector('dd')!.textContent]))
    expect(rowOf('Spare').textContent).toContain('Usage not known yet')
    expect(facts('Spare')).toMatchObject({ Order: '3rd of 4' })
    expect(screen.queryByRole('button', { name: /first$/ })).toBeNull()
    await openRow('Old')
    // What its last session saw, said with when.
    expect(facts('Old')).toMatchObject({ 'Usage as of': expect.stringMatching(/^\d+[smhdwy] ago, from its last session$/) })
    await openRow('Work')
    expect(facts('Work')).toMatchObject({ From: 'Added', Limit: expect.stringMatching(/^Resets .*, hit 2h ago$/), Order: '1st of 4' })
    await openRow('Ada')
    expect(facts('Ada')).toMatchObject({ From: 'Your Claude login on Mac', Whose: 'Yours · shared with the team', Order: '2nd of 4 · next in line' })
  })

  test('In use is on each account a session is running on now, one signed in alone too, and on none when nothing runs; which one the next session starts on is behind the row (#3418)', async () => {
    const session = (driver: string, codingAccount?: string) => ({ projectId: 'p', projectName: 'p', sessionId: `${driver} ${codingAccount}`, status: 'running', startedAt: '2026-12-31T12:00:00Z', driver, codingAccount })
    const accounts = listed([{ name: 'Dani', own: false }, { name: 'Suleiman', own: false }, { name: 'This computer', who: 'Rom', own: true }], [{ name: 'Suleiman', own: false }])
    const inUse = () => screen.queryAllByText('In use').map(badge => [badge.closest('section')!.getAttribute('aria-label'), badge.closest('button')!.getAttribute('aria-label')])
    atWork.mockResolvedValue([session('claude-code', 'Suleiman'), session('claude-code', 'Suleiman'), session('claude-code', 'This computer'), session('codex'), session('codex', 'Dani')])
    renderCard(accounts)
    await screen.findByRole('button', { name: 'Details of Rom' })
    await waitFor(() => expect(inUse()).toEqual([['Claude Code', 'Details of Suleiman'], ['Claude Code', 'Details of Rom']]))
    await openRow('Dani')
    expect(rowOf('Dani').textContent).toContain('1st of 3 · next in line')
    cleanup()
    forgetRemembered()
    localStorage.clear()
    atWork.mockResolvedValue([session('codex', 'Suleiman')])
    renderCard(accounts)
    await waitFor(() => expect(inUse()).toEqual([['Codex', 'Details of Suleiman']]))
    cleanup()
    forgetRemembered()
    localStorage.clear()
    atWork.mockResolvedValue([])
    renderCard(accounts)
    await screen.findByRole('button', { name: 'Details of Dani' })
    expect(inUse()).toEqual([])
  })

  test("the account picked in the Default profile stands first, before the ones that reset sooner, and says why (#3418)", async () => {
    renderCard(listed([{ name: 'Suleiman', own: false }, { name: 'Dani', own: false, picked: true }]))
    await screen.findByRole('button', { name: 'Details of Dani' })
    expect(screen.getAllByRole('button', { name: /^Details of/ }).map(row => row.getAttribute('aria-label'))).toEqual(['Details of Dani', 'Details of Suleiman'])
    await openRow('Dani')
    expect(rowOf('Dani').textContent).toContain('1st of 2 · next in line · picked in the Default agent profile')
  })

  test('an account signed out is not next in line, as no session takes it (#3418)', async () => {
    renderCard(listed([{ name: 'Rom', own: false, signedOut: true }, { name: 'Dani', own: false }, { name: 'Dani_4', own: false, signedOut: true }, { name: 'Suleiman', own: false }], [{ name: 'Rom C', own: false, signedOut: true }, { name: 'Dani C', own: false, signedOut: true }]))
    await screen.findByRole('button', { name: 'Details of Rom' })
    const orderOf = async (name: string) => {
      await openRow(name)
      return [...rowOf(name).querySelectorAll('dl > div')].find(fact => fact.querySelector('dt')!.textContent === 'Order')!.querySelector('dd')!.textContent
    }
    expect(await orderOf('Rom')).toBe('1st of 4')
    expect(await orderOf('Dani')).toBe('2nd of 4 · next in line')
    expect(await orderOf('Suleiman')).toBe('4th of 4')
    // Of Codex's, all signed out, none is.
    expect(await orderOf('Rom C')).toBe('1st of 2')
  })

  test("an open row says the moment each limit resets, and how the account's week is going against an even pace; a shorter window has no pace (#3356)", async () => {
    const DAY = 24 * HOUR
    renderCard(listed([{ name: 'Rom', own: false }, { name: 'Dani', own: false }]), {
      claude: [
        // Half its week gone.
        { name: 'Rom', windows: [{ window: 'five_hour', percentUsed: 10, resetsAt: Date.now() + HOUR }, { window: 'seven_day', percentUsed: 52, resetsAt: Date.now() + 3.5 * DAY }] },
        { name: 'Dani', windows: [{ window: 'seven_day', percentUsed: 85, resetsAt: Date.now() + 3.5 * DAY }] },
      ],
      codex: [],
    })
    const resets = async (name: string) => {
      await openRow(name)
      const facts = [...rowOf(name).querySelectorAll('dl > div')]
      return [...facts.find(fact => fact.querySelector('dt')!.textContent === 'Resets')!.querySelectorAll('dd > span')].map(line => line.textContent)
    }
    await screen.findByRole('button', { name: 'Details of Rom' })
    await waitFor(() => expect(limitsOf('Rom')).toHaveLength(2))
    expect(await resets('Rom')).toEqual([expect.stringMatching(/ \(5 h\)$/), expect.stringMatching(/ \(week, on pace\)$/)])
    expect(await resets('Dani')).toEqual([expect.stringMatching(/ \(week, 2d over pace\)$/)])
  })

  test("a row says the account's plan, and its bars are as long as the plan's capacity beside the largest one, whichever agent's (#3361)", async () => {
    const read = (name: string) => ({ name, windows: [{ window: 'seven_day', percentUsed: 50 }] })
    renderCard(listed([{ name: 'Rom', own: false, signedInAs: { plan: 'Ultra' } }, { name: 'Dani', own: false, signedInAs: { plan: 'Max' } }], [{ name: 'Rom C', own: false, signedInAs: { plan: 'plus' } }]), { claude: [read('Rom'), read('Dani')], codex: [read('Rom C')] })
    await screen.findByRole('button', { name: 'Details of Rom' })
    await waitFor(() => expect(limitsOf('Rom')).toHaveLength(1))
    const width = (name: string) => rowOf(name).querySelector<HTMLElement>('[data-capacity]')!.style.width
    expect(['Rom', 'Dani', 'Rom C'].map(width)).toEqual(['100%', '25%', '5%'])
    expect(['Ultra', 'Max', 'Plus'].map(plan => screen.getByText(plan).closest('button')!.getAttribute('aria-label'))).toEqual(['Details of Rom', 'Details of Dani', 'Details of Rom C'])
  })

  test('an account Claude Code refused over its plan or a payment says so on its row, with where to pay and a press that asks Claude again; why, in its words, is behind it (#3361)', async () => {
    const refused = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due. Renew it at https://claude.ai/settings/billing"
    const { host, callComputer } = hostFor(async args =>
      args[0] === 'usage'
        ? { ok: true, output: { claude: [{ name: 'Dani_4', windows: [{ window: 'five_hour', percentUsed: 3 }] }, { name: 'Dani', windows: [{ window: 'five_hour', percentUsed: 20 }] }], codex: [] } }
        : listed([{ name: 'Dani_4', own: false, limitedUntil: Date.now() + 5 * HOUR, refused }, { name: 'Dani', own: false }, { name: 'Theirs', own: false, mine: false, of: "@rom's", shared: true, limitedUntil: Date.now() + 5 * HOUR, refused }])(),
    )
    renderWithHost(<AccountsCard />, host)
    await screen.findByRole('button', { name: 'Details of Dani_4' })
    const row = within(rowOf('Dani_4'))
    // No account has a colour (#3385).
    expect(row.getByText('Payment failed, or plan ended').className).toContain('text-muted-foreground')
    // What was read of it before says nothing now.
    expect(limitsOf('Dani_4')).toEqual([])
    expect(row.getByRole('link', { name: 'Pay for Dani_4 now' }).getAttribute('href')).toBe('https://claude.ai/settings/billing')
    fireEvent.click(row.getByRole('button', { name: 'Check Dani_4 again' }))
    await waitFor(() => expect(callComputer).toHaveBeenCalledWith('recheck', {}))
    // A teammate's is theirs to pay.
    expect(within(rowOf('Theirs')).queryByRole('link', { name: /^Pay/ })).toBeNull()
    await openRow('Dani_4')
    // Open, the row has it among its presses, once: a narrow row shows it there alone (#3367).
    fireEvent.click(row.getByRole('button', { name: 'Check Dani_4 again' }))
    await waitFor(() => expect(callComputer.mock.calls.filter(([name]) => name === 'recheck')).toHaveLength(2))
    const fact = [...rowOf('Dani_4').querySelectorAll('dl > div')].map(one => [one.querySelector('dt')!.textContent, one.querySelector('dd')!.textContent] as const)
    expect(fact.find(([name]) => name === 'Refused')?.[1]?.startsWith(`${refused}Sessions don't use it until `)).toBe(true)
    expect(fact.some(([name]) => name === 'Limit')).toBe(false)
  })

  test('an account refused for another reason names no payment', async () => {
    renderCard(listed([{ name: 'Dani', own: false, limitedUntil: Date.now() + 5 * HOUR, refused: 'Your sign-in was refused.' }]))
    await screen.findByRole('button', { name: 'Details of Dani' })
    expect(within(rowOf('Dani')).getByText('Refused, next try in 5 h')).toBeTruthy()
    expect(within(rowOf('Dani')).queryByRole('link')).toBeNull()
  })

  test('an answer an earlier version of the card kept in the browser still draws', async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }]))
    expect(await screen.findByText('Ada')).toBeTruthy()
    await waitFor(() => expect(Object.keys(localStorage).some(key => key.includes('account-rotation:list'))).toBe(true))
    const kept = Object.entries(localStorage).find(([key]) => key.includes('account-rotation:list'))
    expect(kept).toBeTruthy()
    // The shape 0.1.0's card kept: a change of it crashes the card on the next visit, before any read.
    expect(JSON.parse(kept![1] as string).value ?? JSON.parse(kept![1] as string)).toMatchObject({ ok: true, accounts: { claude: [{ name: 'This computer' }] } })
  })

  test('the accounts show at once, and how full they are when that is read', async () => {
    let answer!: (usage: Agents) => void
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }]), new Promise<Agents>(resolve => (answer = resolve)))
    expect(await screen.findByText('Ada')).toBeTruthy()
    expect(screen.queryByRole('meter')).toBeNull()
    answer({ claude: [{ name: 'This computer', windows: [{ window: 'seven_day', percentUsed: 7 }] }], codex: [] })
    expect((await screen.findByRole('meter', { name: 'week' })).getAttribute('aria-valuenow')).toBe('93')
  })

  test("the person's own login with nothing read says no usage at all, and nothing false", async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }]), { claude: [{ name: 'This computer', windows: [] }], codex: [] })
    expect(await screen.findByText('Ada')).toBeTruthy()
    await waitFor(() => expect(document.querySelector('[data-slot="skeleton"], .animate-pulse')).toBeNull())
    expect(screen.queryByText(/used/i)).toBeNull()
  })

  test('one account has no order to say, and a bar only with a reading', async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }]), { claude: [{ name: 'This computer', windows: [] }], codex: [] })
    expect(await screen.findByText('Ada')).toBeTruthy()
    expect(screen.queryByText('In use')).toBeNull()
  })

  test('an agent with no account keeps its place on the card, as a row that adds one; "Add", at the card\u2019s title, lists both agents', async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }], [{ name: 'This computer', signedOut: true, own: true }]))
    expect(await screen.findByText('Ada')).toBeTruthy()
    const codex = screen.getByRole('region', { name: 'Codex' })
    expect(codex.textContent).toContain('No account')
    // An agent has an account already: this press is not the page's primary.
    expect(within(codex).getByRole('button', { name: 'Add a Codex account' }).textContent).toBe('Add account')
    expect(within(codex).queryByRole('button', { name: /^Details of/ })).toBeNull()
    expect(await add('Codex')).toBeTruthy()
  })

  test('no account at all, a fresh server: a row an agent, each with its press that opens its dialog, and "Add" at the title as with accounts there', async () => {
    renderCard(listed([{ name: 'This computer', signedOut: true, own: true }], []))
    const claude = await screen.findByRole('region', { name: 'Claude Code' })
    const codex = screen.getByRole('region', { name: 'Codex' })
    expect([claude.textContent, codex.textContent]).toEqual(['Claude CodeNo accountAdd account', 'CodexNo accountAdd account'])
    expect(screen.getByRole('button', { name: 'Add an account' })).toBeTruthy()
    fireEvent.click(within(codex).getByRole('button', { name: 'Add a Codex account' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add a Codex account' })
    expect(within(dialog).getByRole('textbox', { name: 'Whose account' })).toBeTruthy()
    // The other way is said in the window, not on the page.
    expect(dialog.textContent).toContain("To add your terminal's own login instead, run codex login in a terminal.")
    expect(codex.textContent).not.toContain('codex login')
  })

  test("with no account at all the first agent's press is the page's primary on the Accounts page, and no press is on the Overview, where the page has its own", async () => {
    renderCard(listed([], []))
    const claude = await screen.findByRole('button', { name: 'Add a Claude account' })
    const codex = screen.getByRole('button', { name: 'Add a Codex account' })
    expect(claude.className).not.toBe(codex.className)
    cleanup()
    forgetRemembered()
    localStorage.clear()
    const { host } = hostFor(async args => ({ ok: true, output: args[0] === 'adding' ? {} : { claude: [], codex: [] } }))
    renderWithHost(<UsageCard />, host)
    const quietClaude = await screen.findByRole('button', { name: 'Add a Claude account' })
    expect(quietClaude.className).toBe(screen.getByRole('button', { name: 'Add a Codex account' }).className)
  })

  test('an agent whose program is not installed is offered no Add: its row says so, and with none installed there is no "Add" at the title', async () => {
    renderCard(() => ({ ok: true, output: { claude: [{ name: 'This computer', who: 'Ada', own: true }], codex: [{ name: 'This computer', signedOut: true, own: true }], notInstalled: ['codex'] } }))
    const trigger = await screen.findByRole('button', { name: 'Add an account' })
    await waitFor(() => {
      if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
      if (trigger.getAttribute('aria-expanded') !== 'true') throw new Error('the menu did not open')
    })
    expect(await screen.findByRole('menuitem', { name: 'Add a Claude account' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Add a Codex account' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Codex', hidden: true }).textContent).toContain('Not installed')
    cleanup()
    forgetRemembered()
    localStorage.clear()
    renderCard(() => ({ ok: true, output: { claude: [{ name: 'This computer', signedOut: true, own: true }], codex: [{ name: 'This computer', signedOut: true, own: true }], notInstalled: ['claude', 'codex'] } }))
    expect((await screen.findByRole('region', { name: 'Claude Code' })).textContent).toContain('Not installed')
    expect(screen.queryByRole('button', { name: /^Add a/ })).toBeNull()
  })

  test('closing the dialog gives the focus back to the press that opened it', async () => {
    renderCard(listed([{ name: 'This computer', signedOut: true, own: true }], []))
    const press = await screen.findByRole('button', { name: 'Add a Claude account' })
    press.focus()
    fireEvent.click(press)
    const dialog = await screen.findByRole('dialog', { name: 'Add a Claude account' })
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('textbox', { name: 'Whose account' })))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(press))
  })

  test('closing the dialog opened from the "Add" menu gives the focus back to "Add"', async () => {
    renderAdding(() => ({ claude: {}, codex: {} }))
    const dialog = await add('Claude Code')
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('textbox', { name: 'Whose account' })))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add an account' })))
  })

  test("calls the person's own login who it is, not what the command calls it", async () => {
    renderCard(listed([{ name: 'Work', own: false }, { name: 'This computer', who: 'Ada', own: true }]))
    await openRow('Ada')
    expect(screen.queryByText('This computer')).toBeNull()
  })

  test("says the command's refusal, of the read and of the press", async () => {
    renderCard(args => (args[0] === 'list' ? { ok: true, output: { claude: [{ name: 'A', own: true }, { name: 'B', own: false }], codex: [] } } : { ok: false, error: 'There is no claude account named B.' }))
    await openRow('B')
    fireEvent.click(screen.getByRole('button', { name: "Remove B's account" }))
    fireEvent.click(within(screen.getByRole('group', { name: "Remove B's account" })).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('There is no claude account named B.')).toBeTruthy()
    cleanup()
    forgetRemembered()
    localStorage.clear()
    renderCard(() => ({ ok: false, error: 'account-rotation did not answer' }))
    await waitFor(() => expect(screen.getByText('account-rotation did not answer')).toBeTruthy())
  })

  test('adding asks whose account it is, starts the sign-in, follows it, and shows the account once it ended', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    const calls = renderAdding(() => now, args => {
      if (args[0] === 'add') now = { claude: { adding: { name: 'Dani' } }, codex: {} }
      return { ok: true, output: {} }
    })
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in to Claude' }))
    // The sign-in is followed in the dialog, not in the card behind it.
    expect(await within(dialog).findByText(/sign in to Dani's Claude account and press Authorize/)).toBeTruthy()
    expect(calls.some(call => call.args.join(' ') === 'add claude Dani')).toBe(true)
    const listsBefore = calls.filter(call => call.args[0] === 'list').length
    now = { claude: {}, codex: {} }
    // The account is there: the dialog closes by itself, and nothing is given up.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5000 })
    await waitFor(() => expect(calls.filter(call => call.args[0] === 'list').length).toBeGreaterThan(listsBefore))
    expect(calls.some(call => call.args[0] === 'add-cancel')).toBe(false)
  })

  test('once the sign-in ended, the dialog closes without drawing its form again', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    renderAdding(() => now, args => {
      if (args[0] === 'add') now = { claude: { adding: { name: 'Dani' } }, codex: {} }
      return { ok: true, output: {} }
    })
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in to Claude' }))
    expect(await within(dialog).findByText(/sign in to Dani's Claude account and press Authorize/)).toBeTruthy()
    const drawn: Node[] = []
    const watch = new MutationObserver(records => drawn.push(...records.flatMap(record => [...record.addedNodes])))
    watch.observe(document.body, { childList: true, subtree: true })
    now = { claude: {}, codex: {} }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5000 })
    watch.disconnect()
    expect(drawn.some(node => node instanceof Element && (node.matches('input[name="account-name"]') || node.querySelector('input[name="account-name"]') !== null))).toBe(false)
  })

  test('the press stays busy from the press until a read shows the sign-in under way', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    renderAdding(() => now)
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    const press = within(dialog).getByRole('button', { name: 'Sign in to Claude' }) as HTMLButtonElement
    fireEvent.click(press)
    // The command answered, and the read after it does not show the sign-in yet.
    await waitFor(() => expect(press.disabled).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(press.disabled).toBe(true)
    now = { claude: { adding: { name: 'Dani' } }, codex: {} }
    expect(await within(dialog).findByText(/sign in to Dani's Claude account/, undefined, { timeout: 5000 })).toBeTruthy()
  })

  test('a sign-in that does not go through keeps the dialog open with why, and asks again; closed, the card does not say it a second time', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    const calls = renderAdding(() => now, args => {
      if (args[0] === 'add') now = { claude: { adding: { name: 'Dani' } }, codex: {} }
      return { ok: true, output: {} }
    })
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in to Claude' }))
    expect(await within(dialog).findByText(/sign in to Dani's Claude account/)).toBeTruthy()
    now = { claude: { failed: 'Nobody signed in in time.' }, codex: {} }
    expect((await within(dialog).findByRole('alert', undefined, { timeout: 5000 })).textContent).toBe('Nobody signed in in time.')
    expect(within(dialog).getByRole('textbox', { name: 'Whose account' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
    // Said in the dialog, it is forgotten by the command too: no other card or page says it again.
    await waitFor(() => expect(calls.some(call => call.args.join(' ') === 'add-cancel claude')).toBe(true))
    // Opened again, the old failure is not said: it is a new try.
    expect(within(await add('Claude Code')).queryByRole('alert')).toBeNull()
  }, 15_000)

  test('a sign-in that fails again with the same words gives the press back, saying why', async () => {
    // Each read a new answer, as one over the wire is. Started, the sign-in is under way; it fails before any read sees it, as the last one did.
    renderAdding(() => ({ claude: { failed: 'The sign-in service is not answering.' }, codex: {} }), args => (args[0] === 'add' ? { ok: true, output: { adding: { name: 'Dani' } } } : { ok: true, output: {} }))
    const dialog = await add('Claude Code')
    expect((await within(dialog).findByRole('alert')).textContent).toBe('The sign-in service is not answering.')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    const press = within(dialog).getByRole('button', { name: 'Sign in to Claude' }) as HTMLButtonElement
    fireEvent.click(press)
    await waitFor(() => expect(press.disabled).toBe(true))
    await waitFor(() => expect(press.disabled).toBe(false), { timeout: 5000 })
    expect(within(dialog).getByRole('alert').textContent).toBe('The sign-in service is not answering.')
  })

  test('a retry stays busy until its own command answers, though a read of the last failure lands meanwhile', async () => {
    let now: Record<string, unknown> = { claude: {}, codex: {} }
    let reads = 0
    let adds = 0
    let answer: ((done: ModuleCallResult) => void) | undefined
    const { host } = hostFor(async (args): Promise<ModuleCallResult> => {
      if (args[0] === 'list') return { ok: true, output: { claude: [{ name: 'This computer', who: 'Ada', own: true }], codex: [] } }
      if (args[0] === 'usage') return { ok: true, output: { claude: [], codex: [] } }
      // Each read a new answer, as one over the wire is.
      if (args[0] === 'adding') {
        reads++
        return { ok: true, output: structuredClone(now) }
      }
      if (args[0] !== 'add') return { ok: true, output: {} }
      if (++adds === 1) {
        now = { claude: { adding: { name: 'Dani' } }, codex: {} }
        return { ok: true, output: now['claude'] }
      }
      // The second try's command is slow to answer.
      return new Promise(resolve => (answer = resolve))
    })
    renderWithHost(<AccountsCard />, host)
    const dialog = await add('Claude Code')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in to Claude' }))
    await within(dialog).findByText(/sign in to Dani's Claude account/)
    now = { claude: { failed: 'Nobody signed in in time.' }, codex: {} }
    expect((await within(dialog).findByRole('alert', undefined, { timeout: 5000 })).textContent).toBe('Nobody signed in in time.')
    const press = within(dialog).getByRole('button', { name: 'Sign in to Claude' }) as HTMLButtonElement
    fireEvent.click(press)
    await waitFor(() => expect(adds).toBe(2))
    expect(press.disabled).toBe(true)
    // The tab is shown again, and reads the last try's failure once more.
    const before = reads
    fireEvent(document, new Event('visibilitychange'))
    await waitFor(() => expect(reads).toBeGreaterThan(before))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(press.disabled).toBe(true)
    answer?.({ ok: false, error: 'Cancelled.' })
  }, 15_000)

  test("says the command's refusal of a name, and keeps asking", async () => {
    renderAdding(() => ({ claude: {}, codex: {} }), () => ({ ok: false, error: 'There is an account named Dani already.' }))
    await add('Claude Code')
    fireEvent.change(screen.getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Dani' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Claude' }))
    expect(await screen.findByText('There is an account named Dani already.')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Whose account' })).toBeTruthy()
  })

  test('with no browser here, Claude: the page to open in a private window, its link to copy, and the code goes to the command on standard input, never among its arguments', async () => {
    const writeText = stubClipboard()
    const calls = renderAdding(() => ({ claude: { noBrowser: true, adding: { name: 'Dani', url: 'https://claude.example/sign-in', paste: true } }, codex: {} }))
    const link = await screen.findByRole('link', { name: /Open Claude/ })
    expect(link.getAttribute('href')).toBe('https://claude.example/sign-in')
    expect(screen.getByRole('status').textContent).toMatch(/^Open the link in a private window, sign in to Dani's Claude account/)
    fireEvent.click(screen.getByRole('button', { name: 'Copy link for a private window' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://claude.example/sign-in'))
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Code from Claude' }), { target: { value: 'the-code' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(calls.find(call => call.args[0] === 'add-code')).toEqual({ args: ['add-code', 'claude'], input: 'the-code' }))
  })

  test('Done says the code is being checked, and a code Claude did not take is said, with the box ready for another', async () => {
    let now: Record<string, unknown> = { claude: { adding: { name: 'Dani', url: 'https://claude.example/sign-in', paste: true, checking: true } }, codex: {} }
    renderAdding(() => now)
    const checking = await screen.findByRole('button', { name: 'Checking…' })
    expect((checking as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    forgetRemembered()
    now = { claude: { adding: { name: 'Dani', url: 'https://claude.example/sign-in', paste: true, refused: true } }, codex: {} }
    renderAdding(() => now)
    expect(await screen.findByText(/Claude didn't accept that code/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
  })

  test("with a browser here, Claude: the page it opened will do, signed in to the account; else the link goes into a private window (#2756)", async () => {
    renderAdding(() => ({ claude: { adding: { name: 'Dani', url: 'https://claude.example/sign-in', paste: true } }, codex: {} }))
    expect(await screen.findByText(/^If the page that opened in this computer's browser shows Dani's Claude account, press Authorize there\. Otherwise, open the link in a private window/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy link for a private window' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Code from Claude' })).toBeTruthy()
  })

  test('with no browser here, Codex: the code to type, and where, in a private window', async () => {
    const writeText = stubClipboard()
    renderAdding(() => ({ claude: { adding: { name: 'Dani', url: 'https://auth.example/device', code: 'ABCD-1234' } }, codex: {} }))
    expect(await screen.findByText('ABCD-1234')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'auth.example/device' })).toBeTruthy()
    expect(screen.getByText(/in a private window, sign in to Dani's ChatGPT account/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Copy link for a private window' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://auth.example/device'))
  })

  test('with no browser here, signing in is said in its own words', async () => {
    renderAdding(() => ({ claude: { noBrowser: true }, codex: { noBrowser: true } }))
    await add('Codex')
    expect(await screen.findByText(/Gives you a code to enter on ChatGPT's website/)).toBeTruthy()
  })

  test("an open row says who the login is at the agent's service, and renames the account; a teammate's has no field", async () => {
    const run = renderCard(
      listed([
        { name: 'This computer', who: 'Ada', own: true, of: 'ada', mine: true, signedInAs: { name: 'Ada', email: 'ada@example.com', plan: 'Max' } },
        { name: 'Rom', own: false, of: "@rom's", mine: false, shared: true, signedInAs: { email: 'rom@example.com' } },
      ]),
    )
    await openRow('Ada')
    const facts = Object.fromEntries([...screen.getByRole('button', { name: 'Details of Ada' }).closest('li')!.querySelectorAll('dl > div')].map(fact => [fact.querySelector('dt')!.textContent, fact.querySelector('dd')!.textContent]))
    expect(facts).toMatchObject({ 'Signed in as': 'Ada · ada@example.com', Whose: 'Yours · not shared' })
    // Sharing it is the person's, who is told first what the agents' makers say of it.
    expect(screen.getByRole('button', { name: 'Share Ada with the team' })).toBeTruthy()
    const terms = screen.getByRole('link', { name: 'forbid sharing accounts' })
    expect([terms.closest('p')!.textContent, terms.getAttribute('href')]).toEqual(["⚠️ Anthropic's terms forbid sharing accounts.", 'https://www.anthropic.com/legal/consumer-terms'])
    const field = screen.getByRole('textbox', { name: 'Account name' }) as HTMLInputElement
    // It opens on the name the row shows; the same name is nothing to save.
    expect(field.value).toBe('Ada')
    expect((screen.getByRole('button', { name: 'Rename' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(field, { target: { value: ' Ada at work ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    await waitFor(() => expect(run).toHaveBeenCalledWith(['rename', 'claude', 'This computer', 'Ada at work']))
    await openRow('Rom')
    expect(screen.getByRole('button', { name: 'Details of Rom' }).closest('li')!.querySelector('dl')!.textContent).toContain("Signed in asrom@example.comFromAddedWhose@rom's · shared with the team")
    expect(screen.queryByRole('link', { name: 'forbid sharing accounts' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Account name' })).toBeNull()
  })

  test("an owner of the team sees the accounts only others use under the card, and removes any, a shared one too; a member removes no one else's (#3467)", async () => {
    let others = [{ name: 'Ana work', of: "@ana's", added: '2026-12-20T10:00:00.000Z' }]
    const rom = { name: 'Rom', own: false, of: "@rom's", mine: false, shared: true }
    const list = (account: object) => hostFor(async args => (args[0] === 'usage' ? { ok: true, output: { claude: [], codex: [] } } : args[0] === 'remove' ? ((others = []), { ok: true, output: {} }) : listed([account])()), () => ({ claude: others, codex: [] }))
    const { host, change } = list({ ...rom, removable: true })
    renderWithHost(<AccountsCard />, host)
    await openRow('Rom')
    expect(screen.getByRole('button', { name: "Remove Rom's account" })).toBeTruthy()
    const theirs = await screen.findByRole('region', { name: "Other people's accounts" })
    const row = within(theirs).getByRole('listitem')
    expect(row.textContent).toContain("Ana work@ana's")
    fireEvent.click(within(row).getByRole('button', { name: "Remove Ana work, @ana's account" }))
    expect(change).not.toHaveBeenCalled()
    fireEvent.click(within(within(row).getByRole('group', { name: 'Remove Ana work' })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(change).toHaveBeenCalledWith(['remove', 'claude', 'Ana work']))
    await waitFor(() => expect(screen.queryByRole('region', { name: "Other people's accounts" })).toBeNull())
    cleanup()
    forgetRemembered()
    localStorage.clear()
    renderWithHost(<AccountsCard />, list(rom).host)
    await openRow('Rom')
    expect(screen.queryByRole('button', { name: "Remove Rom's account" })).toBeNull()
  })

  test('a full account says when it resets as a limited one does, though no session hit its limit yet (#2535)', async () => {
    const now = Date.now()
    renderCard(listed([{ name: 'Rom', own: false, limitedUntil: now + 2 * 24 * HOUR + 60_000 }, { name: 'Dani_4', own: false }, { name: 'Dani', own: false }]), {
      claude: [
        { name: 'Rom', windows: [{ window: 'seven_day', percentUsed: 100, resetsAt: now + 2 * 24 * HOUR + 60_000 }] },
        { name: 'Dani_4', windows: [{ window: 'seven_day', percentUsed: 100, resetsAt: now + 54 * HOUR }] },
        { name: 'Dani', windows: [{ window: 'five_hour', percentUsed: 100, resetsAt: now + 3 * HOUR }, { window: 'seven_day', percentUsed: 30, resetsAt: now + 5 * 24 * HOUR }] },
      ],
      codex: [],
    })
    await screen.findByRole('button', { name: 'Details of Rom' })
    await waitFor(() => expect(limitsOf('Dani_4')).toEqual(['week: 0% left, resets in 2 days']))
    // Its limit's line says it: not twice.
    expect(limitsOf('Rom')).toEqual(['week: 0% left, resets in 2 days'])
    expect(rowOf('Rom').textContent).not.toMatch(/limited/i)
    expect(limitsOf('Dani')).toEqual(['5 h: 0% left, resets in 3 h', 'week: 70% left, resets in 5 days'])
  })

  test('an added account has Remove, and the press runs the command', async () => {
    const run = renderCard(listed([{ name: 'This computer', who: 'Ada', own: true, signedOut: true }, { name: 'Here', own: false }]))
    await openRow('Here')
    fireEvent.click(screen.getByRole('button', { name: "Remove Here's account" }))
    expect(screen.getAllByText(/its login is deleted from this computer/).length).toBeGreaterThan(0)
    expect(run).not.toHaveBeenCalledWith(['remove', 'claude', 'Here'])
    fireEvent.click(within(screen.getByRole('group', { name: "Remove Here's account" })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(run).toHaveBeenCalledWith(['remove', 'claude', 'Here']))
  })

  test('the question takes the place of the press that asked it, and the keyboard goes to its Cancel; cancelled, back among the row\'s presses', async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true, signedOut: true }, { name: 'Here', own: false }]))
    await openRow('Here')
    const remove = screen.getByRole('button', { name: "Remove Here's account" })
    remove.focus()
    fireEvent.click(remove)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' })))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Remove'))
  })

  test('Sign out of the person\'s own login first says the terminal goes with it, and only the second press runs it', async () => {
    const run = renderCard(listed([{ name: 'This computer', who: 'Ada', own: true, computer: 'Mac' }, { name: 'Spare', own: false }]))
    await openRow('Ada')
    fireEvent.click(screen.getByRole('button', { name: 'Sign out Ada' }))
    const asked = screen.getByRole('group', { name: 'Sign out Ada' })
    expect(screen.getByText('Signs you out of Claude Code on Mac, including in your terminal.')).toBeTruthy()
    expect(run).not.toHaveBeenCalledWith(['sign-out', 'claude'])
    fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('group', { name: 'Sign out Ada' })).toBeNull()
    expect(run).not.toHaveBeenCalledWith(['sign-out', 'claude'])
    fireEvent.click(screen.getByRole('button', { name: 'Sign out Ada' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Sign out Ada' })).getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(run).toHaveBeenCalledWith(['sign-out', 'claude']))
    expect(screen.queryByRole('button', { name: "Remove Ada's account" })).toBeNull()
  })

  test('no reading claims no number; an account no reading has named yet, such as one just added, says it is being read (#2796)', async () => {
    renderCard(listed([{ name: 'Fresh', own: false, added: '2026-12-14T11:00:00.000Z' }, { name: 'Read', own: false }]), { claude: [{ name: 'Fresh', windows: [], unread: true }, { name: 'Read', windows: [] }], codex: [] })
    await screen.findByRole('button', { name: 'Details of Fresh' })
    await waitFor(() => expect(rowOf('Fresh').textContent).toContain('Getting usage…'))
    expect(rowOf('Read').textContent).toContain('Usage not known yet')
    expect(screen.queryByRole('meter')).toBeNull()
  })

  test('a sign-in found under way opens its dialog; Cancel stops it; why one did not go through while nobody watched is said in the card', async () => {
    const calls = renderAdding(() => ({ claude: { adding: { name: 'Dani' } }, codex: {} }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Add a Claude account' })).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(calls.some(call => call.args.join(' ') === 'add-cancel claude')).toBe(true))
    cleanup()
    forgetRemembered()
    localStorage.clear()
    renderAdding(() => ({ claude: { failed: 'Nobody signed in in time.' }, codex: {} }))
    expect((await screen.findByRole('alert')).textContent).toBe('Claude Code: Nobody signed in in time.')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('what adding answers is never kept in the browser: it may hold a page to sign in at', async () => {
    renderAdding(() => ({ claude: { adding: { name: 'Dani', url: 'https://claude.example/secret-sign-in', paste: true } }, codex: {} }))
    await screen.findByRole('link', { name: /Open Claude/ })
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-sign-in')
  })
})

describe('ConnectAgent', () => {
  afterEach(() => {
    cleanup()
    forgetRemembered()
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  /** The dashboard's own read of the person answers `name`. */
  const personIs = (name: string): void => {
    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url.endsWith('/onPerson') ? { ret: { name } } : { error: 'not here' }), { status: url.endsWith('/onPerson') ? 200 : 404 }))
  }

  test("the press is named for its agent and opens the window an account is added in, the person's own name in its field: one press starts the sign-in", async () => {
    personIs('Ada Lovelace')
    const calls: string[][] = []
    const { host } = hostFor(async args => {
      calls.push(args)
      return { ok: true, output: {} }
    })
    const onConnected = vi.fn()
    renderWithHost(<ConnectAgent agent="claude" primary onConnected={onConnected} />, host)
    const press = await screen.findByRole('button', { name: 'Connect Claude Code' })
    expect(press.textContent).toBe('Claude')
    // The person is read before the window opens: the field opens with their name.
    await new Promise(resolve => setTimeout(resolve, 0))
    fireEvent.click(press)
    const dialog = await screen.findByRole('dialog', { name: 'Add a Claude account' })
    expect((within(dialog).getByRole('textbox', { name: 'Whose account' }) as HTMLInputElement).value).toBe('Ada')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in to Claude' }))
    await waitFor(() => expect(calls).toContainEqual(['add', 'claude', 'Ada']))
  })

  test("the card's own window leaves the field empty where an account of the agent already goes by the person's name", async () => {
    personIs('Ada Lovelace')
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }]))
    await new Promise(resolve => setTimeout(resolve, 0))
    const dialog = await add('Claude Code')
    expect((within(dialog).getByRole('textbox', { name: 'Whose account' }) as HTMLInputElement).value).toBe('')
    cleanup()
    const codex = await (async () => {
      renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }]))
      await new Promise(resolve => setTimeout(resolve, 0))
      return add('Codex')
    })()
    expect((within(codex).getByRole('textbox', { name: 'Whose account' }) as HTMLInputElement).value).toBe('Ada')
  })

  test('a sign-in started from the press, beside the card on one page, is followed in its own window: the card opens no second one', async () => {
    let underWay = false
    const { host } = hostFor(async args => {
      if (args[0] === 'list') return { ok: true, output: { claude: [], codex: [] } }
      if (args[0] === 'usage') return { ok: true, output: { claude: [], codex: [] } }
      if (args[0] === 'adding') return { ok: true, output: underWay ? { claude: { adding: { name: 'Ada' } } } : {} }
      if (args[0] === 'add') underWay = true
      return { ok: true, output: {} }
    })
    renderWithHost(
      <>
        <ConnectAgent agent="claude" primary onConnected={() => {}} />
        <AccountsCard />
      </>,
      host,
    )
    await screen.findByRole('region', { name: 'Claude Code' })
    fireEvent.click(screen.getByRole('button', { name: 'Connect Claude Code' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add a Claude account' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Whose account' }), { target: { value: 'Ada' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in to Claude' }))
    await screen.findByText(/sign in to Ada's Claude account/)
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  test('a sign-in found under way opens no window here: the card does, so one sign-in never opens two', async () => {
    const { host } = hostFor(async args => ({ ok: true, output: args[0] === 'adding' ? { codex: { adding: { name: 'Dani' } } } : {} }))
    renderWithHost(<ConnectAgent agent="codex" primary={false} onConnected={() => {}} />, host)
    await screen.findByRole('button', { name: 'Connect Codex' })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('an added account signed out', () => {
  test('its row says so, in gray (#3385), and its Sign in again opens the window named for it, its name in the field: the sign-in is its again', async () => {
    const calls = renderAdding(() => ({ claude: {} }), () => ({ ok: true, output: {} }), { claude: [{ name: 'This computer', who: 'Ada', own: true }, { name: 'Dani', own: false, signedOut: true }], codex: [] })
    const said = await screen.findByText('Signed out')
    expect(said.className).toContain('text-muted-foreground')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Dani again' }))
    const window = await screen.findByRole('dialog', { name: 'Sign in to Dani again' })
    expect((within(window).getByRole('textbox') as HTMLInputElement).value).toBe('Dani')
    expect(calls.some(call => call.args[0] === 'add')).toBe(false)
  })
})

test("the heading's Add is words with no fill, under the pointer and with its menu open: no block over the card", async () => {
  renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }]))
  const press = await screen.findByRole('button', { name: 'Add an account' })
  const classes = press.className.split(' ')
  expect(classes).toContain('data-[popup-open]:bg-transparent')
  expect(classes.some(name => /^(hover|data-\[popup-open\]):bg-(?!transparent)/.test(name))).toBe(false)
})

describe("the Overview's Usage card (#3361)", () => {
  afterEach(() => {
    cleanup()
    forgetRemembered()
    localStorage.clear()
  })

  const DAY = 24 * HOUR
  const week = (name: string, left: number, days: number) => ({ name, windows: [{ window: 'seven_day', percentUsed: 100 - left, resetsAt: Date.now() + days * DAY }] })
  const on = (name: string, plan: string, more: object = {}) => ({ name, own: false, signedInAs: { plan }, ...more })
  const renderUsage = (accounts: Agents, usage: Agents) => {
    const { host } = hostFor(async args => ({ ok: true, output: args[0] === 'usage' ? usage : args[0] === 'list' ? accounts : {} }))
    renderWithHost(<UsageCard />, host)
  }
  /** What the accounts of `Claude`, or `All accounts`, are used for together: "40% left · Slow down a little"; none where the card does not say it. */
  const together = (name: string): string | undefined => {
    const card = screen.queryByRole('meter', { name })?.parentElement
    return card ? `${screen.getByRole('meter', { name }).getAttribute('aria-valuetext')} · ${card.lastElementChild!.textContent}` : undefined
  }
  /** Where its flag stands on its bar, and its needle on its speedometer: up to 40 is green, 60 blue, 80 orange, 100 red. */
  const drawn = (name: string) => {
    const card = screen.getByRole('meter', { name }).parentElement!
    return { flag: card.querySelector('[data-flag]')?.getAttribute('data-flag'), needle: card.querySelector('[data-needle]')?.getAttribute('data-needle') }
  }

  test('all accounts, and each agent over its own, have a bar of what is left, a flag at what would be left on pace, and a speedometer with what to do about it', async () => {
    renderUsage({ claude: [on('Rom', 'Ultra'), on('Dani', 'Max')], codex: [on('Rom C', 'plus'), on('Dani C', 'plus')] }, { claude: [week('Rom', 35, 3.5), week('Dani', 60, 3.5)], codex: [week('Rom C', 90, 2), week('Dani C', 70, 2)] })
    expect(await screen.findByText('Usage')).toBeTruthy()
    await waitFor(() => expect(together('All accounts')).toBe('43% left · Slow down a little'))
    expect(together('Claude')).toBe('40% left · Slow down a little')
    expect(together('Codex')).toBe('80% left · Use more')
    // Half of the week is still to go (#3410). Half too fast, a third of the way from what lasts to "a lot".
    expect(drawn('Claude')).toEqual({ flag: '50', needle: '67' })
    // 2 days of 7 to go.
    expect(drawn('Codex')).toEqual({ flag: '29', needle: '10' })
    // All in one card (#3367), each agent's beside its accounts, whose rows need no mark of the agent.
    const claude = screen.getByRole('region', { name: 'Claude Code' })
    expect(within(claude).getByRole('meter', { name: 'Claude' })).toBeTruthy()
    expect(within(claude).getAllByRole('button', { name: /^Details of/ })).toHaveLength(2)
    expect(rowOf('Rom').querySelector('button svg[viewBox="0 0 24 24"][fill="currentColor"]')).toBeNull()
    expect(new Set(['All accounts', 'Claude', 'Codex'].map(name => screen.getByRole('meter', { name }).closest('.shadow-sm'))).size).toBe(1)
  })

  test('one colour for the bar, the advice and the part of the speedometer its needle is in, the only part not pale (#3385): green for more, blue on pace, orange a little too fast, red a lot (#3378)', async () => {
    for (const [left, color, from, to] of [[80, 'var(--success)', 0, 40], [57, 'var(--success)', 0, 40], [51, 'var(--info-calm)', 40, 60], [45, 'var(--warning)', 60, 80], [30, 'var(--warning)', 60, 80], [10, 'var(--danger)', 80, 100]] as const) {
      renderUsage({ claude: [on('Rom', 'Ultra')], codex: [] }, { claude: [week('Rom', left, 3.5)], codex: [] })
      const card = (await screen.findByRole('meter', { name: 'Claude' })).parentElement!
      expect(card.style.color).toBe(color)
      expect(screen.getByRole('meter', { name: 'Claude' }).querySelector('div')!.style.background).toBe(color)
      expect(Number(drawn('Claude').needle)).toBeGreaterThan(from)
      expect(Number(drawn('Claude').needle)).toBeLessThan(to)
      expect([...card.querySelectorAll('[data-needle] > path')].filter(part => !part.hasAttribute('opacity')).map(part => part.getAttribute('stroke'))).toEqual([color])
      expect(card.querySelector<SVGElement>('[data-flag]')!.style.color).toBe('var(--info-calm)')
      cleanup()
      forgetRemembered()
      localStorage.clear()
    }
  })

  test('accounts of one agent have no line for all of them', async () => {
    renderUsage({ claude: [on('Rom', 'Ultra')], codex: [] }, { claude: [week('Rom', 80, 3.5)], codex: [] })
    await waitFor(() => expect(together('Claude')).toBe('80% left · Use more'))
    expect(together('All accounts')).toBeUndefined()
    expect(together('Codex')).toBeUndefined()
  })

  test('an agent none of whose accounts can be used now has no speed: when the first of them can again is said in its place', async () => {
    const now = Date.now()
    renderUsage({ claude: [on('Rom', 'Ultra', { limitedUntil: now + 3 * HOUR }), on('Dani', 'Ultra')], codex: [on('Rom C', 'pro')] }, { claude: [week('Rom', 40, 2), week('Dani', 0, 4)], codex: [week('Rom C', 51, 3.5)] })
    await waitFor(() => expect(together('Claude')).toBe('20% left · back in 3 h'))
    expect(drawn('Claude').needle).toBeUndefined()
    expect(together('Codex')).toBe('51% left · On pace')
    expect(together('All accounts')).toMatch(/^30% left · (?!back in)/)
  })

  test('with nothing left, its bar is pale red; the bar of an account with nothing left is gray, as the colours are for the accounts together (#3385)', async () => {
    renderUsage({ claude: [on('Rom', 'Ultra'), on('Dani', 'Max')], codex: [] }, { claude: [week('Rom', 0, 3), week('Dani', 0, 4)], codex: [] })
    await waitFor(() => expect(together('Claude')).toBe('0% left · back in 3 days'))
    expect(screen.getByRole('meter', { name: 'Claude' }).style.background).toContain('var(--danger) 20%')
    expect(drawn('Claude')).toEqual({ flag: undefined, needle: undefined })
    expect(rowOf('Rom').querySelector('[data-capacity]')!.className).toContain('bg-foreground/10')
    expect(rowOf('Rom').innerHTML).not.toMatch(/danger|warning/)
  })

  test("an account signed out or refused does not count; with none that counts, its agent's name stands alone", async () => {
    renderUsage({ claude: [on('Rom', 'Ultra', { signedOut: true }), on('Dani', 'Ultra', { limitedUntil: Date.now() + HOUR, refused: 'No plan' })], codex: [] }, { claude: [week('Rom', 40, 2), week('Dani', 50, 4)], codex: [] })
    await screen.findByRole('button', { name: 'Details of Rom' })
    await waitFor(() => expect(document.querySelector('.animate-pulse')).toBeNull())
    expect(within(screen.getByRole('region', { name: 'Claude Code' })).getByText('Claude')).toBeTruthy()
    expect(screen.queryByRole('meter')).toBeNull()
  })

  test('with no account at all, one card asks for the first of each agent', async () => {
    renderUsage({ claude: [], codex: [] }, { claude: [], codex: [] })
    const add = await screen.findByRole('button', { name: 'Add a Claude account' })
    expect(add.closest('ul')!.contains(screen.getByRole('button', { name: 'Add a Codex account' }))).toBe(true)
  })
})
