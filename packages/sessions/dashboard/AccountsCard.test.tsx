import { useEffect } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, mountedOf, renderWithHost, type MountedModules } from '@openagt/ui/module/testing'
import { AccountsCard, ConnectAgent, OverviewAccounts } from './AccountsCard.js'
import type { UiAccountConnectProps, UiAccountProps, UiAccountsAddProps } from './parts/places.js'

const HOUR = 3_600_000

type Agents = { claude: unknown[]; codex: unknown[] }

/** The card on a host whose server part answers a read by its name. The calls the card made are kept. */
function hostFor(answer: (args: string[]) => Promise<ModuleCallResult>) {
  // What each agent needs to run here, read by an agent's row with no account: every agent can run, unless the test answers `states` itself.
  const callComputer = vi.fn(async (name: string, _input: object) => (name === 'states' ? answer([name]).then(said => (said.ok && Array.isArray(said.output) ? said : { ok: true as const, output: [] })) : answer([name])))
  return { host: fakeHost('@openagt/sessions', { callComputer }), callComputer }
}

function renderCard(list: (args: string[]) => ModuleCallResult, usage: Agents | Promise<Agents> = { claude: [], codex: [] }, modules?: MountedModules) {
  const { host, callComputer } = hostFor(async args => (args[0] === 'usage' ? { ok: true, output: await usage } : list(args)))
  renderWithHost(<AccountsCard />, host, modules)
  return callComputer
}

/** What a module that adds accounts was drawn with on the card, by its place. */
type Drawn = { add: UiAccountsAddProps[]; connect: UiAccountConnectProps[]; account: (UiAccountProps & { at: string })[] }

/** A module that fills the card's places with stand-ins, which note what they were drawn with; its Add says `say` under the card. */
function addingModule(say?: string): { modules: MountedModules; drawn: Drawn } {
  const drawn: Drawn = { add: [], connect: [], account: [] }
  const of = { package: '@openagt/account-rotation', projects: [], computer: true as const }
  const Add = (props: UiAccountsAddProps) => {
    drawn.add.push(props)
    useEffect(() => props.say(say), []) // eslint-disable-line react-hooks/exhaustive-deps
    return <button type="button">Add</button>
  }
  const Connect = (props: UiAccountConnectProps) => {
    drawn.connect.push(props)
    return <button type="button" data-primary={props.primary === true}>{props.label ?? props.list}</button>
  }
  const part = (at: 'name' | 'press') => (props: UiAccountProps) => {
    drawn.account.push({ ...props, at })
    return at === 'press' ? <button type="button" onClick={() => props.onChanged('It did not go through.')}>{`Press of ${props.account.shown}`}</button> : null
  }
  const modules = mountedOf({
    views: {
      'accounts.add': [{ place: 'accounts.add', id: 'add', View: Add, ...of }],
      'accounts.connect': [{ place: 'accounts.connect', id: 'connect', View: Connect, ...of }],
      'accounts.account': [
        { place: 'accounts.account', id: 'name', at: 'name', View: part('name'), ...of },
        { place: 'accounts.account', id: 'press', at: 'press', View: part('press'), ...of },
      ],
    },
  })
  return { modules, drawn }
}

/** Open an account's row, where what can be done with it is. */
const openRow = async (name: string): Promise<void> => void fireEvent.click(await screen.findByRole('button', { name: `Details of ${name}` }))

const listed = (claude: unknown[], codex: unknown[] = []) => (): ModuleCallResult => ({ ok: true, output: { claude, codex } })

describe('AccountsCard', () => {
  test('with one account an agent, nothing rotates: no word of what happens at a limit', async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }], [{ name: 'This computer', who: 'Ada C', own: true }]))
    await screen.findByRole('button', { name: 'Details of Ada' })
    expect(screen.queryByRole('button', { name: "What happens at an account's limit" })).toBeNull()
  })

  afterEach(() => {
    cleanup()
    forgetRemembered()
    localStorage.clear()
  })

  test('says how full each account is as Settings does, by its longest window, and its place in the order; which one sessions start on is the Default profile\'s to say, not a press here (#3072)', async () => {
    renderCard(listed([{ name: 'Work', own: false, limitedUntil: Date.now() + 3 * HOUR, limitedAt: Date.now() - 2.5 * HOUR }, { name: 'This computer', who: 'Ada', own: true, computer: 'Mac' }, { name: 'Spare', own: false }, { name: 'Old', own: false }], [{ name: 'This computer', who: 'Ada C', own: true }]), {
      claude: [
        { name: 'Work', windows: [{ window: 'five_hour', percentUsed: 100 }] },
        { name: 'This computer', windows: [{ window: 'five_hour', percentUsed: 2 }, { window: 'seven_day', percentUsed: 61 }] },
        { name: 'Spare', windows: [] },
        { name: 'Old', windows: [{ window: 'five_hour', percentUsed: 40 }], at: new Date(2026, 9, 31, 14, 5).getTime() },
      ],
      codex: [{ name: 'This computer', windows: [{ window: 'thirty_day', percentUsed: 10 }] }],
    })
    const ring = (row: string, label: string): string | null | undefined => within(screen.getByRole('button', { name: `Details of ${row}` })).queryByRole('meter', { name: label })?.getAttribute('aria-valuenow')
    // What the card does with the accounts, said by the card itself: behind an ⓘ, as an agent here has more than one.
    expect(await screen.findByText('Coding agent accounts')).toBeTruthy()
    expect(await screen.findByRole('button', { name: "What happens at an account's limit" })).toBeTruthy()
    await screen.findByRole('button', { name: 'Details of Ada' })
    await waitFor(() => expect(ring('Ada', 'week')).toBe('39'))
    expect(ring('Ada', '5 h')).toBe('98')
    expect(screen.getByText('limited, resets in 3 h')).toBeTruthy()
    expect(ring('Old', '5 h')).toBe('60')
    expect(within(screen.getByRole('region', { name: 'Codex' })).getByRole('meter', { name: 'month' }).getAttribute('aria-valuenow')).toBe('90')
    // Work is at its limit, so Ada is the one runs take.
    expect(within(screen.getByRole('region', { name: 'Claude Code' })).getByText('in use').closest('li')!.textContent).toContain('Ada')
    // A row says where it comes from; its presses are behind it.
    expect(screen.getByRole('button', { name: 'Details of Ada' }).textContent).toContain('login on Mac')
    await openRow('Spare')
    // Opened, it says everything known of it: its place in the order among them.
    const facts = (name: string) => Object.fromEntries([...screen.getByRole('button', { name: `Details of ${name}` }).closest('li')!.querySelectorAll('dl > div')].map(fact => [fact.querySelector('dt')!.textContent, fact.querySelector('dd')!.textContent]))
    expect(facts('Spare')).toMatchObject({ Usage: 'Not used yet', Order: '3rd of 4 · next in line' })
    expect(screen.queryByRole('button', { name: /first$/ })).toBeNull()
    await openRow('Old')
    // What its last run saw, said with when.
    expect(facts('Old')).toMatchObject({ Usage: '60% left of 5 hours', Read: expect.stringMatching(/^\d+[smhdwy] ago, by its last run$/) })
    await openRow('Work')
    expect(facts('Work')).toMatchObject({ From: 'Added', Limit: expect.stringMatching(/^Resets .*, hit 2h ago$/), Order: '1st of 4' })
    await openRow('Ada')
    expect(facts('Ada')).toMatchObject({ From: 'Your Claude login on Mac', Order: '2nd of 4 · in use' })
  })

  test("an open row says how the account's week is going, against an even pace, before when it resets; a shorter window has no pace (#3356)", async () => {
    const DAY = 24 * HOUR
    renderCard(listed([{ name: 'Rom', own: false }, { name: 'Dani', own: false }]), {
      claude: [
        // Half its week gone.
        { name: 'Rom', windows: [{ window: 'five_hour', percentUsed: 10, resetsAt: Date.now() + HOUR }, { window: 'seven_day', percentUsed: 52, resetsAt: Date.now() + 3.5 * DAY }] },
        { name: 'Dani', windows: [{ window: 'seven_day', percentUsed: 85, resetsAt: Date.now() + 3.5 * DAY }] },
      ],
      codex: [],
    })
    const usage = async (name: string) => {
      await openRow(name)
      const facts = [...screen.getByRole('button', { name: `Details of ${name}` }).closest('li')!.querySelectorAll('dl > div')]
      return [...facts.find(fact => fact.querySelector('dt')!.textContent === 'Usage')!.querySelectorAll('dd > span')].map(line => line.textContent)
    }
    expect(await usage('Rom')).toEqual([expect.stringMatching(/^90% left of 5 hours, resets /), expect.stringMatching(/^48% left this week, on pace, resets /)])
    expect(await usage('Dani')).toEqual([expect.stringMatching(/^15% left this week, 2d over pace, resets /)])
  })

  test('an account Claude Code refused says so, and why, where a limit would say when it resets', async () => {
    const refused = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due. Renew it at https://claude.ai/settings/billing"
    renderCard(listed([{ name: 'Dani_4', own: false, limitedUntil: Date.now() + 5 * HOUR, refused }, { name: 'Dani', own: false }]), {
      claude: [
        { name: 'Dani_4', windows: [{ window: 'five_hour', percentUsed: 3 }] },
        { name: 'Dani', windows: [{ window: 'five_hour', percentUsed: 20 }] },
      ],
      codex: [],
    })
    expect(await screen.findByText('refused, tried again in 5 h')).toBeTruthy()
    await openRow('Dani_4')
    const fact = [...screen.getByRole('button', { name: 'Details of Dani_4' }).closest('li')!.querySelectorAll('dl > div')].map(one => [one.querySelector('dt')!.textContent, one.querySelector('dd')!.textContent] as const)
    expect(fact.find(([name]) => name === 'Refused')?.[1]?.startsWith(`${refused}Kept out until `)).toBe(true)
    expect(screen.getByRole('link', { name: 'https://claude.ai/settings/billing' }).getAttribute('href')).toBe('https://claude.ai/settings/billing')
    expect(fact.some(([name]) => name === 'Limit')).toBe(false)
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
    expect(screen.queryByText('in use')).toBeNull()
  })

  test('an agent with no account keeps its place on the card: with no module adding accounts, as a row that says the command logging it in, and no "Add" at the title', async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }], [{ name: 'This computer', signedOut: true, own: true }]))
    expect(await screen.findByText('Ada')).toBeTruthy()
    const codex = screen.getByRole('region', { name: 'Codex' })
    expect(codex.textContent).toBe('CodexNo accountIn a terminal: codex login')
    expect(within(codex).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull()
  })

  test("a module that adds accounts draws the press of an agent's empty row, and the card's Add, told each agent, whether it is installed, and the names its accounts go by", async () => {
    const { modules, drawn } = addingModule()
    renderCard(() => ({ ok: true, output: { claude: [{ name: 'This computer', who: 'Ada', own: true }, { name: 'Work', own: false }], codex: [{ name: 'This computer', signedOut: true, own: true }], notInstalled: [] } }), undefined, modules)
    const codex = await screen.findByRole('region', { name: 'Codex' })
    expect(within(codex).getByRole('button', { name: 'Add account' }).dataset['primary']).toBe('false')
    expect(drawn.connect.at(-1)).toMatchObject({ list: 'codex', label: 'Add account' })
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy()
    expect(drawn.add.at(-1)?.lists).toEqual([
      { list: 'claude', installed: true, names: ['Ada', 'Work'] },
      { list: 'codex', installed: true, names: ['This computer'] },
    ])
  })

  test("with no account at all the first agent's press is the page's primary on the Accounts page, and no press is on the Overview, where the page has its own", async () => {
    renderCard(listed([], []), undefined, addingModule().modules)
    const claude = within(await screen.findByRole('region', { name: 'Claude Code' })).getByRole('button')
    expect([claude.dataset['primary'], within(screen.getByRole('region', { name: 'Codex' })).getByRole('button').dataset['primary']]).toEqual(['true', 'false'])
    cleanup()
    forgetRemembered()
    localStorage.clear()
    const { host } = hostFor(async () => ({ ok: true, output: { claude: [], codex: [] } }))
    renderWithHost(<OverviewAccounts />, host, addingModule().modules)
    const quiet = within(await screen.findByRole('region', { name: 'Claude Code' })).getByRole('button')
    expect(quiet.dataset['primary']).toBe('false')
  })

  test('an agent whose program is not installed is offered no account: its row says so, and the Add is told', async () => {
    const { modules, drawn } = addingModule()
    renderCard(() => ({ ok: true, output: { claude: [{ name: 'This computer', who: 'Ada', own: true }], codex: [{ name: 'This computer', signedOut: true, own: true }], notInstalled: ['codex'] } }), undefined, modules)
    const codex = await screen.findByRole('region', { name: 'Codex' })
    expect(codex.textContent).toContain('Not installed')
    expect(within(codex).queryByRole('button', { name: 'Add account' })).toBeNull()
    expect(drawn.add.at(-1)?.lists.map(each => each.installed)).toEqual([true, false])
  })

  test('what the Add says, such as a sign-in nobody watched failing, is said under the card', async () => {
    renderCard(listed([{ name: 'This computer', who: 'Ada', own: true }]), undefined, addingModule('Claude Code: Nobody signed in in time.').modules)
    expect((await screen.findByRole('alert')).textContent).toBe('Claude Code: Nobody signed in in time.')
  })

  test("calls the person's own login who it is, not what the command calls it", async () => {
    renderCard(listed([{ name: 'Work', own: false }, { name: 'This computer', who: 'Ada', own: true }]))
    await openRow('Ada')
    expect(screen.queryByText('This computer')).toBeNull()
  })

  test("says the command's refusal, of the read and of a module's press", async () => {
    renderCard(listed([{ name: 'A', own: true }, { name: 'B', own: false }]), undefined, addingModule().modules)
    await openRow('B')
    fireEvent.click(screen.getByRole('button', { name: 'Press of B' }))
    expect(await screen.findByText('It did not go through.')).toBeTruthy()
    cleanup()
    forgetRemembered()
    localStorage.clear()
    renderCard(() => ({ ok: false, error: 'account-rotation did not answer' }))
    await waitFor(() => expect(screen.getByText('account-rotation did not answer')).toBeTruthy())
  })

  test("an open row says who the login is at the agent's service and its plan, and gives a module's parts the account as the card shows it", async () => {
    const { modules, drawn } = addingModule()
    renderCard(
      listed([
        { name: 'This computer', who: 'Ada', own: true, of: 'ada', mine: true, signedInAs: { name: 'Ada', email: 'ada@example.com', plan: 'Max' } },
        { name: 'Rom', own: false, of: "@rom's", mine: false, shared: true, signedInAs: { email: 'rom@example.com' } },
        { name: 'Dani', own: false, signedOut: true },
      ]),
      undefined,
      modules,
    )
    await openRow('Ada')
    const facts = Object.fromEntries([...screen.getByRole('button', { name: 'Details of Ada' }).closest('li')!.querySelectorAll('dl > div')].map(fact => [fact.querySelector('dt')!.textContent, fact.querySelector('dd')!.textContent]))
    expect(facts).toMatchObject({ 'Signed in as': 'Ada · ada@example.com', Plan: 'Max', Whose: 'Yours · not shared', Usage: 'No reading yet' })
    expect(drawn.account.filter(part => part.account.name === 'This computer').map(part => [part.at, part.list, part.account])).toContainEqual(['name', 'claude', { name: 'This computer', shown: 'Ada', own: true, of: 'ada', mine: true }])
    await openRow('Rom')
    expect(screen.getByRole('button', { name: 'Details of Rom' }).closest('li')!.querySelector('dl')!.textContent).toContain("Signed in asrom@example.comFromAddedWhose@rom's · shared with the team")
    expect(drawn.account.at(-1)?.account).toEqual({ name: 'Rom', shown: 'Rom', own: false, of: "@rom's", mine: false, shared: true })
    // An added account signed out says so, in the warning colour; the module's part is told, for its way back in.
    const said = screen.getByText('signed out: sign in again')
    expect(said.className).toContain('text-warning')
    await openRow('Dani')
    expect(drawn.account.at(-1)?.account).toEqual({ name: 'Dani', shown: 'Dani', own: false, signedOut: true })
  })

  test('a full account says when it resets as a limited one does, though no run hit its limit yet (#2535)', async () => {
    const now = Date.now()
    renderCard(listed([{ name: 'Rom', own: false, limitedUntil: now + 2 * 24 * HOUR + 60_000 }, { name: 'Dani_4', own: false }, { name: 'Dani', own: false }]), {
      claude: [
        { name: 'Rom', windows: [{ window: 'seven_day', percentUsed: 100, resetsAt: now + 2 * 24 * HOUR + 60_000 }] },
        { name: 'Dani_4', windows: [{ window: 'seven_day', percentUsed: 100, resetsAt: now + 54 * HOUR }] },
        { name: 'Dani', windows: [{ window: 'five_hour', percentUsed: 100, resetsAt: now + 3 * HOUR }, { window: 'seven_day', percentUsed: 30, resetsAt: now + 5 * 24 * HOUR }] },
      ],
      codex: [],
    })
    const said = (name: string) => screen.getByRole('button', { name: `Details of ${name}` }).querySelector('.mt-1')
    await waitFor(() => expect(said('Dani_4')?.textContent).toBe('used up, resets in 2 days'))
    expect(said('Dani_4')?.className).toContain('text-warning')
    expect(said('Rom')?.textContent).toBe('limited, resets in 2 days')
    expect(said('Dani')?.textContent).toBe('5 h used up, resets in 3 h')
  })

  test('Log out of the person\'s own login first says the terminal goes with it, and only the second press runs it', async () => {
    const calls = renderCard(listed([{ name: 'This computer', who: 'Ada', own: true, computer: 'Mac' }, { name: 'Spare', own: false }]))
    const loggedOut = () => calls.mock.calls.filter(([name]) => name === 'logOutOwn')
    await openRow('Ada')
    fireEvent.click(screen.getByRole('button', { name: 'Log out Ada' }))
    const asked = screen.getByRole('group', { name: 'Log out Ada' })
    expect(screen.getByText('Logs Claude Code out on Mac, your terminal too.')).toBeTruthy()
    expect(loggedOut()).toEqual([])
    fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('group', { name: 'Log out Ada' })).toBeNull()
    expect(loggedOut()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Log out Ada' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Log out Ada' })).getByRole('button', { name: 'Log out' }))
    await waitFor(() => expect(loggedOut()).toEqual([['logOutOwn', { list: 'claude' }]]))
    // An added account has no Log out: taking it off is the module's that added it.
    await openRow('Spare')
    expect(screen.queryByRole('button', { name: 'Log out Spare' })).toBeNull()
  })

  test('no reading has an empty ring with a dash: a row lines up, and claims no number', async () => {
    renderCard(listed([{ name: 'Fresh', own: false }, { name: 'Other', own: false }]))
    await screen.findByRole('button', { name: 'Details of Fresh' })
    await waitFor(() => expect(document.querySelector('.animate-pulse')).toBeNull())
    expect(screen.queryByRole('meter')).toBeNull()
    expect(screen.getByRole('button', { name: 'Details of Fresh' }).textContent).toContain('–')
    expect(screen.getByRole('button', { name: 'Details of Fresh' }).querySelector('[title="Not used yet"]')).toBeTruthy()
  })

  test('an account no reading has named yet, such as one just added, turns its ring in its usual place, "Getting usage…" its tooltip, not a dash (#2796)', async () => {
    renderCard(listed([{ name: 'Fresh', own: false, added: '2026-12-14T11:00:00.000Z' }, { name: 'Read', own: false }]), { claude: [{ name: 'Fresh', windows: [], unread: true }, { name: 'Read', windows: [] }], codex: [] })
    const row = (name: string) => screen.getByRole('button', { name: `Details of ${name}` })
    await waitFor(() => expect(row('Fresh').querySelector('[title="Getting usage…"]')).toBeTruthy())
    const ring = row('Fresh').querySelector('[title="Getting usage…"]')!
    expect(ring.querySelector('svg.animate-spin')).toBeTruthy()
    // In the ring's own column, under the name it goes by while nothing is read: the reading takes its place without a move.
    expect(ring.className).toContain('w-8')
    expect(ring.textContent).toBe('usage')
    expect(row('Fresh').textContent).not.toContain('–')
    // Where it comes from stays on its line.
    expect(row('Fresh').textContent).toMatch(/added \d+[smhdwy] ago/)
    // Read with nothing to say: the dash, as before.
    expect(row('Read').querySelector('svg.animate-spin')).toBeNull()
    expect(row('Read').textContent).toContain('–')
    await openRow('Fresh')
    const facts = Object.fromEntries([...row('Fresh').closest('li')!.querySelectorAll('dl > div')].map(fact => [fact.querySelector('dt')!.textContent, fact.querySelector('dd')!.textContent]))
    expect(facts).toMatchObject({ Usage: 'Reading…' })
  })
})

describe('ConnectAgent', () => {
  afterEach(() => {
    cleanup()
    forgetRemembered()
    localStorage.clear()
  })

  test('with no module adding accounts, the command logging the agent in, named for it where the place does not say it', async () => {
    const { host } = hostFor(async () => ({ ok: true, output: {} }))
    renderWithHost(<ConnectAgent list="claude" onEnded={() => {}} />, host)
    expect(document.body.textContent).toBe('Claude Code, in a terminal: claude auth login')
  })

  test("a module's press, given what the place asks", async () => {
    const { modules, drawn } = addingModule()
    const { host } = hostFor(async () => ({ ok: true, output: {} }))
    const onEnded = vi.fn()
    renderWithHost(<ConnectAgent list="codex" primary onEnded={onEnded} />, host, modules)
    expect(await screen.findByRole('button', { name: 'codex' })).toBeTruthy()
    expect(drawn.connect.at(-1)).toMatchObject({ list: 'codex', primary: true, onEnded })
  })
})
