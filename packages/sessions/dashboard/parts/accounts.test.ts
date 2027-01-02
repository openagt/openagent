import { beforeEach, expect, test, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'

const answers: Record<string, unknown> = {}
const callComputer = async (name: string): Promise<ModuleCallResult> => ({ ok: true, output: answers[name] })
vi.mock('@openagt/ui/module', async original => ({ ...(await original<object>()), serverPart: () => ({ callComputer }) }))

const { useAgentProviderAccounts } = await import('./accounts.js')

const HOUR = 60 * 60_000
const week = (percentUsed: number) => ({ window: 'seven_day', percentUsed, resetsAt: Date.now() + 72 * HOUR })

beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
})

/** The accounts once read, as a page shows them. */
async function accounts() {
  const { result } = renderHook(() => useAgentProviderAccounts())
  expect(result.current).toBeUndefined()
  await waitFor(() => expect(result.current).toBeDefined())
  return result.current!.accounts.map(({ Logo: _logo, counted, ...account }) => ({ ...account, ...(counted ? { used: counted.percentUsed, capacity: counted.capacity } : {}) }))
}

test("every account the person's sessions may take, a teammate's shared with them too (#2710), with how much of each is left, where that is known now, and why one is out (#3249)", async () => {
  answers['list'] = {
    claude: [
      { name: 'This computer', who: 'Suleiman', own: true, mine: true, of: 'suleimansh', signedInAs: { plan: 'ultra' } },
      { name: 'Work', own: false, added: '2026-12-01T10:00:00Z', mine: true, of: 'suleimansh', limitedUntil: Date.now() + 5 * HOUR, refused: 'This Claude account has no paid plan' },
      { name: 'Full', own: false, mine: true, of: 'suleimansh', limitedUntil: Date.now() + 2 * HOUR },
      { name: 'Rom', own: false, mine: false, of: "@brillout's" },
      { name: 'Old', own: false, mine: true, signedOut: true },
    ],
    // The person's own login where the agent has none: no session takes it.
    codex: [{ name: 'This computer', own: true, signedOut: true }],
    notInstalled: [],
  }
  answers['usage'] = {
    claude: [
      { name: 'This computer', windows: [{ window: 'five_hour', percentUsed: 3 }, week(20)] },
      { name: 'Work', windows: [week(32)] },
      { name: 'Full', windows: [week(100)] },
      { name: 'Rom', windows: [week(90)], at: Date.now() - HOUR },
    ],
    codex: [],
  }
  expect(await accounts()).toEqual([
    { id: 'claude:own', list: 'claude', name: 'Suleiman', agent: 'Claude', used: 20, capacity: 20 },
    { id: 'claude:2026-12-01T10:00:00Z', list: 'claude', name: 'Work', agent: 'Claude', out: 'refused, next try in 5 h' },
    { id: 'claude:Full', list: 'claude', name: 'Full', agent: 'Claude', used: 100, capacity: 1, out: 'limited, resets in 2 h' },
    { id: 'claude:Rom', list: 'claude', name: 'Rom', sharedBy: "@brillout's", agent: 'Claude' },
    { id: 'claude:Old', list: 'claude', name: 'Old', agent: 'Claude', out: 'signed out' },
  ])
})

test('with no account, none', async () => {
  answers['list'] = { claude: [], codex: [], notInstalled: [] }
  answers['usage'] = { claude: [], codex: [] }
  expect(await accounts()).toEqual([])
})
