import { describe, expect, test, vi } from 'vitest'
import type { ModuleCallResult, UiOption } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import usageLimit from './index.js'

// The stop line on the usage card (`usage.line`): what the card says of it, and its read and its save.
describe('the stop line on the usage card', () => {
  const line = usageLimit.hooks['ui.option']!.find(option => option.place === 'usage.line')! as Extract<UiOption, { place: 'usage.line' }>
  /** The plugin's server part, answering as `answer` says. */
  const serverOf = (answer: (name: string) => ModuleCallResult) => {
    const callComputer = vi.fn(async (name: string, _input: object) => answer(name))
    return { callComputer, host: fakeHost('@openagt/usage-limit', { callComputer }) }
  }

  test("says where automations stop: this computer's line, read and moved in no project", async () => {
    const { callComputer, host } = serverOf(name => ({ ok: true, output: name === 'line' ? 7 : 12 }))
    expect([line.label, line.reach]).toEqual(['Automations stop at', 50])
    expect(await line.read(host)).toBe(7)
    expect(await line.move(host, 12)).toEqual({ ok: true })
    expect(callComputer.mock.calls).toEqual([['line', {}], ['saveLine', { points: 12 }]])
  })

  test('a save that fails answers why, for the card to say; a line that cannot be read is none', async () => {
    const { host } = serverOf(() => ({ ok: false, error: 'a line is a number of percentage points' }))
    expect(await line.move(host, 12)).toEqual({ ok: false, error: 'a line is a number of percentage points' })
    await expect(line.read(host)).rejects.toThrow('a line is a number of percentage points')
  })
})
