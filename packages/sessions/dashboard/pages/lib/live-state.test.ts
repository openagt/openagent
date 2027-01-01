import { describe, expect, test } from 'vitest'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { isAgentActive, currentAgentEvents, agentOutcome, cardOutcome, shownStatus } from './live-state.js'
import { pendingChoices } from '../../../src/browser.js'

const choice = (id: string, title: string): SessionEvent => ({
  kind: 'choice',
  id,
  title,
  options: [{ id: 'a', label: 'A' }],
  recommended: 'a',
})
const resolved = (id: string): SessionEvent => ({ kind: 'choice-resolved', id, picked: 'a', by: 'user' })

describe('pendingChoices', () => {
  test('an open choice is pending; a resolved one is not', () => {
    expect(pendingChoices([choice('c1', 'Approve?')]).map(c => c.id)).toEqual(['c1'])
    expect(pendingChoices([choice('c1', 'Approve?'), resolved('c1')])).toEqual([])
  })

  test('tracks several gates at once, in fire order', () => {
    const events = [choice('c1', 'One?'), choice('c2', 'Two?')]
    expect(pendingChoices(events).map(c => c.id)).toEqual(['c1', 'c2'])
  })

  test('strips the kind discriminant from the request', () => {
    const [req] = pendingChoices([choice('c1', 'Approve?')])
    expect(req).not.toHaveProperty('kind')
    expect(req).toMatchObject({ id: 'c1', title: 'Approve?' })
  })

  test('an end event expires every open gate (#1359)', () => {
    // An agent that died mid-gate never wrote choice-resolved; the store's surrogate end is what
    // says the question's audience is gone. Rendering past it left the panel answerable forever.
    const end: SessionEvent = { kind: 'end', ok: false, stopped: true, detail: 'its process died without reporting an end' }
    expect(pendingChoices([choice('c1', 'One?'), choice('c2', 'Two?'), end])).toEqual([])
    // A gate asked after a (continued) session's next leg opens fresh — end only closes what came before.
    expect(pendingChoices([choice('c1', 'One?'), end, choice('c2', 'Two?')]).map(c => c.id)).toEqual(['c2'])
  })

  // A session that asks ENDS on its question (#1774): waiting, its checkout kept for the answer.
  test('a question stays open through an end that says waiting', () => {
    const waiting: SessionEvent = { kind: 'end', ok: false, waiting: true }
    expect(pendingChoices([choice('q', 'Which?'), waiting]).map(c => c.id)).toEqual(['q'])
  })

  test('the agent going on closes the question: the answer, or the person\'s text, began a new turn', () => {
    const waiting: SessionEvent = { kind: 'end', ok: false, waiting: true }
    const next: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'On it.' } }
    expect(pendingChoices([choice('q', 'Which?'), waiting, next])).toEqual([])
    // What is not the agent's own (its cost, a log line) closes nothing.
    expect(pendingChoices([choice('q', 'Which?'), { kind: 'usage', costUsd: 0.1 }, waiting]).map(c => c.id)).toEqual(['q'])
  })

  test('an end that does not say waiting still closes it, also after a waiting one', () => {
    const waiting: SessionEvent = { kind: 'end', ok: false, waiting: true }
    const stopped: SessionEvent = { kind: 'end', ok: false, stopped: true }
    expect(pendingChoices([choice('q', 'Which?'), waiting, stopped])).toEqual([])
  })
})

describe('isAgentActive', () => {
  test('empty is not active; streamed-but-unended is; ended is not', () => {
    expect(isAgentActive([])).toBe(false)
    expect(isAgentActive([{ kind: 'log', message: 'go' }])).toBe(true)
    expect(isAgentActive([{ kind: 'log', message: 'go' }, { kind: 'end', ok: true }])).toBe(false)
  })

  test('a resumed session is active again: the stopped segment\'s end does not count (#762)', () => {
    // A resume appends a second `session` boundary to the SAME journal. "Was there ever an end"
    // read the resumed-live agent as inactive — hiding Stop while the agent worked.
    const resumed = [
      { kind: 'session' },
      { kind: 'end', ok: false, stopped: true },
      { kind: 'session' },
      { kind: 'log', message: 'back at it' },
    ] as SessionEvent[]
    expect(isAgentActive(resumed)).toBe(true)
  })

  test("a line the stopped turn's agent wrote after its end does not take the session up again; the next prompt does", () => {
    const stopped = [
      { kind: 'driver', event: { type: 'start', prompt: 'Run sleep 90 in the background' } },
      { kind: 'driver', event: { type: 'background', tasks: [{ id: 'b1', since: '2026-12-07T01:12:16.576Z', command: 'sleep 90' }] } },
      { kind: 'end', ok: false, stopped: true },
      { kind: 'driver', event: { type: 'background', tasks: [] } },
    ] as SessionEvent[]
    expect([isAgentActive(stopped), agentOutcome(stopped)?.stopped]).toEqual([false, true])
    const resumed = [...stopped, { kind: 'driver', event: { type: 'start', prompt: 'Go on' } }] as SessionEvent[]
    expect([isAgentActive(resumed), agentOutcome(resumed)]).toEqual([true, undefined])
  })
})

describe('currentAgentEvents', () => {
  const session = (workspace: string): SessionEvent => ({ kind: 'session', driver: 'claude', workspace, fake: false })

  test('returns the feed whole when no session has opened yet', () => {
    const events: SessionEvent[] = [{ kind: 'log', message: 'warming up' }]
    expect(currentAgentEvents(events)).toEqual(events)
  })

  test('keeps a single session intact, session-first', () => {
    const events: SessionEvent[] = [session('/repo'), { kind: 'log', message: 'go' }, { kind: 'end', ok: true }]
    expect(currentAgentEvents(events)).toEqual(events)
  })

  test('drops a previous session once a new session opens (the bug)', () => {
    const events: SessionEvent[] = [
      session('/repo'),
      { kind: 'log', message: 'session 1' },
      { kind: 'end', ok: true },
      session('/repo'),
      { kind: 'log', message: 'session 2' },
    ]
    expect(currentAgentEvents(events)).toEqual([session('/repo'), { kind: 'log', message: 'session 2' }])
  })

  test('a just-finished second session keeps its own end, not the first session', () => {
    const events: SessionEvent[] = [
      session('/repo'),
      { kind: 'log', message: 'session 1' },
      { kind: 'end', ok: true },
      session('/repo'),
      { kind: 'log', message: 'session 2' },
      { kind: 'end', ok: false, stopped: true },
    ]
    expect(currentAgentEvents(events)).toEqual([
      session('/repo'),
      { kind: 'log', message: 'session 2' },
      { kind: 'end', ok: false, stopped: true },
    ])
  })
})

// #948: the overview pill must tell a crash, a user stop, and a clean finish apart.
describe('cardOutcome', () => {
  test('a running card says no ending; every other status says how the agent ended', () => {
    expect(cardOutcome('running')).toBeUndefined()
    expect(cardOutcome('done')).toEqual({ ok: true, stopped: false })
    expect(cardOutcome('failed')).toEqual({ ok: false, stopped: false })
    expect(cardOutcome('stopped')).toEqual({ ok: false, stopped: true })
    expect(cardOutcome('waiting')).toEqual({ ok: false, stopped: false, waiting: true })
    expect(cardOutcome('paused')).toEqual({ ok: false, stopped: false, paused: true })
  })
})

describe('agentOutcome', () => {
  test('undefined while the session is still going', () => {
    expect(agentOutcome([{ kind: 'log', message: 'hi' }])).toBeUndefined()
  })

  test('a clean end', () => {
    expect(agentOutcome([{ kind: 'end', ok: true }])).toEqual({ ok: true, stopped: false })
  })

  test('a failure carries its detail', () => {
    expect(agentOutcome([{ kind: 'end', ok: false, detail: 'driver exited 1' }])).toEqual({
      ok: false,
      stopped: false,
      detail: 'driver exited 1',
    })
  })

  test('a user stop is a stop, not a failure', () => {
    expect(agentOutcome([{ kind: 'end', ok: false, stopped: true }])).toEqual({ ok: false, stopped: true })
  })

  test('a pause for an OpenAgent restart is a pause, neither a stop nor a failure (#2452)', () => {
    expect(agentOutcome([{ kind: 'end', ok: false, paused: true }])).toEqual({ ok: false, stopped: false, paused: true })
  })

  test('a resumed session has no outcome until ITS segment ends (#762)', () => {
    // First-end-wins kept a resumed agent "stopped" for ever: while it was live again, and even
    // after it later finished clean. The ending is the current segment's, or nothing yet.
    const stopped = { kind: 'end', ok: false, stopped: true }
    const midResume = [{ kind: 'session' }, stopped, { kind: 'session' }, { kind: 'log', message: 'go' }] as SessionEvent[]
    expect(agentOutcome(midResume)).toBeUndefined()
    const finishedClean = [...midResume, { kind: 'end', ok: true }] as SessionEvent[]
    expect(agentOutcome(finishedClean)).toEqual({ ok: true, stopped: false })
  })
})

describe('shownStatus', () => {
  test('a question that waits on the person comes first, then that it works, then how it ended', () => {
    expect(shownStatus(true, true, undefined)).toBe('waiting')
    expect(shownStatus(false, false, { ok: false, stopped: false, waiting: true })).toBe('waiting')
    expect(shownStatus(true, false, undefined)).toBe('running')
    expect(shownStatus(false, false, { ok: true, stopped: false })).toBe('done')
    expect(shownStatus(false, false, { ok: false, stopped: true })).toBe('stopped')
    expect(shownStatus(false, false, { ok: false, stopped: false, paused: true })).toBe('paused')
    expect(shownStatus(false, false, { ok: false, stopped: false })).toBe('failed')
    expect(shownStatus(null, false, undefined)).toBeUndefined()
  })
})
