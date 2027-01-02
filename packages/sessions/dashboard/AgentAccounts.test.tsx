import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { standingWords } from './AgentAccounts.js'
import { accountRows, accountUse, firstAccount, sessionAccounts, timeUntil } from './accounts.js'
import { InstallAgent } from '@openagt/sessions/parts'

const HOUR = 60 * 60_000
const NOW = Date.parse('2026-10-22T12:00:00Z')

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

/** A host whose server part answers each read by its name. */
function hostAnswering(answers: Record<string, unknown>) {
  const callComputer = vi.fn(async (name: string, _input: object): Promise<ModuleCallResult> => (name in answers ? { ok: true, output: typeof answers[name] === 'function' ? (answers[name] as () => unknown)() : answers[name] } : { ok: false, error: `no ${name}` }))
  return { host: fakeHost('@openagt/sessions', { callComputer }), callComputer }
}

describe('Agent accounts', () => {
  test('an agent whose program is not here: the press that installs it, with the command it runs, what it says while it does, and why it failed, an address in it a link', async () => {
    const missing = { agent: 'claude-code', label: 'Claude Code', list: 'claude', ready: false, problem: '`claude` not found', fix: { kind: 'install' as const, command: 'curl -fsSL https://claude.ai/install.sh | bash', problem: '`claude` not found' } }
    const { host, callComputer } = hostAnswering({ install: { ok: true } })
    const onChanged = vi.fn()
    const { rerender } = renderWithHost(<InstallAgent state={missing} onChanged={onChanged} host={host} />, host)
    expect(screen.getByText('curl -fsSL https://claude.ai/install.sh | bash')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Install Claude Code' }))
    await waitFor(() => expect(callComputer).toHaveBeenCalledWith('install', { agent: 'claude-code' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    rerender(<InstallAgent state={{ ...missing, fixing: 'install' }} onChanged={onChanged} host={host} />)
    expect(screen.getByRole('status').textContent).toBe('Installing Claude Code…')
    rerender(<InstallAgent state={{ ...missing, failed: 'See https://claude.ai/status\ncurl: (6) Could not resolve host' }} onChanged={onChanged} host={host} />)
    expect(screen.getByRole('link', { name: 'https://claude.ai/status' }).getAttribute('href')).toBe('https://claude.ai/status')
    expect(screen.getByRole('alert').textContent).toBe('See https://claude.ai/status\ncurl: (6) Could not resolve host')
    // An agent that is here, or whose fix is its log-in, has no install press: never a command of the computer's CLI run from the page.
    rerender(<InstallAgent state={{ ...missing, fix: { kind: 'sign-in', command: 'claude auth login', problem: '`claude` is not signed in.' } }} onChanged={onChanged} host={host} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('a limit says when it frees: the one limited is said so, and the first free one is the next session\'s', () => {
    const rows = accountRows(
      [
        { name: 'This computer', who: 'Suleiman', own: true, limitedUntil: NOW + 2 * HOUR },
        { name: 'Dani', own: false, of: 'suleimansh', mine: true },
        { name: 'Old', own: false, of: "@nitedani's", mine: false, limitedUntil: NOW - HOUR },
      ],
      [{ name: 'Dani', windows: [{ window: 'five_hour', percentUsed: 3 }, { window: 'seven_day', percentUsed: 20 }] }],
      NOW,
    )
    // Who shares it: a teammate, never for the caller's own, nor on a computer of one person, where the list says nothing of it.
    expect(rows.map(row => [row.name, row.state, row.limitedUntil, row.sharedBy])).toEqual([
      ['Suleiman', 'limited', NOW + 2 * HOUR, undefined],
      ['Dani', 'next', undefined, undefined],
      ['Old', undefined, undefined, "@nitedani's"],
    ])
    expect(rows[1]!.windows).toEqual([{ window: 'five_hour', label: '5 h', percent: 3 }, { window: 'seven_day', label: 'week', percent: 20 }])
  })

  test('how long until a limit resets, in hours and minutes', () => {
    expect(timeUntil(NOW + 2 * HOUR + 10 * 60_000, NOW)).toBe('2 h 10 min')
    expect(timeUntil(NOW + 3 * HOUR, NOW)).toBe('3 h')
    expect(timeUntil(NOW + 30_000, NOW)).toBe('1 min')
    expect(timeUntil(NOW + 30 * HOUR, NOW)).toBe('1 day')
    expect(timeUntil(NOW + 47 * HOUR + 52 * 60_000, NOW)).toBe('2 days')
    expect(timeUntil(NOW + 20 * 24 * HOUR, NOW)).toBe('20 days')
  })

  test("an account's tooltip says how much of which limit is left and when that resets; of one kept out, until when, the only account too (#3229)", () => {
    const row = (window: string, percentUsed: number, resetsAt?: number, more: object = {}) => accountRows([{ name: 'Rom', own: false, ...more }], [{ name: 'Rom', windows: [{ window: 'five_hour', percentUsed: 3 }, { window, percentUsed, ...(resetsAt !== undefined ? { resetsAt } : {}) }] }], NOW)[0]!
    expect(standingWords(row('seven_day', 6, NOW + 96 * HOUR), NOW)).toBe('94% of its weekly limit left, resets in 4 days')
    expect(standingWords(row('thirty_day', 100), NOW)).toBe('0% of its monthly limit left')
    expect(standingWords(accountRows([{ name: 'Rom', own: false }], [], NOW)[0]!, NOW)).toBeUndefined()
    const limited = row('seven_day', 60, undefined, { limitedUntil: NOW + 2 * HOUR })
    expect(standingWords(limited, NOW)).toBe('Limited: resets in 2 h')
    // Its ring is empty, whatever its week has left: a shorter limit keeps it out.
    expect(accountUse(limited)).toEqual({ left: 'limited', share: 100 })
    expect(standingWords(row('seven_day', 6, undefined, { limitedUntil: NOW + 5 * HOUR, refused: 'Your plan has ended' }), NOW)).toBe('Refused, next try in 5 h: Your plan has ended')
  })

  test('the agent menu offers no login the agent does not have, and names the one runs really take; alone it stays', () => {
    const row = (name: string, own: boolean, more: object = {}) => ({ id: name, name, own, windows: [], ...more })
    const view = { now: 0, accounts: [row('Claude login on VPS', true, { signedOut: true }), row('test', false), row('Suleiman', false)] }
    expect(sessionAccounts(view).map(account => account.name)).toEqual(['test', 'Suleiman'])
    expect(firstAccount(view)?.name).toBe('test')
    const alone = { now: 0, accounts: [row('Claude login on VPS', true, { signedOut: true })] }
    expect(sessionAccounts(alone).map(account => account.name)).toEqual(['Claude login on VPS'])
  })

  test('the account sessions take is the first with room, a limited first one passed over as the rotation does (#2762); the first, said limited, when every one is', () => {
    const listed = (limited: string[]) => accountRows(['Rom', 'Dani', 'Dani_4'].map(name => ({ name, own: false, ...(limited.includes(name) ? { limitedUntil: NOW + HOUR } : {}) })), [{ name: 'Dani_4', windows: [{ window: 'seven_day', percentUsed: 41 }] }], NOW)
    expect(firstAccount({ now: NOW, accounts: listed(['Rom', 'Dani']) })).toEqual({ name: 'Dani_4', left: '59% left', share: 41 })
    expect(firstAccount({ now: NOW, accounts: listed(['Rom', 'Dani', 'Dani_4']) })).toEqual({ name: 'Rom', left: 'limited', share: 100 })
  })
})
