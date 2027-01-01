import { describe, expect, test } from 'vitest'
import { restartedPrompt, ROOM_AGAIN_PROMPT, switchedAccountPrompt } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { formatSessionEvent } from '../../../src/in-dashboard/log/event-line.js'
import { formatResetMoment } from '../../../../ui/dashboard/lib/format-date.js'
import { isOpenAgentsPrompt, rowWords } from './row-words.js'

/** What a session paused by an update was told, in the logs of when updates paused them (until #3244). */
const updatedPrompt = (cutOff: string[]): string => restartedPrompt(cutOff).replace('OpenAgent restarted', 'OpenAgent restarted (it was updated)')

// The chat's words for the rows the terminal writes with glyphs. Each is said as a chat says
// things — no ■ ◆ ✗, no indent, no computer's spelling of a time — and anything this does not name
// keeps the terminal's line, so no row can come out empty.
describe('the chat says a row in its own words', () => {
  test('how a session ended: stopped is not a failure, and a failure says what went wrong', () => {
    expect(rowWords({ kind: 'end', ok: false, stopped: true })).toEqual({ said: 'Stopped' })
    // Paused by OpenAgent to start again: no error, the same word as a person's Stop (its line under the rule is `restart-stop.ts`'s).
    expect(rowWords({ kind: 'end', ok: false, paused: true, by: { openagent: 'update' } })).toEqual({ said: 'Stopped' })
    expect(rowWords({ kind: 'end', ok: false, detail: 'exited 1' })).toEqual({ said: 'Failed — exited 1' })
    expect(rowWords({ kind: 'end', ok: false })).toEqual({ said: 'Failed — unknown error' })
    // A clean end and an end waiting on an answer are no rows: the agent's own last word is the end.
    expect(rowWords({ kind: 'end', ok: true })).toBeUndefined()
    expect(rowWords({ kind: 'end', ok: false, waiting: true })).toBeUndefined()
  })

  test('where the work is: the branch, the pull request (which opens), the hand-off', () => {
    expect(rowWords({ kind: 'branch', branch: 'fix-the-thing' })).toEqual({ said: 'Branch', thing: 'fix-the-thing' })
    expect(rowWords({ kind: 'pull-request', number: 2105, url: 'https://github.com/openagt/openagent/pull/2105' })).toEqual({
      said: 'Pull request',
      thing: '#2105',
      href: 'https://github.com/openagt/openagent/pull/2105',
    })
  })

  test('what was said: a log line, a notice and an error keep their own text', () => {
    expect(rowWords({ kind: 'log', message: 'the checkout was reclaimed' })).toEqual({ said: 'the checkout was reclaimed' })
    expect(rowWords({ kind: 'driver', event: { type: 'notice', message: 'resumed from the record' } })).toEqual({ said: 'resumed from the record' })
    // OpenAgent's prompt to a session it restarted is said by its stop's rule (`restart-stop.ts`), no row words; nor the person's own prompt.
    expect(rowWords({ kind: 'driver', event: { type: 'start', prompt: updatedPrompt(['pnpm test']) } })).toBeUndefined()
    expect(rowWords({ kind: 'driver', event: { type: 'start', prompt: 'fix the parser' } })).toBeUndefined()
    // OpenAgent's prompts after a usage limit are its notes too: on another account, and on the same one with room again.
    expect(rowWords({ kind: 'driver', event: { type: 'start', prompt: switchedAccountPrompt('Claude') } })).toEqual({ said: 'A usage limit stopped the agent, so the session continued on another Claude account.' })
    expect(rowWords({ kind: 'driver', event: { type: 'start', prompt: switchedAccountPrompt('Claude', true) } })).toEqual({ said: 'Claude refused the account, so the session continued on another Claude account.' })
    expect(rowWords({ kind: 'driver', event: { type: 'start', prompt: ROOM_AGAIN_PROMPT } })).toEqual({ said: 'The session continued after a usage limit stopped it.' })
    expect([restartedPrompt([]), updatedPrompt([]), switchedAccountPrompt('Codex'), switchedAccountPrompt('Codex', true), ROOM_AGAIN_PROMPT].every(isOpenAgentsPrompt)).toBe(true)
    expect(isOpenAgentsPrompt('A usage limit stopped you. Why?')).toBe(false)
    expect(rowWords({ kind: 'error', headline: 'gh is not signed in', detail: 'run gh auth login' })).toEqual({
      said: 'gh is not signed in',
      detail: 'run gh auth login',
    })
    expect(rowWords({ kind: 'error', headline: 'gh is not signed in' })).toEqual({ said: 'gh is not signed in' })
    expect(rowWords({ kind: 'driver', event: { type: 'error', message: 'rate limited' } })).toEqual({
      said: 'The agent reported an error',
      detail: 'rate limited',
    })
  })

  test("the usage limit reads in words, and comes back on the reader's own clock", () => {
    const at = Date.UTC(2026, 9, 16, 18, 30)
    const usageLimit = (status: string): SessionEvent => ({ kind: 'driver', event: { type: 'rate-limit', limit: { status, window: 'five_hour', resetsAt: at } } }) as SessionEvent
    expect(rowWords(usageLimit('rejected'))).toEqual({ said: 'The five-hour usage limit was reached. It resets', thing: formatResetMoment(at) })
    expect(rowWords(usageLimit('allowed_warning'))?.said).toBe('The five-hour usage limit is almost reached. It resets')
    // A usage limit that is fine is no row, as it is no line in the terminal either.
    expect(rowWords(usageLimit('allowed'))).toBeUndefined()
  })

  test('nothing the chat names keeps a glyph or an indent of the terminal', () => {
    const rows: SessionEvent[] = [
      { kind: 'end', ok: false, stopped: true },
      { kind: 'end', ok: false, detail: 'boom' },
      { kind: 'error', headline: 'no' },
      { kind: 'settled' },
      { kind: 'branch', branch: 'b' },
      { kind: 'pull-request', number: 1, url: 'https://x/1' },
      { kind: 'log', message: 'said' },
      { kind: 'intent', text: 'make it shorter' },
    ]
    for (const e of rows) {
      const words = rowWords(e)
      expect(words, e.kind).toBeTruthy()
      const whole = `${words!.said} ${words!.thing ?? ''}`
      expect(whole, e.kind).not.toMatch(/[◆■✗▶?✓›‹·💭~!]/)
      expect(words!.said.startsWith(' '), e.kind).toBe(false)
      // The terminal still has its own line for every one of them.
      expect(formatSessionEvent(e), e.kind).toBeTruthy()
    }
  })

  test('a kind the chat does not name keeps the terminal line', () => {
    expect(rowWords({ kind: 'session', driver: 'claude-code', workspace: '/repo', fake: false })).toBeUndefined()
    expect(rowWords({ kind: 'usage', costUsd: 0.12 })).toBeUndefined()
    expect(rowWords({ kind: 'driver', event: { type: 'text', text: 'hello' } })).toBeUndefined()
  })
})
