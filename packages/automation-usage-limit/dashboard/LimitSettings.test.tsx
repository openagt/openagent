import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { ACCOUNTS_SETTINGS, forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { AgentProviderAccount } from '@openagt/sessions/parts'
import { pick } from '../../ui/dashboard/test-controls.js'
import type { Limits, SavedLimits } from '../src/limits.js'

const DAY = 24 * 60 * 60_000
const NOW = new Date(2026, 11, 30, 19, 0).getTime()

let accounts: AgentProviderAccount[] | undefined
vi.mock('@openagt/sessions/parts', async original => ({ ...(await original<object>()), useAgentProviderAccounts: () => accounts && { accounts, now: NOW } }))

const { LimitSettings } = await import('./LimitSettings.js')
const { default: definition } = await import('./index.js')

const Logo = () => null
/** An account `left` percent of its week left, `days` from its reset. */
const account = (list: 'claude' | 'codex', name: string, left?: number, days = 3.5, more: Partial<AgentProviderAccount> = {}): AgentProviderAccount => ({
  id: `${list}:${name}`,
  list,
  name,
  agent: list === 'claude' ? 'Claude' : 'Codex',
  Logo,
  ...(left !== undefined ? { counted: { capacity: 1, percentUsed: 100 - left, lasts: 7 * DAY, resetsAt: NOW + days * DAY } } : {}),
  ...more,
})

const openSettings = vi.fn()

/** Settings › Automation usage limit on a server part that keeps `saved`, and answers each save by `answer` where it is given. */
function show(saved: SavedLimits = {}, answer?: () => ModuleCallResult) {
  let kept = saved
  const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'limits') return { ok: true, output: kept }
    const refused = answer?.()
    if (refused) return refused
    const { scope, limits } = input as { scope: string; limits: Partial<Limits> }
    kept = { ...kept, [scope]: { ...kept[scope], ...limits } }
    return { ok: true, output: null }
  })
  renderWithHost(<LimitSettings />, fakeHost('@openagt/automation-usage-limit', { callComputer, openSettings }))
  return { saves: () => callComputer.mock.calls.filter(([name]) => name === 'saveLimits').map(([, input]) => input) }
}

const group = (name: string) => screen.findByRole('region', { name })
/** A limit's row, by whose it is and which. */
const row = (label: string) => screen.getByRole('group', { name: label })
const box = (label: string) => within(row(label)).getByRole('checkbox', { name: 'Stop at' })
const status = async (name: string) => (await group(name)).querySelector('p')!.textContent

beforeEach(() => {
  // The numbers of the issue's screenshot: Claude hardly used, Codex far too fast.
  accounts = [account('claude', 'Rom', undefined, 0, { out: 'signed out' }), account('claude', 'Suleiman', 100, 6.9), account('codex', 'Rom', 17, 6)]
})

afterEach(() => {
  cleanup()
  forgetRemembered()
  openSettings.mockClear()
})

test('the module adds Settings › Automation usage limit, and nothing else', () => {
  expect(Object.keys(definition.hooks)).toEqual(['ui.view'])
  expect(definition.hooks['ui.view']!.map(view => [view.place, view.id])).toEqual([['settings.section', 'automation-usage-limit']])
})

describe('what stops automations, and where the accounts are now', () => {
  test("each agent provider's two limits are on at first, and the ones on all the accounts together are not", async () => {
    show()
    expect(await status('Claude')).toBe('Automations can use it')
    expect(await status('Codex')).toBe('Automations stopped')
    expect(await status('All accounts together')).toBe('No limit')
    expect(row('Claude: stop at how much left').textContent).toMatch(/20% left.*100% left$/)
    expect(row('Claude: stop at which speed').textContent).toMatch(/Slow down a lot.*Use more$/)
    expect(row('Codex: stop at how much left').textContent).toMatch(/17% leftReached$/)
    expect(row('Codex: stop at which speed').textContent).toMatch(/Slow down a lotReached$/)
    for (const label of ['Claude: stop at how much left', 'Codex: stop at which speed']) expect(box(label)).toHaveProperty('ariaChecked', 'true')
    for (const label of ['All accounts together: stop at how much left', 'All accounts together: stop at which speed']) {
      expect(box(label)).toHaveProperty('ariaChecked', 'false')
      expect(row(label).textContent).not.toMatch(/Reached/)
    }
  })

  test('a limit ticked is saved alone, and what it stops is said at once: one on all the accounts stops every agent provider', async () => {
    const { saves } = show()
    await group('Claude')
    fireEvent.click(box('All accounts together: stop at which speed'))
    expect(await status('All accounts together')).toBe('Automations stopped')
    expect(await status('Claude')).toBe('Automations stopped by the limit on all accounts')
    expect((await within(row('All accounts together: stop at which speed')).findByRole('status')).textContent).toBe('Saved')
    expect(saves()).toEqual([{ scope: 'all', limits: { speed: { on: true, at: 'slow-down-a-lot' } } }])
  })

  test('both unticked, automations can use it, however little is left', async () => {
    const { saves } = show()
    await group('Codex')
    fireEvent.click(box('Codex: stop at how much left'))
    expect(await status('Codex')).toBe('Automations stopped')
    fireEvent.click(box('Codex: stop at which speed'))
    expect(await status('Codex')).toBe('No limit')
    await waitFor(() => expect(saves()).toHaveLength(2))
    expect(await status('Codex')).toBe('No limit')
  })

  test('what a limit stops at is picked beside its checkbox, and only while it is ticked', async () => {
    const { saves } = show({ claude: { speed: { on: false, at: 'slow-down-a-lot' } } })
    await group('Claude')
    expect(within(row('Claude: stop at which speed')).getByRole('combobox')).toHaveProperty('disabled', true)
    await pick(within(row('Claude: stop at how much left')).getByRole('combobox'), '40% left')
    await waitFor(() => expect(saves()).toEqual([{ scope: 'claude', limits: { left: { on: true, at: 40 } } }]))
    expect(row('Claude: stop at how much left').querySelector<HTMLElement>('[data-stop]')?.style.left).toBe('40%')
  })

  test('a save that was refused says why, and the limit is the saved one again', async () => {
    show({}, () => ({ ok: false, error: 'these are no limits on accounts' }))
    await group('Claude')
    fireEvent.click(box('Claude: stop at how much left'))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not save the limit: these are no limits on accounts')
    expect(box('Claude: stop at how much left')).toHaveProperty('ariaChecked', 'true')
  })
})

describe('limits for a single account', () => {
  const single = (agent: string) => within(screen.getByRole('region', { name: agent })).queryByRole('button', { name: 'Limits for a single account' })

  test('are folded away at first, and there only for an agent provider with several accounts', async () => {
    const { saves } = show()
    await group('Claude')
    expect(single('Codex')).toBeNull()
    expect(screen.queryByRole('list', { name: 'Claude accounts' })).toBeNull()
    fireEvent.click(single('Claude')!)
    expect(within(screen.getByRole('list', { name: 'Claude accounts' })).getAllByRole('heading').map(name => name.textContent)).toEqual(['Rom', 'Suleiman'])
    expect(row('Claude, Rom: stop at how much left').textContent).toMatch(/Signed out$/)
    fireEvent.click(box('Claude, Suleiman: stop at how much left'))
    await waitFor(() => expect(saves()).toEqual([{ scope: 'claude:Suleiman', limits: { left: { on: true, at: 20 } } }]))
  })

  test('are in sight where one is on; each account that can be used past its own, automations are stopped', async () => {
    accounts = [account('claude', 'Rom', 30, 1), account('claude', 'Suleiman', 90, 3.5)]
    const left = { on: true, at: 50 } as const
    show({ 'claude:Rom': { left } })
    expect(await status('Claude')).toBe('Automations can use it')
    expect(row('Claude, Rom: stop at how much left').textContent).toMatch(/30% leftReached$/)
    cleanup()
    accounts = [accounts[0]!, { ...accounts[1]!, out: 'limited, resets in 2 h' }]
    show({ 'claude:Rom': { left } })
    expect(await status('Claude')).toBe('Automations stopped')
  })
})

describe('what is not known', () => {
  test('how much is left: an agent provider with a limit on waits for it', async () => {
    accounts = [account('claude', 'Rom')]
    show()
    expect(await status('Claude')).toBe('Usage unknown')
    expect(row('Claude: stop at how much left').textContent).toMatch(/Usage unknown$/)
    // Its only agent provider: all the accounts together are the same ones.
    expect(screen.queryByRole('region', { name: 'All accounts together' })).toBeNull()
  })

  test('no account of an agent provider can be used', async () => {
    accounts = [account('claude', 'Rom', undefined, 0, { out: 'signed out' })]
    show()
    expect(await status('Claude')).toBe('No account can be used now')
  })

  test('the limits: it says they could not be read, and shows none', async () => {
    renderWithHost(<LimitSettings />, fakeHost('@openagt/automation-usage-limit', { callComputer: async () => ({ ok: false, error: 'torn' }) }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not read the limits.')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  test('with no account, it leads to where one is added', async () => {
    accounts = []
    show()
    fireEvent.click(await screen.findByRole('link', { name: 'Add one' }))
    expect(openSettings).toHaveBeenCalledWith(ACCOUNTS_SETTINGS)
  })
})
