import { beforeEach, expect, test, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'

const answers: Record<string, unknown> = {}
const callComputer = async (name: string): Promise<ModuleCallResult> => ({ ok: true, output: answers[name] })
vi.mock('@openagt/ui/module', async original => ({ ...(await original<object>()), serverPart: () => ({ callComputer }) }))

const { useCodingAgentAccounts } = await import('./accounts.js')

const HOUR = 60 * 60_000
const week = (percentUsed: number) => ({ window: 'seven_day', percentUsed, resetsAt: Date.now() + 72 * HOUR })

beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
})

/** The accounts once read, as a page shows them. */
async function accounts() {
  const { result } = renderHook(() => useCodingAgentAccounts())
  expect(result.current).toBeUndefined()
  await waitFor(() => expect(result.current).toBeDefined())
  return result.current!.accounts.map(({ Logo: _logo, windows, ...account }) => ({ ...account, used: windows.map(window => [window.window, window.percentUsed]) }))
}

test("every account the person's sessions may take, a teammate's shared with them too (#2710), with how full each is and why one is out (#3249)", async () => {
  answers['list'] = {
    claude: [
      { name: 'This computer', who: 'Suleiman', own: true, mine: true, of: 'suleimansh' },
      { name: 'Work', own: false, mine: true, of: 'suleimansh', limitedUntil: Date.now() + 5 * HOUR, refused: 'This Claude account has no paid plan' },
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
      { name: 'Rom', windows: [week(90)], at: Date.now() - HOUR },
    ],
    codex: [],
  }
  expect(await accounts()).toEqual([
    { id: 'claude:This computer', name: 'Suleiman', agent: 'Claude', used: [['five_hour', 3], ['seven_day', 20]] },
    { id: 'claude:Work', name: 'Work', agent: 'Claude', used: [['seven_day', 32]], out: 'refused, tried again in 5 h' },
    { id: 'claude:Rom', name: 'Rom', sharedBy: "@brillout's", agent: 'Claude', used: [['seven_day', 90]], notReadNow: true },
    { id: 'claude:Old', name: 'Old', agent: 'Claude', used: [], out: 'signed out' },
  ])
})

test('with no account, none', async () => {
  answers['list'] = { claude: [], codex: [], notInstalled: [] }
  answers['usage'] = { claude: [], codex: [] }
  expect(await accounts()).toEqual([])
})
