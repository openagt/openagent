import type { SessionEvent } from '../../../src/log/session-event.js'
import { type GivenItem, answersPrompt, continuationPrompt, joinParts } from '@openagt/agent-driver/browser'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render as rendered, screen, waitFor, within } from '@testing-library/react'
import { updatePreferences } from '../../../../ui/dashboard/lib/preferences.js'
import { restartedPrompt, ROOM_AGAIN_PROMPT, switchedAccountPrompt, switchedNotice, windowOf } from '../../../src/browser.js'
import { formatClock, formatResetMoment } from '../../../../ui/dashboard/lib/format-date.js'
import { ModulesContext, mountedOf } from '@openagt/ui/module/testing'
import { MARKDOWN_RENDER } from '../../../../ui/dashboard/test-utils.js'
import { SAMPLE_CALLS, questionCard } from '../../test-utils.js'
import { CallSession, CopyPath, OpenFile, SessionCalls } from './ToolCalls.js'
import type { UiCallProps } from '@openagt/sessions/parts'

/** What a session paused by an update was told, in the logs of when updates paused them (until #3244). */
const updatedPrompt = (cutOff: string[]): string => restartedPrompt(cutOff).replace('OpenAgent restarted', 'OpenAgent restarted (it was updated)')

/** What a reader gets of the chat's moving row: its words less their copy the band of light shows. */
const shownText = (el: Element): string | null => {
  const copy = el.cloneNode(true) as Element
  copy.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove())
  return copy.textContent
}
const live = (): string | null => shownText(screen.getByRole('status'))

// The session line names the model as OpenAgent lists it; no OpenAgent here, so the list never answers.
const kept = vi.hoisted(() => vi.fn())
vi.mock('../../parts/server.js', () => ({ projectSessions: { kept }, sessionsServer: { agents: async () => [{ id: 'claude-code', label: 'Claude Code', models: { models: [] } }, { id: 'codex', label: 'Codex', models: { models: [] } }], naming: async () => true } }))

const { EventList } = await import('./EventList.js')
const { askedReplies, backgroundFinished, backgroundSince, backgroundWait, quietEnds, usageLimitChanges, usageLimitNow, replyBeforeEnd } = await import('../lib/session-log.js')

// Every list here is in a page where ask is on, as the distribution starts it: its card asks a
// question (a stand-in, which keeps what it was given), and the chat leaves its block out of the
// message whose question the card asks. Its session is on an agent provider that words its calls.
let card = questionCard()
const render = (ui: ReactElement) => {
  const { modules } = card
  return rendered(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ModulesContext.Provider value={modules}>
        <SessionCalls.Provider value={SAMPLE_CALLS}>{children}</SessionCalls.Provider>
      </ModulesContext.Provider>
    ),
  })
}

afterEach(() => {
  cleanup()
  card = questionCard()
})

// The conversation view: the user's prompt is a grey box on the right, the agent's reply renders
// as Markdown, no row wears a label saying its kind, and a long prompt is cut short behind "Show more".
describe('EventList conversation rows', () => {
  test('a usage reading is a row only when the usage limit is almost reached or reached', () => {
    const usageLimit = (status: string): SessionEvent => ({ kind: 'driver', event: { type: 'rate-limit', limit: { status, window: 'five_hour', resetsAt: Date.UTC(2026, 8, 30, 11, 30) } } })
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: 'hello' } }, usageLimit('allowed'), usageLimit('allowed_warning'), usageLimit('rejected')]} stick={false} />)
    // Two rows, not three: a usage limit that is fine is no row at all.
    expect(screen.queryAllByText(/usage limit/)).toHaveLength(2)
    expect(screen.getByText(/five-hour usage limit is almost reached/)).toBeTruthy()
    expect(screen.getByText(/five-hour usage limit was reached/)).toBeTruthy()
    // When it comes back is said on the reader's own clock, not in the computer's spelling.
    expect(screen.getAllByText(formatResetMoment(Date.UTC(2026, 8, 30, 11, 30)))).toHaveLength(2)
    expect(screen.queryByText(/2026-09-30T11:30/)).toBeNull()
  })

  test('the name the session was given is no row: it is the name, not a step the agent took', () => {
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'make readme.md shorter' } },
      { kind: 'title', text: 'README.md condensing' },
      { kind: 'driver', event: { type: 'text', text: 'done' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(screen.queryByText(/Named the session/)).toBeNull()
    expect(screen.queryByText('README.md condensing')).toBeNull()
    expect(screen.getByText('done')).toBeTruthy()
  })

  test("the agent's session id is not a row: it is plumbing, read by the session's menu", () => {
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'hello' } },
      { kind: 'agent-provider-session', agentProviderSessionId: '88cd200f-6f76-4e3e-b694-b161ea9b5e3e' },
      { kind: 'driver', event: { type: 'text', text: 'hi' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(screen.queryByText(/88cd200f/)).toBeNull()
    expect(screen.queryByText('resume')).toBeNull()
  })

  test('a message just sent shows at once as the last prompt, a box of its own', () => {
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'first' } },
      { kind: 'driver', event: { type: 'text', text: 'done' } },
    ]
    render(<EventList events={events} sending="second" stick={false} />)
    const boxes = screen.getAllByLabelText('Your message')
    expect(boxes).toHaveLength(2)
    expect(boxes[1]!.textContent).toBe('second')
  })

  test("a message a module sent for the person is drawn by the module in the chat (`chat.message`), the others as ever", () => {
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'make the cart page' } },
      { kind: 'driver', event: { type: 'text', text: 'done' } },
      { kind: 'driver', event: { type: 'steered', text: 'Ana commented on the design "Cart" (2026-12-11_cart):\n\n> Bolder' } },
    ]
    const Row = ({ text }: { text: string }) => <p>Asked in a design: {text.split('\n')[2]}</p>
    const modules = mountedOf({ views: { 'chat.message': [{ place: 'chat.message', id: 'designs', sent: text => text.startsWith('Ana commented on the design'), View: Row, package: '@openagt/designs', projects: ['p1'] }] } })
    rendered(
      <ModulesContext.Provider value={modules}>
        <CallSession.Provider value={{ projectId: 'p1', sessionId: 'session-1', working: false }}>
          <EventList events={events} stick={false} />
        </CallSession.Provider>
      </ModulesContext.Provider>,
    )
    expect(screen.getByText('Asked in a design: > Bolder')).toBeTruthy()
    expect(screen.getAllByLabelText('Your message').map(box => box.textContent)).toEqual(['make the cart page'])
  })

  test('a prompt is a grey box on the right, and neither it nor the reply wears a label', () => {
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'what is your name?' } },
      { kind: 'driver', event: { type: 'text', text: 'I am **Claude**.' } },
    ]
    render(<EventList events={events} stick={false} />)
    const box = screen.getByLabelText('Your message')
    expect(box.textContent).toBe('what is your name?')
    // A grey fill with no edge and no shadow (his pick, as Claude Code on the web's).
    expect(box.className.split(' ')).toEqual(expect.arrayContaining(['bg-(--sent)', 'rounded-lg']))
    expect(box.className).not.toMatch(/border|ring|shadow/)
    expect(box.parentElement!.className).toContain('items-end')
    expect(box.closest('.font-sans')).toBeTruthy()
    expect(screen.queryByText('you')).toBeNull()
    expect(screen.queryByText('agent')).toBeNull()
  })

  test("a message sent after an answer stands 18 under it: the rows' 12 apart and 6 of its own", () => {
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'first' } },
      { kind: 'driver', event: { type: 'text', text: 'Answered.' } },
      { kind: 'driver', event: { type: 'result', text: 'Answered.' } },
      { kind: 'driver', event: { type: 'start', prompt: 'second' } },
    ]
    render(<EventList events={events} stick={false} />)
    const rows = screen.getAllByLabelText('Your message').map(box => box.closest('[data-message-id]')!)
    expect(rows[0]!.closest('[data-slot="message-scroller-content"]')!.className.split(' ')).toContain('gap-3')
    expect(rows[1]!.className.split(' ')).toContain('mt-1.5')
    expect(rows[1]!.className).not.toMatch(/(^| )mt-3( |$)/)
  })

  test('no row wears a label saying its kind, and the rows sit in one centered column', () => {
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'go' } },
      { kind: 'driver', event: { type: 'text', text: 'On it.' } },
      { kind: 'log', message: 'A note.' },
      { kind: 'choice', id: 'g1', title: 'Proceed?', options: [{ id: 'a', label: 'Yes' }] },
      { kind: 'end', ok: true },
    ]
    render(<EventList events={events} stick={false} />)
    for (const label of ['agent', 'log', 'choice', 'end']) expect(screen.queryByText(label)).toBeNull()
    const column = screen.getByText('On it.').closest('[data-slot="message-scroller-content"]')!
    expect(column.className).toContain('mx-auto')
    expect(column.className).toContain('max-w-3xl')
  })

  test("a prompt's time and a copy of it sit under its box, shown while the pointer is on the message, and are no column beside it", () => {
    const at = '2026-09-25T10:04:05.000Z'
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: 'hello' }, at }]} stick={false} />)
    // How long ago, as under the agent's messages; the date and time whole on a hover.
    const time = screen.getByLabelText('Your message').parentElement!.querySelector('time')!
    expect(time.getAttribute('datetime')).toBe(at)
    expect(time.textContent).toBe(formatClock(at))
    expect(time.getAttribute('title')).toBe(new Date(at).toLocaleString())
    const footer = time.parentElement!
    expect(footer.className).toContain('opacity-0')
    expect(footer.className).toContain('group-hover/prompt:opacity-100')
    expect(within(footer).getByRole('button', { name: 'Copy this message' })).toBeTruthy()
    expect(screen.getByLabelText('Your message').parentElement!.contains(time)).toBe(true)
  })

  test('a message with no time keeps the line under its box, so nothing moves when its time comes', () => {
    render(<EventList events={[]} sending="hello" stick={false} />)
    const copy = within(screen.getByLabelText('Your message').parentElement!).getByRole('button', { name: 'Copy this message' })
    expect(copy.closest('.h-6')).toBeTruthy()
    expect(copy.closest('.h-6')!.querySelector('time')).toBeNull()
  })

  test('the first of a run of rows holds the time its line was written, shown while the pointer is on the row; a line with no time holds none', () => {
    const at = '2026-09-25T10:04:05.000Z'
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'hello' }, at },
      { kind: 'driver', event: { type: 'text', text: 'hi' } },
    ]
    render(<EventList events={events} stick={false} />)
    // My message says how long ago under its box; the reply, with no time of its own, holds none.
    expect(screen.queryAllByText(/ago$/, { selector: 'span' })).toHaveLength(0)
    cleanup()
    // A message holds none either: the column would narrow it as it lands. Other rows do, as an age, as under a message.
    render(<EventList events={[{ kind: 'driver', event: { type: 'text', text: 'hi' }, at }]} stick={false} />)
    expect(screen.queryAllByText(/ago$/, { selector: 'span' })).toHaveLength(0)
    cleanup()
    render(<EventList events={[{ kind: 'log', message: 'hi', at }, { kind: 'log', message: 'there', at }]} stick={false} />)
    expect(screen.queryAllByText(new Date(at).toLocaleTimeString())).toHaveLength(0)
    const times = screen.getAllByText(/ago$/, { selector: 'span' })
    expect(times).toHaveLength(1)
    expect(times[0]!.className).toContain('opacity-0')
    expect(times[0]!.className).toContain('group-hover/row:opacity-100')
    expect(times[0]!.closest('[data-message-id]')!.className).toContain('group/row')
  })

  test('a prompt renders its text inline', () => {
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: 'what is your name?' } }]} stick={false} />)
    expect(screen.getByText('what is your name?')).toBeTruthy()
  })

  test('a reply is markdown, drawn by the module that draws it in the chat\'s look', () => {
    rendered(
      <ModulesContext.Provider value={mountedOf({ renders: [MARKDOWN_RENDER] })}>
        <EventList events={[{ kind: 'driver', event: { type: 'text', text: 'I am **Claude**.' } }]} stick={false} />
      </ModulesContext.Provider>,
    )
    expect(document.querySelector('[data-markdown-look="chat"]')?.textContent).toBe('I am **Claude**.')
  })

  test('a long prompt is cut short and offers "Show more", which opens it and turns to "Show less"', () => {
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: 'word '.repeat(150) + 'end' } }]} stick={false} />)
    const cut = () => screen.getByText(/end$/).closest('[class*="line-clamp"]')
    expect(cut()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(cut()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
    expect(cut()).toBeTruthy()
  })

  test('a long prompt is cut at a whole line, never at a height, and its last line fades out', () => {
    // A height cut wherever the lines and the room between paragraphs fell: through a line, the
    // top of its letters showing over "Show more". The cut is a count of lines, the last one faded.
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: Array.from({ length: 12 }, (_, n) => `paragraph ${n}`).join('\n\n') } }]} stick={false} />)
    const cut = screen.getByText(/paragraph 11$/).closest('[class*="line-clamp"]')!
    expect(cut.className).toMatch(/\bline-clamp-\d+\b/)
    expect(cut.className).not.toMatch(/max-h/)
    expect(cut.className).toMatch(/mask-image:linear-gradient\(to_bottom,#000_calc\(100%-1lh\),transparent\)/)
  })

  test('a prompt of many short lines is cut short too', () => {
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: Array.from({ length: 9 }, (_, n) => `line ${n}`).join('\n') } }]} stick={false} />)
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy()
  })

  test('a prompt of a few lines renders whole, with no "Show more"', () => {
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: 'word '.repeat(40) + 'do it' } }]} stick={false} />)
    expect(screen.queryByRole('button', { name: /Show more|Show less/ })).toBeNull()
    expect(screen.getByText(/do it$/).closest('[class*="line-clamp"]')).toBeNull()
  })

  test('a reply is shown whole however long, with no collapse control, in the page\'s font', () => {
    render(<EventList events={[{ kind: 'driver', event: { type: 'text', text: 'word '.repeat(40) + 'end' } }]} stick={false} />)
    expect(screen.queryByLabelText(/Expand message|Collapse message/)).toBeNull()
    const reply = screen.getByText(/end$/)
    expect(reply.closest('.font-sans')).toBeTruthy()
    expect(reply.closest('[class*="max-h"]')).toBeNull()
  })

  test('the message being written and the finished message are drawn the same, so one takes the other\'s place without a jump', () => {
    const text = 'word '.repeat(40) + 'end'
    const prompt: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
    // Its words come in one by one while it is written: the same words, in the same box.
    const shape = () => {
      const box = screen.getByText(/end$/).closest('.font-sans')!
      return `${box.className}|${box.textContent}|${box.querySelectorAll('p').length}`
    }
    const { rerender } = render(<EventList events={[prompt]} writing={text} working stick={false} />)
    const written = shape()
    rerender(<EventList events={[prompt, { kind: 'driver', event: { type: 'text', text } }]} working stick={false} />)
    expect(shape()).toBe(written)
  })

  test('the tail renders inside the scroller, after the last row (#1265)', () => {
    render(
      <EventList
        events={[{ kind: 'driver', event: { type: 'text', text: 'all done' } }]}
        stick={false}
        tail={<div data-testid="tail-box">and then…</div>}
      />,
    )
    const tail = screen.getByTestId('tail-box')
    const viewport = screen.getByLabelText('Agent output')
    expect(viewport.contains(tail)).toBe(true)
    const row = screen.getByText('all done')
    // The tail follows the log rather than floating over it: document order puts it after the rows.
    expect(row.compareDocumentPosition(tail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

// The agent's steps between two messages (tool calls, thoughts) are one folded line, as Claude Code
// on the web draws them, and the chat has no thinking row.
describe('EventList tool calls', () => {
  const prompt: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
  const call = (label: string, detail: string): SessionEvent => ({ kind: 'driver', event: { type: 'action', label, detail } })
  const thought = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'thought', text } })
  const said = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const ids = () => Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.getAttribute('data-message-id'))

  test('calls in a row are one line, and a message between two runs makes two lines', () => {
    render(<EventList events={[prompt, call('Bash', 'ls'), call('Bash', 'pwd'), said('Now the file.'), call('Read', '/repo/AGENTS.md')]} stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran 2 commands' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Read AGENTS.md' })).toBeTruthy()
    expect(screen.queryByText(/· Bash/)).toBeNull()
  })

  test('the line is known by its first call, so it stays the same row while calls are added', () => {
    const { rerender } = render(<EventList events={[prompt, call('Bash', 'ls')]} stick={false} />)
    expect(ids()).toEqual(['turn:1', '1'])
    rerender(<EventList events={[prompt, call('Bash', 'ls'), thought('next'), call('Bash', 'pwd')]} stick={false} />)
    expect(ids()).toEqual(['turn:1', '1'])
    expect(screen.getByRole('button', { name: 'Ran 2 commands' })).toBeTruthy()
  })

  test('for a person who turned the thinking off in Settings, a thought is no row and shows nowhere', () => {
    act(() => void updatePreferences({ showThinking: false }))
    render(<EventList events={[prompt, thought('plan it'), call('Bash', 'ls'), said('Done.'), thought('all good'), said('Bye.')]} stick={false} />)
    expect(screen.queryByText(/Thinking|Thought|plan it|all good/)).toBeNull()
    expect(ids()).toEqual(['turn:1', '1', '3', '5'])
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    expect(screen.queryByText('plan it')).toBeNull()
    act(() => void updatePreferences({ showThinking: true }))
  })

  test('the turn that ended closes with a footer: the reply copied, and when it was said', async () => {
    const at = new Date(Date.now() - 5000).toISOString()
    const { rerender } = render(<EventList events={[prompt, { ...said('All done.'), at }]} stick={false} />)
    // The reply's own, not the one under my message.
    const copy = screen.getAllByRole('button', { name: 'Copy this message' }).at(-1)!
    expect(screen.getByText(formatClock(at))).toBeTruthy()
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    fireEvent.click(copy)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy())
    expect(writeText).toHaveBeenCalledWith('All done.')
    // The check is there for a beat, then the copy icon again.
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Copy this message' })).toHaveLength(2), { timeout: 2500 })
    // While the agent works there is no footer: it has not finished saying it.
    rerender(<EventList events={[prompt, { ...said('All done.'), at }]} working stick={false} />)
    expect(screen.getAllByRole('button', { name: /Copy this message|Copied/ })).toHaveLength(1)
  })

  test('every turn the agent finished has the footer under its last message, and only there', () => {
    render(<EventList events={[prompt, said('Looking.'), call('Bash', 'ls'), said('First done.'), { kind: 'driver', event: { type: 'start', prompt: 'again' } }, said('Second done.')]} stick={false} />)
    const footers = screen.getAllByRole('button', { name: 'Copy this message' }).map(button => button.closest('[data-message-id]')?.textContent ?? '')
    // My two messages' own, then the end of each of the agent's turns.
    expect(footers.filter(text => /done\./.test(text))).toEqual([expect.stringContaining('First done.'), expect.stringContaining('Second done.')])
    expect(footers.some(text => text.includes('Looking.'))).toBe(false)
  })

  test('what a call printed is no row: it is inside its call, by the call\'s id, also across a message', () => {
    const run = (id: string, detail: string): SessionEvent => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail, id } })
    const printed = (id: string, text: string): SessionEvent => ({ kind: 'driver', event: { type: 'output', id, text } })
    // Two calls at once: their outputs come after both, the second one first, one after a message.
    render(<EventList events={[prompt, run('t1', 'ls'), run('t2', 'pwd'), printed('t2', '/repo'), said('Looking.'), printed('t1', 'a.ts'), printed('gone', 'lost')]} stick={false} />)
    expect(ids()).toEqual(['turn:1', '1', '4'])
    expect(screen.queryByText(/a\.ts|\/repo|lost/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ran 2 commands' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ran ls' }))
    expect(screen.getByLabelText('Output').textContent).toBe('a.ts')
    fireEvent.click(screen.getByRole('button', { name: 'Ran ls' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ran pwd' }))
    expect(screen.getByLabelText('Output').textContent).toBe('/repo')
  })

  test('once a call has printed, it is over: it joins its run, and the last row says nothing until the next step', () => {
    const run: SessionEvent = { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls', id: 't1' } }
    const { rerender } = render(<EventList events={[prompt, run]} working stick={false} />)
    // The command itself, as its row says it once it ran.
    expect(live()).toBe('ls')
    rerender(<EventList events={[prompt, run, { kind: 'driver', event: { type: 'output', id: 't1', text: 'a.ts' } }]} working stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    // Between two steps there is no step to name, and no bare "Thinking": the line above says the step just over.
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeNull()
    // A thinking that has no words yet is no step either.
    rerender(<EventList events={[prompt, run, { kind: 'driver', event: { type: 'output', id: 't1', text: 'a.ts' } }, { kind: 'driver', event: { type: 'thinking' } }]} working stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeNull()
    // Its words, when they come, are the last row.
    rerender(<EventList events={[prompt, run, { kind: 'driver', event: { type: 'output', id: 't1', text: 'a.ts' } }, thought('Now the docs. Then the code.')]} working stick={false} />)
    expect(live()).toBe('Now the docs.')
  })

  test('what the agent is thinking, as far as it has got, is the last row while it thinks, after a call as well', () => {
    const run: SessionEvent = { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls', id: 't1' } }
    const printed: SessionEvent = { kind: 'driver', event: { type: 'output', id: 't1', text: 'a.ts' } }
    const thinking: SessionEvent = { kind: 'driver', event: { type: 'thinking' } }
    const { rerender } = render(<EventList events={[prompt, thinking]} thinking={'**Checking the tools**\n\nI am looking at what the repo has.'} working stick={false} />)
    expect(live()).toBe('Checking the tools')
    rerender(<EventList events={[prompt, run, printed, thinking]} thinking="Now the docs. Then the code." working stick={false} />)
    expect(live()).toBe('Now the docs.')
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    // For a person who turned the thinking off, it is the plain "Thinking" it was.
    act(() => void updatePreferences({ showThinking: false }))
    rerender(<EventList events={[prompt, thinking]} thinking="Now the docs." working stick={false} />)
    expect(live()).toBe('Thinking')
    act(() => void updatePreferences({ showThinking: true }))
  })

  test('the tokens a turn wrote are no row and no words of the last row', () => {
    const tokens = (n: number): SessionEvent => ({ kind: 'driver', event: { type: 'tokens', tokens: n } })
    const { container } = render(<EventList events={[prompt, tokens(12_000), call('Bash', 'ls'), tokens(96_912), { kind: 'driver', event: { type: 'text', text: 'Listed.' } }, tokens(98_100)]} working stick={false} />)
    expect(live()).toBe('Thinking')
    expect(container.textContent).not.toMatch(/tokens/)
  })

  test("while its turn is over and its own subagents still work it waits with no moving line; a subagent's message wakes it, and the line counts from then", () => {
    const started: SessionEvent = { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Map' }, at: '2026-10-01T10:00:10.000Z' }
    const over: SessionEvent = { kind: 'driver', event: { type: 'result', text: 'Both session.' }, at: '2026-10-01T10:00:20.000Z' }
    const { rerender } = render(<EventList events={[prompt, started, { kind: 'driver', event: { type: 'text', text: 'Both session.' }, at: '2026-10-01T10:00:19.000Z' }, over]} working stick={false} />)
    expect(screen.queryByRole('status')).toBeNull()
    const woke: SessionEvent = { kind: 'driver', event: { type: 'thinking' }, at: new Date().toISOString() }
    rerender(<EventList events={[prompt, started, { kind: 'driver', event: { type: 'text', text: 'Both session.' }, at: '2026-10-01T10:00:19.000Z' }, over, woke]} working stick={false} />)
    expect(screen.getByRole('status')).toBeTruthy()
  })

  test('while the agent starts or thinks, the chat\u2019s last row says "Thinking", with no dots and no seconds, as T3 Code\u2019s does', () => {
    const thinking: SessionEvent = { kind: 'driver', event: { type: 'thinking' } }
    const { rerender } = render(<EventList events={[prompt]} working stick={false} />)
    expect(live()).toBe('Thinking')
    rerender(<EventList events={[prompt, thinking]} working stick={false} />)
    expect(live()).toBe('Thinking')
    const row = screen.getByTestId('live-line')
    expect(row.querySelector('.dot-wave')).toBeNull()
    expect(row.querySelector('.tabular-nums')).toBeNull()
    // The last row of the chat, after every other.
    expect(row.compareDocumentPosition(document.querySelector('[data-message-id="turn:1"]')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  })

  test('while the agent works, the call going on is the chat\u2019s last row and no row of its run; once it is done it joins the steps before it', () => {
    const { rerender } = render(<EventList events={[prompt, call('Bash', 'ls'), call('Read', '/repo/AGENTS.md')]} working stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Read AGENTS.md' })).toBeNull()
    expect(live()).toBe('Read AGENTS.md')
    // The next event came: the call is over and joins its run; what the agent thinks now is the last row.
    rerender(<EventList events={[prompt, call('Bash', 'ls'), call('Read', '/repo/AGENTS.md'), thought('next')]} working stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran 1 command and read 1 file' })).toBeTruthy()
    expect(live()).toBe('next')
  })

  test('of the calls one message made, the last row says the first that gave nothing back yet: the one going on; those waiting behind it are in no line', () => {
    const run = (id: string, command: string): SessionEvent => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: command, id } })
    const printed = (id: string, text: string): SessionEvent => ({ kind: 'driver', event: { type: 'output', id, text } })
    // A 20-second loop, then mktemp, in one message: Claude Code runs mktemp once the loop is over.
    const asked = [prompt, thought('First the loop.'), run('t1', 'sleep 20'), run('t2', 'mktemp -d')]
    const { rerender } = render(<EventList events={asked} working stick={false} />)
    expect(live()).toBe('sleep 20')
    expect(screen.queryByRole('button', { name: /Ran/ })).toBeNull()
    rerender(<EventList events={[...asked, printed('t1', '')]} working stick={false} />)
    expect(live()).toBe('mktemp -d')
    expect(screen.getByRole('button', { name: 'Ran 1 command' })).toBeTruthy()
    rerender(<EventList events={[...asked, printed('t1', ''), printed('t2', '/tmp/x')]} working stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Ran 2 commands' })).toBeTruthy()
    // Two read-only calls run together, and the second may be over first: the first is still going on.
    rerender(<EventList events={[prompt, run('t3', 'ls'), run('t4', 'pwd'), printed('t4', '/repo')]} working stick={false} />)
    expect(live()).toBe('ls')
    expect(screen.getByRole('button', { name: 'Ran pwd' })).toBeTruthy()
  })

  test('the first call of a turn is the last row alone: no line of a run above it yet', () => {
    render(<EventList events={[prompt, call('Bash', 'ls')]} working stick={false} />)
    expect(live()).toBe('ls')
    expect(screen.queryByRole('button', { name: 'Ran ls' })).toBeNull()
  })

  test('once the agent has ended, or while it writes its message, the last call is in its run', () => {
    const events = [prompt, call('Bash', 'ls')]
    const { rerender } = render(<EventList events={events} stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    rerender(<EventList events={events} working writing="So" stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    // The agent is still at it while its reply streams: the row stays, naming no step.
    expect(live()).toBe('Thinking')
  })

  test('another kind of row between calls ends the run', () => {
    render(<EventList events={[prompt, call('Bash', 'ls'), { kind: 'log', message: 'A note.' }, call('Bash', 'pwd')]} stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ran pwd' })).toBeTruthy()
  })
})

// A question in the flow, as Claude Code on the web draws it: a grey "Asking …" line while it
// waits, and, once answered, a small box holding the question and the answer.
describe('EventList question and answer', () => {
  const asked: SessionEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'Ask me which color' } },
    { kind: 'driver', event: { type: 'text', text: 'Which color do you prefer?\n\n```await-choices\n{ "title": "Which color do you prefer?" }\n```' } },
    { kind: 'choice', id: 'question', title: 'Which color do you prefer?', options: [{ id: 'opt:0', label: 'Red' }, { id: 'opt:1', label: 'Blue' }] },
    { kind: 'end', ok: false, waiting: true },
  ] as SessionEvent[]
  const resumed = (prompt: string): SessionEvent[] =>
    [...asked, { kind: 'driver', event: { type: 'start', prompt } }, { kind: 'driver', event: { type: 'text', text: 'Red it is.' } }, { kind: 'end', ok: true }] as SessionEvent[]

  test("a question that waits is the card of the module that asks, in the chat, with its choices, answered there", () => {
    render(<EventList events={asked} projectId="p1" sessionId="r1" stick={false} />)
    const region = screen.getByRole('region', { name: 'Which color do you prefer?' })
    expect(within(region).getByRole('button', { name: 'Red' })).toBeTruthy()
    expect(within(region).getByRole('button', { name: 'Blue' })).toBeTruthy()
    // The card answers the session, in its project; the keys are the newest question's.
    expect(card.given.at(-1)).toMatchObject({ projectId: 'p1', sessionId: 'r1', active: true, question: { id: 'question', title: 'Which color do you prefer?' } })
  })

  test('where no module draws questions, a question that waits is said in words, and the person replies with a message', () => {
    rendered(<EventList events={asked} projectId="p1" sessionId="r1" stick={false} />)
    const region = screen.getByRole('region', { name: 'Which color do you prefer?' })
    expect(within(region).getByText('Red')).toBeTruthy()
    expect(within(region).queryByRole('button')).toBeNull()
  })

  test('under a question the session waits on, the live line says nothing: the card is what waits', () => {
    const { rerender } = render(<EventList events={asked} projectId="p1" sessionId="r1" stick={false} />)
    expect(screen.getByTestId('live-line').textContent).toBe('')
    rerender(<EventList events={resumed('Red')} projectId="p1" sessionId="r1" stick={false} />)
    expect(screen.getByTestId('live-line').textContent).toBe('')
  })

  test('a question a message was sent to instead keeps its card, to read only, over that message (#3223)', () => {
    const { given, modules } = questionCard()
    render(<ModulesContext.Provider value={modules}><EventList events={[...asked, { kind: 'driver', event: { type: 'start', prompt: 'run ls first' } }, { kind: 'driver', event: { type: 'text', text: 'Done.' } }] as SessionEvent[]} projectId="p1" sessionId="r1" stick={false} /></ModulesContext.Provider>)
    // It asks nothing any more.
    expect(screen.queryByRole('region', { name: 'Which color do you prefer?' })).toBeNull()
    const card = screen.getByRole('group', { name: 'Which color do you prefer?' })
    expect(given.at(-1)).toMatchObject({ question: { title: 'Which color do you prefer?' }, answered: 'message' })
    expect(card.compareDocumentPosition(screen.getByText('run ls first')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test("a question answered in its card keeps the card, to read only, with what the agent was told of each question, one left unanswered included (#3223)", () => {
    const { given, modules } = questionCard()
    const several = asked.map(e => (e.kind === 'choice' ? { ...e, next: [{ title: 'Which size?', options: [{ id: 's', label: 'Small' }] }, { title: 'Who for?', options: [{ id: 'a', label: 'Anyone' }] }] } : e))
    const prompt = answersPrompt([{ question: 'Which color do you prefer?', answer: 'Red' }, { question: 'Which size?' }, { question: 'Who for?', answer: 'Anyone' }])
    render(<ModulesContext.Provider value={modules}><EventList events={[...several, { kind: 'driver', event: { type: 'start', prompt } }] as SessionEvent[]} projectId="p1" sessionId="r1" stick={false} /></ModulesContext.Provider>)
    expect(given.at(-1)!.answered).toEqual(['Red', undefined, 'Anyone'])
    expect(within(screen.getByRole('group', { name: 'Your answer' })).getByRole('group', { name: 'Which color do you prefer?' })).toBeTruthy()
    // Once, where it stood, and no sentence of OpenAgent's.
    expect(screen.getAllByRole('group', { name: 'Which color do you prefer?' })).toHaveLength(1)
    expect(screen.queryByText(/You paused to ask/)).toBeNull()
  })

  test('the card waits for the words above it: not while more are coming', () => {
    const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Three tasks, each with its own files.' } }
    const events = [asked[0]!, said, asked[2]!, asked[3]!]
    const card = () => screen.queryByRole('region', { name: 'Which color do you prefer?' })
    const { rerender } = render(<EventList events={events} working projectId="p1" sessionId="r1" stick={false} />)
    expect(card()).toBeTruthy()
    rerender(<EventList events={events} working writing="And more" projectId="p1" sessionId="r1" stick={false} />)
    expect(card()).toBeNull()
  })

  test('a message that came whole is shown whole, and its question card with it', () => {
    const media = window.matchMedia
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
    const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'A reply nobody saw being written.' }, at: new Date().toISOString() }
    render(<EventList events={[asked[0]!, said, asked[2]!, asked[3]!]} working projectId="p1" sessionId="r1" stick={false} />)
    expect(screen.getByText('A reply nobody saw being written.')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Which color do you prefer?' })).toBeTruthy()
    window.matchMedia = media
  })

  test('the turn a question ended has its copy and time under the card, not under what was said before it; the copy takes what was said, and a reply that was only the question\'s block adds nothing', async () => {
    const at = '2026-09-25T10:04:05.000Z'
    const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Here is the plan.' }, at }
    const block: SessionEvent = { kind: 'driver', event: { type: 'text', text: '```await-choices\n{ "title": "Which color do you prefer?", "options": [{ "label": "Red" }] }\n```' }, at }
    render(<EventList events={[asked[0]!, said, block, { ...asked[2]!, at }, asked[3]!]} projectId="p1" sessionId="r1" stick={false} />)
    const row = screen.getByRole('region', { name: 'Which color do you prefer?' }).closest('[data-message-id]') as HTMLElement
    const copy = within(row).getByRole('button', { name: 'Copy this message' })
    expect(row.querySelector('time')).toBeTruthy()
    const before = screen.getByText('Here is the plan.').closest('[data-message-id]') as HTMLElement
    expect(within(before).queryByRole('button', { name: 'Copy this message' })).toBeNull()
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    fireEvent.click(copy)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Here is the plan.'))
  })

  test('answered, the prompt that resumed the agent is a box with the question and the answer, not my message, and the question is said once', () => {
    render(<EventList events={resumed('You paused to ask: "Which color do you prefer?". The user chose: Red. Continue with that decision.')} projectId="p1" stick={false} />)
    const box = screen.getByRole('group', { name: 'Your answer' })
    expect(Array.from(box.children).map(n => n.textContent)).toEqual(['Which color do you prefer?', 'Red'])
    // The sentence the agent was sent is not shown, and only the first prompt is my message.
    expect(screen.queryByText(/You paused to ask/)).toBeNull()
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
    // No "Asking" line and no list of the choices any more.
    expect(screen.queryByRole('button', { name: /^Asking/ })).toBeNull()
    expect(screen.queryByText(/○ Red/)).toBeNull()
  })

  test("OpenAgent stopped for an update: nothing in the chat, paused or gone on (the rail's Settings gear says it), and its prompt no row of its own", () => {
    const by = { openagent: 'update' as const, from: 'b429fa098393e8369e5735ae3f767d8c0a063027', to: 'f8c9db516590c68ca548d5fc22b003349a238f92' }
    const before: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'fix the parser' } },
      { kind: 'driver', event: { type: 'text', text: 'Looking at the parser.' } },
      { kind: 'end', ok: false, paused: true, by, at: '2026-12-09T15:33:42.000Z' },
    ]
    const { rerender } = render(<EventList events={before} stick={false} />)
    expect(screen.queryByTestId('restart-card')).toBeNull()
    expect(screen.queryByText(/OpenAgent/)).toBeNull()
    expect(screen.queryByText('Stopped')).toBeNull()

    const after: SessionEvent[] = [...before, { kind: 'driver', event: { type: 'start', prompt: updatedPrompt(['pnpm test']), by }, at: '2026-12-09T15:34:54.000Z' }, { kind: 'driver', event: { type: 'text', text: 'Going on with the parser.' } }]
    rerender(<EventList events={after} stick={false} />)
    expect(screen.queryByTestId('restart-card')).toBeNull()
    expect(screen.queryByText(/OpenAgent/)).toBeNull()
    // One message is mine; the words OpenAgent told the agent are no bubble of mine, nor a row of their own.
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
    expect(screen.queryByText(updatedPrompt(['pnpm test']))).toBeNull()
    expect(screen.getByText('Going on with the parser.')).toBeTruthy()
  })

  test('a restart with no update is a slim card, its icon turning and a bar moving, then how long it stood paused once it went on, and its prompt no row of its own', () => {
    const paused: SessionEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'restart' }, at: '2026-12-09T15:33:42.000Z' }
    const before: SessionEvent[] = [{ kind: 'driver', event: { type: 'start', prompt: 'fix the parser' } }, { kind: 'driver', event: { type: 'text', text: 'Looking at the parser.' } }, paused]
    const { rerender } = render(<EventList events={before} stick={false} />)
    const card = screen.getByRole('status')
    expect(within(card).getByText('Restarting OpenAgent')).toBeTruthy()
    expect(within(card).getByText('The session is paused and will continue by itself.')).toBeTruthy()
    expect(card.querySelector('svg.animate-spin')).toBeTruthy()
    expect(card.querySelector('.restart-bar')).toBeTruthy()
    expect(screen.queryByText('Stopped')).toBeNull()
    rerender(<EventList events={[...before, { kind: 'driver', event: { type: 'start', prompt: restartedPrompt(['pnpm test']) }, at: '2026-12-09T15:34:54.000Z' }]} stick={false} />)
    const went = screen.getByTestId('restart-card')
    expect(within(went).getByText('OpenAgent restarted')).toBeTruthy()
    expect(within(went).getByText('The session was paused for 1m 12s, then continued by itself.')).toBeTruthy()
    expect(went.querySelector('svg.animate-spin')).toBeNull()
    expect(went.querySelector('.restart-bar')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
    expect(screen.getAllByTestId('restart-card')).toHaveLength(1)
  })

  test("after a usage limit, the prompt the session went on with once there was room again is OpenAgent's note, not my message", () => {
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'fix the parser' } },
      { kind: 'driver', event: { type: 'error', message: "You've hit your 5-hour limit" } },
      { kind: 'end', ok: false, detail: 'claude-code exited (1)' },
      { kind: 'driver', event: { type: 'start', prompt: ROOM_AGAIN_PROMPT } },
      { kind: 'driver', event: { type: 'text', text: 'Going on with the parser.' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
    expect(screen.queryByText(ROOM_AGAIN_PROMPT)).toBeNull()
    const note = screen.getByText('The session continued after a usage limit stopped it.').closest('[data-message-id]')!
    expect(note.hasAttribute('data-prompt')).toBe(false)
  })

  test('a usage limit OpenAgent went on from on another account is one calm line, with no red box', () => {
    const said = "You've hit your weekly limit · resets Dec 6, 4pm (Europe/Budapest)"
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'fix the parser' } },
      { kind: 'driver', event: { type: 'text', text: 'Looking at the parser.' } },
      { kind: 'driver', event: { type: 'rate-limit', limit: { status: 'rejected', window: 'seven_day', resetsAt: Date.parse('2026-12-06T15:00:00Z') } } },
      { kind: 'driver', event: { type: 'text', text: said } },
      { kind: 'driver', event: { type: 'error', message: said } },
      { kind: 'driver', event: { type: 'notice', message: switchedNotice({ from: 'Dani', to: 'Dani_4', agent: 'Claude', freesIn: '3 days' }) } },
      { kind: 'driver', event: { type: 'start', prompt: switchedAccountPrompt('Claude') } },
      { kind: 'driver', event: { type: 'text', text: 'Going on with the parser.' } },
    ]
    const { container } = render(<EventList events={events} stick={false} />)
    expect(screen.getByText("Dani's Claude account hit its weekly limit. The session continued on Dani_4's.")).toBeTruthy()
    expect(screen.queryByText(said)).toBeNull()
    expect(screen.queryByText('The agent reported an error')).toBeNull()
    expect(screen.queryByText(/usage limit was reached/)).toBeNull()
    expect(screen.queryByText(/Switched to/)).toBeNull()
    expect(container.querySelector('[class*="bg-danger/10"]')).toBeNull()
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
  })

  test('the questions answered at once are one box, a row per question with its answer under it', () => {
    render(<EventList events={resumed(answersPrompt([{ question: 'Which color do you prefer?', answer: 'Red' }, { question: 'Which fields?', answer: 'Title, Time' }, { question: 'Who signs up?' }]))} projectId="p1" stick={false} />)
    const box = screen.getByRole('group', { name: 'Your answer' })
    expect(Array.from(box.children).map(n => n.textContent)).toEqual(['Which color do you prefer?', 'Red', 'Which fields?', 'Title, Time', 'Who signs up?', 'Not answered'])
    expect(screen.queryByText(/You paused to ask/)).toBeNull()
    // The card is gone: its question was answered.
    expect(screen.queryByRole('region', { name: 'Which color do you prefer?' })).toBeNull()
  })

  test('an agent that asks twice under one id: each answered question is said once, by its box', () => {
    const second: SessionEvent[] = [
      ...resumed('You paused to ask: "Which color do you prefer?". The user chose: Red. Continue with that decision.'),
      { kind: 'choice', id: 'question', title: 'Which size?', options: [{ id: 'opt:0', label: 'Small' }] },
      { kind: 'end', ok: false, waiting: true },
      { kind: 'driver', event: { type: 'start', prompt: 'You paused to ask: "Which size?". The user chose: Small. Continue with that decision.' } },
    ] as SessionEvent[]
    render(<EventList events={second} projectId="p1" stick={false} />)
    expect(screen.getAllByRole('group', { name: 'Your answer' }).map(n => n.textContent)).toEqual(['Which color do you prefer?Red', 'Which size?Small'])
    expect(screen.queryByText(/\? Which/)).toBeNull()
    expect(screen.queryByRole('button', { name: /^Asking/ })).toBeNull()
  })

  test('an answered question goes on the same turn: one footer at its end, whose copy takes all the agent said since my message', async () => {
    const before: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Here are the words.' } }
    const events = resumed('You paused to ask: "Which color do you prefer?". The user chose: Red. Continue with that decision.')
    render(<EventList events={[events[0]!, before, ...events.slice(1)]} projectId="p1" stick={false} />)
    // Besides my message's own copy, one: under the turn's last message.
    const footers = screen.getAllByRole('button', { name: 'Copy this message' }).filter(button => !button.closest('[data-prompt]'))
    expect(footers.map(button => button.closest('[data-message-id]')!.textContent)).toEqual([expect.stringContaining('Red it is.')])
    // The answer is no message of mine.
    expect(screen.getByRole('group', { name: 'Your answer' }).closest('[data-message-id]')!.hasAttribute('data-prompt')).toBe(false)
    expect(screen.getByRole('group', { name: 'Your message' }).closest('[data-message-id]')!.hasAttribute('data-prompt')).toBe(true)
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    fireEvent.click(footers[0]!)
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(writeText).toHaveBeenCalledWith('Here are the words.\n\nWhich color do you prefer?\n\nRed it is.')
  })

  test('an answer in my own words stays my message', () => {
    render(<EventList events={resumed('Green, please.')} projectId="p1" stick={false} />)
    expect(screen.queryByRole('group', { name: 'Your answer' })).toBeNull()
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(2)
  })
})

// While the session is set up, the chat's last row names the step going on; once the agent began, the chat has no line for it.
describe('EventList, the session being set up', () => {
  const setup = { workspace: '/repo/.branches/agent-1', branch: 'agent-1', driver: 'codex' }
  const ids = () => Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.getAttribute('data-message-id'))
  const prompt: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
  const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Hello.' } }

  const commit = 'When you finish, if you changed any file, commit your work.'
  /** Open the one "Sent prompt" of the chat: each part of the text the agent was sent, under who put it there. */
  const openSent = (): (string | undefined)[][] => {
    fireEvent.click(screen.getByRole('button', { name: 'Sent prompt' }))
    return [...document.querySelectorAll('pre')].map(pre => [pre.closest('section')?.getAttribute('aria-label') ?? undefined, pre.textContent ?? undefined])
  }

  test('a prompt with a sentence added after it shows the person\'s words alone, and "Sent prompt" under them opens to the whole text, each part under who put it there (#2527, #2820)', () => {
    const told: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'Fix the typo', added: commit } }
    const { container } = render(<EventList events={[told, { kind: 'driver', event: { type: 'text', text: 'Fixed.' } }]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(screen.getByText('Fix the typo')).toBeTruthy()
    expect(container.textContent).not.toContain('When you finish')
    expect(openSent()).toEqual([['Your message', 'Fix the typo'], ['Injected by OpenAgent', commit]])
  })

  test('"Sent prompt" opens to all the agent was sent, in the order it read it, a plugin\'s part under its package; a prompt with nothing more has no such line', () => {
    const parts = [{ text: 'Your repos:\n\n/lib' }, { text: 'A person answers.', plugin: '@openagt/ask' }]
    const handed: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'Fix it', ...joinParts(parts), added: commit } }
    const { container } = render(<EventList events={[handed, said, { kind: 'driver', event: { type: 'start', prompt: 'And this one' } }]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(container.textContent).not.toContain('A person answers')
    const opens = screen.getByRole('button', { name: 'Sent prompt' })
    expect(opens.getAttribute('aria-expanded')).toBe('false')
    expect(openSent()).toEqual([
      ['Your message', 'Fix it'],
      ['Injected by OpenAgent', 'Your repos:\n\n/lib'],
      ['Injected by plugin @openagt/ask', 'A person answers.'],
      ['Injected by OpenAgent', commit],
    ])
    expect(opens.getAttribute('aria-expanded')).toBe('true')
    expect(screen.queryByRole('region', { name: 'User prompt' }), 'a prompt alone: no category over it').toBeNull()
    fireEvent.click(opens)
    expect(container.querySelector('pre')).toBeNull()
  })

  const loadedOf = ({ files = [], servers = [], skills = [], system }: { files?: GivenItem[]; servers?: GivenItem[]; skills?: GivenItem[]; system?: string }): SessionEvent => ({
    kind: 'driver',
    event: {
      type: 'loaded',
      given: [{ label: 'Files', items: files }, { label: 'MCP servers', note: 'agent always reads the following MCP descriptions', items: servers }, { label: 'Skills', note: 'agent always reads the following skill descriptions', items: skills }],
      ...(system !== undefined ? { system } : {}),
    },
  })
  const ALWAYS = 'agent always reads it'
  const files = [{ name: 'AGENTS.md', note: ALWAYS, text: '# Shop\n\nBe brief.\n' }, { name: '~/.claude/CLAUDE.md', note: ALWAYS }, { name: 'web/CLAUDE.md', note: 'agent reads it only if working inside `web/`', text: 'No frames.' }, { name: '.claude/rules/sql.md', note: 'agent reads it only if working on `db/**` or `*.sql`' }]
  const LOGIN = 'not connected: it needs a login'
  const db = { name: 'db', note: 'it failed to connect' }
  const loaded = loadedOf({ files, servers: [{ name: 'chrome-devtools' }, { name: 'docs', text: 'Search first.' }, { name: 'linear', note: LOGIN }, db], skills: [{ name: 'branches', text: 'Where your work goes.' }, { name: 'init' }], system: 'Give every wait a time limit.' })
  const FILES = [
    'AGENTS.md (agent always reads it)',
    '~/.claude/CLAUDE.md (agent always reads it)',
    'web/CLAUDE.md (agent reads it only if working inside web/)',
    '.claude/rules/sql.md (agent reads it only if working on db/** or *.sql)',
  ]
  const listed = (name: string, root: HTMLElement = document.body) => within(within(root).getByRole('region', { name })).queryAllByRole('listitem').map(item => item.textContent)

  test("under the prompt its agent's program said it loaded for, \"Sent prompt\" has three categories: the user prompt, OpenAgent's words in the system prompt, and all else the agent has, which is the files, each with when it reads it, the MCP servers, the skills (#2820)", () => {
    const { container } = render(<EventList events={[prompt, loaded, said, { kind: 'driver', event: { type: 'start', prompt: 'And this one' } }]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(container.textContent).not.toContain('AGENTS.md')
    expect(openSent()).toEqual([['Your message', 'go'], ['Injected by OpenAgent', 'Give every wait a time limit.']])
    expect(listed('Files')).toEqual(FILES)
    expect(listed('MCP servers')).toEqual(['chrome-devtools', 'docs', 'linear (not connected: it needs a login)', 'db (it failed to connect)'])
    expect(listed('Skills')).toEqual(['branches', 'init'])
    const parts = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('heading').map(heading => heading.textContent)
    expect(parts('User prompt')).toEqual(['User prompt', 'Your message'])
    expect(parts('System prompt')).toEqual(['System prompt', "Injected by OpenAgent (after the agent's built-in system prompt)"])
    expect(parts('Additional context')).toEqual(['Additional context', 'Files', 'MCP servers (agent always reads the following MCP descriptions)', 'Skills (agent always reads the following skill descriptions)'])
  })

  test("a press anywhere on a file's line opens what it says, and one on a skill's or an MCP server's its description; a section does not fold, and one with nothing to open is no button (#2925, #2938)", () => {
    render(<EventList events={[prompt, loaded, said]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    openSent()
    const buttons = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('button').map(button => button.textContent)
    expect(buttons('Files'), 'the whole line').toEqual([FILES[0], FILES[2]])
    expect(buttons('Additional context')).toEqual([FILES[0], FILES[2], 'docs', 'branches'])
    fireEvent.click(screen.getByRole('button', { name: /^AGENTS\.md/ }))
    expect(listed('Files')).toEqual([`${FILES[0]}# Shop\n\nBe brief.`, ...FILES.slice(1)])
    fireEvent.click(screen.getByRole('button', { name: 'docs' }))
    expect(listed('MCP servers')[1]).toBe('docsSearch first.')
    expect(listed('Skills')).toEqual(['branches', 'init'])
    fireEvent.click(screen.getByRole('button', { name: 'branches' }))
    expect(listed('Skills')).toEqual(['branchesWhere your work goes.', 'init'])
    fireEvent.click(screen.getByRole('button', { name: 'branches' }))
    expect(listed('Skills')).toEqual(['branches', 'init'])
  })

  test('"See entire context" opens a popup with all of it and nothing to fold, the panel left as it was (#2925, #2938)', async () => {
    render(<EventList events={[prompt, loaded, said]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    openSent()
    fireEvent.click(screen.getByRole('button', { name: 'See entire context' }))
    const popup = await screen.findByRole('dialog', { name: 'Entire context' })
    expect([...popup.querySelectorAll('pre')].map(pre => pre.textContent)).toEqual(['go', 'Give every wait a time limit.', '# Shop\n\nBe brief.', 'No frames.'])
    expect(listed('Files', popup)).toEqual([`${FILES[0]}# Shop\n\nBe brief.`, FILES[1], `${FILES[2]}No frames.`, FILES[3]])
    expect(listed('MCP servers', popup)).toEqual(['chrome-devtools', 'docsSearch first.', 'linear (not connected: it needs a login)', 'db (it failed to connect)'])
    expect(listed('Skills', popup)).toEqual(['branchesWhere your work goes.', 'init'])
    expect(within(popup).getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Close'])
    fireEvent.click(within(popup).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(listed('Files')).toEqual(FILES)
  })

  test("a skill opens to its SKILL.md too, folded under its description, in the popup as well: read as it is opened, and one this computer does not have, or that could not be read, says so (#3053)", async () => {
    const items = (kept: string) => [{ name: 'SKILL.md', note: 'agent reads it only when it uses the skill', kept }]
    const withFiles = loadedOf({ skills: [{ name: 'branches', text: 'Where your work goes.', items: items('a.md') }, { name: 'init' }, { name: 'plan', items: items('b.md') }, { name: 'queue', items: items('c.md') }] })
    kept.mockImplementation(async (_project: string, { name }: { name: string }) => {
      if (name === 'c.md') throw new Error('offline')
      return name === 'a.md' ? '---\nname: branches\n---\n\n# Branches\n' : null
    })
    render(
      <CallSession.Provider value={{ projectId: 'p1', sessionId: 'session-1', working: false }}>
        <EventList events={[prompt, withFiles, said]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />
      </CallSession.Provider>,
    )
    openSent()
    const panel = screen.getByRole('region', { name: 'Skills' })
    const press = (name: string | RegExp, root = panel) => fireEvent.click(within(root).getByRole('button', { name }))
    const FOLDED = 'SKILL.md (agent reads it only when it uses the skill)'
    const named = /^SKILL\.md/
    press('branches')
    const file = within(panel).getByRole('button', { name: named })
    expect(file.getAttribute('aria-expanded')).toBe('false')
    expect(file.closest('ul')!.previousElementSibling!.textContent).toBe('Where your work goes.')
    expect(kept).not.toHaveBeenCalled()
    fireEvent.click(file)
    await waitFor(() => expect(panel.querySelector('pre')?.textContent).toBe('---\nname: branches\n---\n\n# Branches'))
    expect(kept.mock.calls).toEqual([['p1', { sessionId: 'session-1', name: 'a.md' }]])
    press('branches')
    for (const [skill, words] of [['plan', 'Not on this computer.'], ['queue', 'Could not load it.']] as const) {
      press(skill)
      press(named)
      expect(await within(panel).findByText(words)).toBeTruthy()
      press(skill)
    }
    fireEvent.click(screen.getByRole('button', { name: 'See entire context' }))
    const popup = await screen.findByRole('dialog', { name: 'Entire context' })
    expect(within(popup).getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent).sort()).toEqual(['Close', FOLDED, FOLDED, FOLDED])
    expect(popup.textContent).not.toContain('# Branches')
    fireEvent.click(within(popup).getAllByRole('button', { name: named })[0]!)
    expect(await within(popup).findByText(/# Branches/)).toBeTruthy()
  })

  test('"Sent prompt", the time and the copy are one line, shown under the pointer, and for as long as its panel is open (#2925)', () => {
    const at = '2026-09-25T10:04:05.000Z'
    render(<EventList events={[{ ...prompt, at }, loaded, said]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    const line = screen.getByRole('button', { name: 'Sent prompt' }).parentElement!
    expect([...line.children].map(item => item.getAttribute('aria-label') ?? item.textContent)).toEqual(['Sent prompt', formatClock(at), 'Copy this message'])
    expect(line.className).toContain('opacity-0')
    expect(line.className).toContain('group-hover/prompt:opacity-100')
    openSent()
    expect(line.className).not.toContain('opacity-0')
  })

  test("a message read mid-turn opens to what OpenAgent put after it, and no more: its own words are in its bubble", () => {
    const by = { login: 'brillout', name: 'Rom' }
    render(<EventList events={[prompt, said, { kind: 'driver', event: { type: 'steered', text: 'And the footer', id: 'm1', attached: 'This message is from Rom.', added: commit, by } }]} person="suleimansh" setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(openSent()).toEqual([['Injected by OpenAgent', 'This message is from Rom.'], ['Injected by OpenAgent', commit]])
  })

  test("an answer to the agent's question has \"Sent prompt\" only where OpenAgent added words to it, and then only those: its sentence says no more than the box (#2912)", () => {
    const answer = (more: object = {}): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: continuationPrompt('Which way?', 'Left'), ...more } }) as SessionEvent
    const { rerender } = render(<EventList events={[prompt, said, answer()]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(screen.getByRole('group', { name: 'Your answer' }).textContent).toBe('Which way?Left')
    expect(screen.queryByRole('button', { name: 'Sent prompt' })).toBeNull()
    rerender(<EventList events={[prompt, said, answer({ added: commit })]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(openSent()).toEqual([['Injected by OpenAgent', commit]])
  })

  test('under an answer, too: a context that changed, and all of it when a fresh conversation starts with the answer', () => {
    const has = (...skills: string[]): SessionEvent => loadedOf({ skills: skills.map(name => ({ name })) })
    const answer = { kind: 'driver', event: { type: 'start', prompt: continuationPrompt('Which way?', 'Left') } } as SessionEvent
    const row = () => screen.getByRole('group', { name: 'Your answer' }).closest('[data-message-id]') as HTMLElement
    const lines = () => within(row()).getAllByRole('button').map(button => button.textContent)
    const before: SessionEvent[] = [prompt, { kind: 'agent-provider-session', agentProviderSessionId: 'a' }, has(), said, answer]
    const { unmount } = render(<EventList events={[...before, { kind: 'agent-provider-session', agentProviderSessionId: 'a' }, has('deploy')]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(lines()).toEqual(['Context changed'])
    fireEvent.click(within(row()).getByRole('button'))
    expect(listed('Skills', row())).toEqual(['deploy (added)'])
    unmount()
    render(<EventList events={[...before, { kind: 'agent-provider-session', agentProviderSessionId: 'b' }, has('deploy')]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(lines()).toEqual(['Sent prompt'])
    fireEvent.click(within(row()).getByRole('button'))
    expect(within(row()).getByRole('region', { name: "Your answer, as sent to the agent" })).toBeTruthy()
    expect(listed('Skills', row())).toEqual(['deploy'])
  })

  test('the whole context is the first message\'s alone: a later one shows "Sent prompt" only where OpenAgent added words, and then only those', () => {
    const later = (event: object): SessionEvent => ({ kind: 'driver', event: { type: 'start', ...event } }) as SessionEvent
    const { rerender } = render(<EventList events={[prompt, loaded, said, later({ prompt: 'And this one' }), loaded, said]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    const first = screen.getByText('go').closest('[data-message-id]') as HTMLElement
    expect(screen.getAllByRole('button', { name: 'Sent prompt' })).toEqual([within(first).getByRole('button', { name: 'Sent prompt' })])
    expect(screen.queryByRole('button', { name: 'Context changed' })).toBeNull()
    rerender(<EventList events={[prompt, said, later({ prompt: 'And this one', added: commit }), said]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(openSent()).toEqual([['Injected by OpenAgent', commit]])
  })

  test('"Context changed" is on the message whose turn it changed for, and lists only what was added, changed or gone', () => {
    const now = loadedOf({ files: [...files.slice(0, 3), { name: 'api/CLAUDE.md', note: 'agent reads it only if working inside `api/`' }], servers: [{ name: 'chrome-devtools' }, { name: 'docs', note: LOGIN }, db], skills: [{ name: 'branches', text: 'Where the work goes.' }, { name: 'init' }, { name: 'deploy', text: 'Deploy the shop.' }], system: 'Be brief.' })
    render(<EventList events={[prompt, loaded, said, { kind: 'driver', event: { type: 'start', prompt: 'And this one' } }, now, said]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    const message = screen.getByText('And this one').closest('[data-message-id]') as HTMLElement
    expect(within(message).queryByRole('button', { name: 'Sent prompt' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Context changed' }))
    expect(listed('Files', message)).toEqual(['api/CLAUDE.md (added, agent reads it only if working inside api/)', '.claude/rules/sql.md (gone)'])
    expect(listed('MCP servers', message)).toEqual(['docs (changed, not connected: it needs a login)', 'linear (gone)'])
    expect(listed('Skills', message)).toEqual(['deploy (added)', 'branches (changed)'])
    expect(within(message).getByRole('region', { name: 'System prompt' }).querySelector('pre')!.textContent).toBe('Be brief.')
  })

  test('a message\'s images stand as tiles over its box, from this computer\'s copies, for a message read mid-turn and one still waiting too; one this computer no longer keeps says so', () => {
    const shot = `${'a'.repeat(64)}.png`
    const other = `${'b'.repeat(64)}.jpg`
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'What word is in it?', images: [shot] } },
      said,
      { kind: 'driver', event: { type: 'steered', text: 'And this one?', id: 'm1', images: [other] } },
    ]
    render(<EventList events={events} working queued={[{ id: 'm2', text: 'And a third', attachments: [shot] }]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    // One still waiting is a bubble as a sent one is: its images stand over it too.
    const rows = screen.getAllByRole('list', { name: 'Images' })
    expect(rows.map(row => [...row.querySelectorAll('img')].map(img => img.getAttribute('src')))).toEqual([[`/_images/${shot}`], [`/_images/${other}`], [`/_images/${shot}`]])
    // In the chat a tile has no X: what was sent stays sent.
    expect(screen.queryByRole('button', { name: /^Remove image/ })).toBeNull()
    fireEvent.error(rows[1]!.querySelector('img')!)
    expect(screen.getByRole('img', { name: 'Image 1: Not on this computer' })).toBeTruthy()
  })

  test('a message of images alone is its tiles, sent and still waiting: no empty box under them, and nothing to copy', () => {
    const shot = `${'a'.repeat(64)}.png`
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: '', images: [shot] } }]} working queued={[{ id: 'm2', text: '', attachments: [shot], onEdit: () => {} }]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(screen.getAllByRole('list', { name: 'Images' })).toHaveLength(2)
    expect(screen.queryByRole('group', { name: 'Your message' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Your message, waiting' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy this message' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Cancel and edit message' })).toBeTruthy()
  })

  test("the images the session's log kept go where they were: a reply draws the ones it names from this computer's copies, a call opened shows those it read or made, as the agent saw them, and the person's message is as they typed it", async () => {
    const chart = `${'c'.repeat(64)}.png`
    const logo = `${'d'.repeat(64)}.svg`
    const shot = `${'e'.repeat(64)}.png`
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'Show me ![logo](logo.svg)' } },
      { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'python3 plot.py chart.png', id: 't1' } },
      { kind: 'driver', event: { type: 'output', id: 't1', text: 'done', images: [{ name: chart, path: 'chart.png' }] } },
      { kind: 'driver', event: { type: 'action', label: 'Read', detail: '/tmp/shots/page.png', id: 't2' } },
      { kind: 'driver', event: { type: 'output', id: 't2', text: '', images: [{ name: shot, path: '/tmp/shots/page.png' }] } },
      { kind: 'driver', event: { type: 'text', text: 'Here: ![logo](logo.svg) ![chart](/w/chart.png)', images: [{ name: logo, path: 'logo.svg' }, { name: chart, path: '/w/chart.png' }] } },
    ]
    card = { ...card, modules: { ...card.modules, renders: [...card.modules.renders, MARKDOWN_RENDER] } }
    const opened: string[] = []
    const { container } = render(
      <OpenFile.Provider value={path => opened.push(path)}>
        <CopyPath.Provider value="/w">
          <EventList events={events} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />
        </CopyPath.Provider>
      </OpenFile.Provider>,
    )
    expect(container.querySelector('[data-typed]')?.textContent).toBe('Show me ![logo](logo.svg)')
    const reply = [...container.querySelectorAll<HTMLElement>('[data-images]')]
    expect(reply.map(said => JSON.parse(said.dataset.images!))).toEqual([{ 'logo.svg': `/_images/${logo}`, '/w/chart.png': `/_images/${chart}` }])
    // The agent's own looks are not shown under the row: only in the call, once opened, each as the store kept it, not the file, which may have changed since.
    expect(screen.queryByRole('list', { name: 'Images' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Ran 1 command/ }))
    fireEvent.click(screen.getByRole('button', { name: /python3 plot\.py/ }))
    fireEvent.click(screen.getByRole('button', { name: /page\.png/ }))
    const looks = screen.getAllByRole('list', { name: 'Images' })
    expect(looks.flatMap(list => within(list).getAllByRole('button').map(press => [press.getAttribute('aria-label'), press.querySelector('img')!.getAttribute('src')]))).toEqual([
      ['Open chart.png', `/_images/${chart}`],
      ['Open page.png', `/_images/${shot}`],
    ])
    const pictures = within(looks[1]!)
    fireEvent.click(pictures.getByRole('button', { name: 'Open page.png' }))
    const large = await screen.findByRole('dialog', { name: 'Image' })
    expect(large.querySelector('img')!.getAttribute('src')).toBe(`/_images/${shot}`)
    expect(large.textContent).toContain('page.png')
    // A screenshot outside the copy is no file the side panel shows: no button opens it there.
    expect(within(large).queryByRole('button', { name: /in the side panel/ })).toBeNull()
    fireEvent.click(within(large).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Image' })).toBeNull())
    // A file of the copy's has its button beside its name, which opens it there.
    fireEvent.click(screen.getByRole('button', { name: 'Open chart.png' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Image' })).getByRole('button', { name: 'Open chart.png in the side panel' }))
    expect(opened).toEqual(['chart.png'])
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Image' })).toBeNull())
  })

  test('once the agent began the chat has no row for its set-up, as T3 Code has none', () => {
    const { rerender } = render(<EventList events={[prompt, said, { ...prompt }]} setup={setup} stick={false} />)
    expect(ids()).toEqual(['turn:1', '1', 'turn:2'])
    expect(screen.queryByText(/Initialized session|^Starting/)).toBeNull()
    rerender(<EventList events={[prompt, said]} setup={{}} working stick={false} />)
    expect(ids()).toEqual(['turn:1', '1'])
    expect(live()).toBe('Thinking')
  })

  test('while the agent works on its first prompt and nothing has come yet, the chat\u2019s last row names the step going on, and it is the only moving row', async () => {
    const { rerender } = render(<EventList events={[prompt]} setup={{}} working stick={false} />)
    expect(screen.getAllByRole('status').map(shownText)).toEqual(['Starting session'])
    expect(screen.getByTestId('live-line').textContent).toContain('Starting session')
    rerender(<EventList events={[prompt]} setup={{ driver: 'codex' }} working stick={false} />)
    await waitFor(() => expect(screen.getAllByRole('status').map(shownText)).toEqual(["Creating the session's folder"]))
    rerender(<EventList events={[prompt]} setup={setup} working stick={false} />)
    await waitFor(() => expect(screen.getAllByRole('status').map(shownText)).toEqual(['Starting Codex']))
    // No row of its own among the chat's: the prompt is all there is.
    expect(ids()).toEqual(['turn:1'])
    // The agent's first output: set up, and the same row says what the agent thinks.
    rerender(<EventList events={[prompt, { kind: 'driver', event: { type: 'thought', text: 'hm' } }]} setup={setup} working stick={false} />)
    expect(screen.getAllByRole('status').map(shownText)).toEqual(['hm'])
  })

  test('a chat with no set-up to say, a subagent\u2019s, says "Thinking" from the start', () => {
    render(<EventList events={[prompt]} working stick={false} />)
    expect(live()).toBe('Thinking')
  })

  test('a later prompt is no set-up: the last row says "Thinking"', () => {
    render(<EventList events={[prompt, said, { ...prompt }]} setup={setup} working stick={false} />)
    expect(screen.getAllByRole('status').map(shownText)).toEqual(['Thinking'])
  })

  test('a group of steps says when its last step was taken at the line\'s end, under the pointer only, opened or not', () => {
    const steps: SessionEvent[] = ['10:04:05', '10:04:09'].map((time, n) => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: `ls ${n}` }, at: `2026-09-25T${time}.000Z` }))
    render(<EventList events={[prompt, ...steps, said]} setup={setup} stick={false} working />)
    const time = () => (screen.getByRole('button', { name: 'Ran 2 commands' }).closest('.group\\/status') as HTMLElement).querySelector('.tabular-nums')!
    expect(time().textContent).toBe(formatClock('2026-09-25T10:04:09.000Z'))
    expect(time().className).toContain('hidden')
    expect(time().className).toContain('group-hover/status:inline')
    fireEvent.click(screen.getByRole('button', { name: 'Ran 2 commands' }))
    expect(time().className).toContain('hidden')
  })
})

// Colour carries meaning in the log (#1199): a failure is red, and a stopped agent is not, since
// stopping was asked for.
describe('EventList row colour', () => {
  test('an agent error renders in red (#1199)', () => {
    render(<EventList events={[{ kind: 'driver', event: { type: 'error', message: 'rate limited' } }]} stick={false} />)
    const row = screen.getByText('The agent reported an error')
    expect(row.className).toContain('text-danger')
  })

  test('an error the agent reported itself renders in red (#1500)', () => {
    render(<EventList events={[{ kind: 'error', headline: 'gh is not signed in' }]} stick={false} />)
    expect(screen.getByText(/gh is not signed in/).className).toContain('text-danger')
  })

  test('a failed session renders in red (#1199)', () => {
    render(<EventList events={[{ kind: 'end', ok: false, detail: 'exited 1' }]} stick={false} />)
    expect(screen.getByText('Failed — exited 1').className).toContain('text-danger')
  })

  test('a stopped session is no error: a rule says where it was stopped, when its log has no Stop of a person (#1199)', () => {
    render(<EventList events={[{ kind: 'end', ok: false, stopped: true }]} stick={false} />)
    expect(screen.getByText('Stopped')).toBeTruthy()
    expect(document.querySelector('.text-danger')).toBeNull()
  })

  test('a session waiting on its question is not a failure, and a finished one is not either: neither has an end line (#1774, #1199)', () => {
    const { unmount } = render(<EventList events={[{ kind: 'end', ok: false, waiting: true }]} stick={false} />)
    expect(screen.queryByText(/waiting for an answer|Failed/)).toBeNull()
    unmount()
    render(<EventList events={[{ kind: 'end', ok: true }]} stick={false} />)
    expect(screen.queryByText(/finished|Failed/)).toBeNull()
  })
})

// The prompt opens the log (#1170): it is emitted after `session`, so the one line the reader
// wrote used to sit under a row they did not write.
describe('EventList prompt placement', () => {
  const rowText = () => Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.textContent ?? '')

  test('the first prompt is hoisted above the session row (#1170)', () => {
    const events: SessionEvent[] = [
      { kind: 'session', driver: 'claude-code', workspace: '/repo', fake: false },
      { kind: 'driver', event: { type: 'start', prompt: 'add a search box' } },
      { kind: 'driver', event: { type: 'text', text: 'done' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(rowText()[0]).toContain('add a search box')
  })

  test('a later turn stays where it happened, in the conversation (#1170)', () => {
    const events: SessionEvent[] = [
      { kind: 'session', driver: 'claude-code', workspace: '/repo', fake: false },
      { kind: 'driver', event: { type: 'start', prompt: 'first question' } },
      { kind: 'driver', event: { type: 'text', text: 'first answer' } },
      { kind: 'driver', event: { type: 'start', prompt: 'second question' } },
    ]
    render(<EventList events={events} stick={false} />)
    const rows = rowText()
    expect(rows[0]).toContain('first question')
    // Only the first prompt moves; the second must not be dragged up with it.
    expect(rows.at(-1)).toContain('second question')
  })

  test('a log with no prompt at all is left alone (#1170)', () => {
    const events: SessionEvent[] = [
      { kind: 'session', driver: 'claude-code', workspace: '/repo', fake: false },
      { kind: 'driver', event: { type: 'text', text: 'resumed reply' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(rowText()[0]).toContain('/repo')
  })
})

// With a projectId, an open `choice` is no row (its page asks it above the message box), and a
// resolved one collapses to the AnsweredChoice ✓ card.
describe('EventList choice rows', () => {
  const gate = (id = 'gate-1'): SessionEvent => ({
    kind: 'choice',
    id,
    title: 'Start the next backlog item?',
    options: [
      { id: 'work', label: 'Work on it' },
      { id: 'stop', label: 'Stop the loop' },
    ],
    recommended: 'work',
  })
  const resolved = (id = 'gate-1'): SessionEvent => ({ kind: 'choice-resolved', id, picked: 'work', by: 'user' })

  test('a turn that ended on a question the person answered has no copy and time under what was said before it: the answer stands where the card was', async () => {
    const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Here is the plan.' } }
    const answered: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: continuationPrompt('Start the next backlog item?', 'Work on it') } }
    const first: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'Plan the next item' } }
    render(<EventList events={[first, said, gate(), answered, { kind: 'driver', event: { type: 'text', text: 'On it.' } }]} stick={false} projectId="p1" sessionId="r1" />)
    expect(screen.getByRole('group', { name: 'Your answer' }).textContent).toBe('Start the next backlog item?Work on it')
    const before = screen.getByText('Here is the plan.').closest('[data-message-id]') as HTMLElement
    expect(within(before).queryByRole('button', { name: 'Copy this message' })).toBeNull()
  })

  test('an answer just given stands where the card was, and the agent\'s own line of it lands in that same place: nothing comes at the end and goes back up', async () => {
    const first: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'Plan the next item' } }
    const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Here is the plan.' } }
    const waiting: SessionEvent = { kind: 'end', ok: false, waiting: true }
    const answer = continuationPrompt('Start the next backlog item?', 'Work on it')
    const order = () => [...document.querySelectorAll('[data-message-id]')].map(row => (row.querySelector('[aria-label="Your answer"]') ? 'answer' : (row.textContent ?? '').slice(0, 9)))
    const { rerender } = render(<EventList events={[first, said, gate(), waiting]} sending={answer} stick={false} projectId="p1" sessionId="r1" />)
    expect(screen.queryByRole('region', { name: 'Start the next backlog item?' })).toBeNull()
    expect(screen.getByRole('group', { name: 'Your answer' }).textContent).toBe('Start the next backlog item?Work on it')
    const sent = order()
    expect(sent).toEqual(['Plan the n', 'Here is t', 'answer'].map(t => t.slice(0, 9)))
    const sentRow = screen.getByRole('group', { name: 'Your answer' }).closest('[data-message-id]')!.className
    // The agent's own line of it arrives: the same box, in the same place, with the same room around it.
    rerender(<EventList events={[first, said, gate(), waiting, { kind: 'driver', event: { type: 'start', prompt: answer } }]} stick={false} projectId="p1" sessionId="r1" />)
    expect(order()).toEqual(sent)
    expect(screen.getByRole('group', { name: 'Your answer' }).closest('[data-message-id]')!.className).toBe(sentRow)
  })

  test('an open gate is its card in the flow, right under what the agent said', () => {
    const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Here is the plan.' } }
    render(<EventList events={[said, gate()]} stick={false} projectId="p1" sessionId="r1" />)
    expect(screen.getByText('Here is the plan.')).toBeTruthy()
    const rows = document.querySelectorAll('[data-message-id]')
    expect(rows).toHaveLength(2)
    expect(within(rows[1] as HTMLElement).getByRole('region', { name: 'Start the next backlog item?' })).toBeTruthy()
    expect(within(rows[1] as HTMLElement).getByRole('button', { name: /Work on it/ })).toBeTruthy()
  })

  test('with no agent to answer to, an open gate is its text', () => {
    render(<EventList events={[gate()]} stick={false} projectId="p1" />)
    expect(screen.queryByRole('region', { name: 'Start the next backlog item?' })).toBeNull()
    expect(screen.getByText(/Start the next backlog item\?/)).toBeTruthy()
  })

  test('without a projectId the row keeps the formatter text', () => {
    render(<EventList events={[gate()]} stick={false} />)
    expect(screen.queryByRole('button', { name: /Work on it/ })).toBeNull()
    expect(screen.getByText(/Start the next backlog item\?/)).toBeTruthy()
  })

  test('a resolved gate collapses to a ✓ line and hides its "chose" row', () => {
    render(<EventList events={[gate(), resolved()]} stick={false} projectId="p1" />)
    const line = screen.getByRole('button', { name: /Start the next backlog item\?/ })
    expect(line.getAttribute('aria-expanded')).toBe('false')
    // The card says it better than the "✓ chose" formatter line, which is hidden with it there.
    expect(screen.queryByText(/chose/)).toBeNull()
    // And the gate is no longer answerable.
    expect(screen.queryByRole('region', { name: 'Start the next backlog item?' })).toBeNull()
  })

  test("a person's pick is a bubble on the right, with no time beside it; one a headless session made itself stays an outlined card on the left", () => {
    const card = () => screen.getByRole('button', { name: /Start the next backlog item\?/ }).parentElement!
    const at = '2026-11-21T19:14:00.000Z'
    const { rerender } = render(<EventList events={[{ ...gate(), at }, resolved()]} stick={false} projectId="p1" />)
    expect(card().className).toContain('bg-(--sent)')
    expect(card().className).toContain('self-end')
    expect(card().closest('[data-message-id]')!.children).toHaveLength(1)
    rerender(<EventList events={[{ ...gate(), at }, { kind: 'choice-resolved', id: 'gate-1', picked: 'work', by: 'auto' }]} stick={false} projectId="p1" />)
    expect(card().className).toContain('border-border')
    expect(card().className).not.toContain('self-end')
  })

  test('the collapsed line expands to what was picked', () => {
    render(<EventList events={[gate(), resolved()]} stick={false} projectId="p1" />)
    fireEvent.click(screen.getByRole('button', { name: /Start the next backlog item\?/ }))
    expect(screen.getByText('Work on it')).toBeTruthy()
    expect(screen.getByText('Stop the loop')).toBeTruthy()
  })

  test('a gate closed by end without an answer stays text — its audience is gone (#1359)', () => {
    render(
      <EventList events={[gate(), { kind: 'end', ok: false, stopped: true }]} stick={false} projectId="p1" />,
    )
    expect(screen.queryByRole('button', { name: /Work on it/ })).toBeNull()
    expect(screen.getByText(/Start the next backlog item\?/)).toBeTruthy()
  })

  test('a session that ended waiting on its question asks it in its card; once the agent went on with no recorded pick, the question is its text (#1774)', () => {
    const waiting: SessionEvent = { kind: 'end', ok: false, waiting: true }
    const { rerender } = render(<EventList events={[gate(), waiting]} stick={false} projectId="p1" sessionId="r1" />)
    expect(screen.getByRole('region', { name: 'Start the next backlog item?' })).toBeTruthy()
    expect(screen.queryByText(/\? Start the next backlog item\?/)).toBeNull()
    // The person's own message resumed the session: no pick was recorded, so the question stays as text.
    const next: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'On it.' } }
    rerender(<EventList events={[gate(), waiting, next]} stick={false} projectId="p1" sessionId="r1" />)
    expect(screen.queryByRole('region', { name: 'Start the next backlog item?' })).toBeNull()
    expect(screen.getByText(/Start the next backlog item\?/)).toBeTruthy()
  })

  test('of a re-fired gate only the latest firing is the open question: the earlier one keeps its text', () => {
    render(<EventList events={[gate(), gate()]} stick={false} projectId="p1" sessionId="r1" />)
    // The earlier firing as text, the latest as the one card.
    expect(screen.getAllByText(/\? Start the next backlog item\?/)).toHaveLength(1)
    expect(screen.getAllByRole('region', { name: 'Start the next backlog item?' })).toHaveLength(1)
  })
})

// The background wash (#1508): a tint across the whole line for the rows the eye hunts for —
// failures, the clean landing — while the bulk of the log stays plain.
describe('EventList row wash (#1508)', () => {
  test("the reader's own turn gets no wash and no blue: its grey box marks it", () => {
    const { container } = render(
      <EventList events={[{ kind: 'driver', event: { type: 'start', prompt: 'add a search box' } }]} stick={false} />,
    )
    expect(container.querySelector('[class*="bg-info"], [class*="text-info"]')).toBeNull()
  })

  test('an agent-reported error gets the red wash too (#1500)', () => {
    const { container } = render(<EventList events={[{ kind: 'error', headline: 'push rejected' }]} stick={false} />)
    expect(container.querySelector('[class*="bg-danger/10"]')).toBeTruthy()
  })

  test('a failure gets the red wash', () => {
    const { container } = render(<EventList events={[{ kind: 'end', ok: false, detail: 'exited 1' }]} stick={false} />)
    expect(container.querySelector('[class*="bg-danger/10"]')).toBeTruthy()
  })

  test('a stopped end gets no wash', () => {
    const { container: stopped } = render(<EventList events={[{ kind: 'end', ok: false, stopped: true }]} stick={false} />)
    expect(stopped.querySelector('[class*="bg-info"], [class*="bg-danger"], [class*="bg-success"]')).toBeNull()
  })

  test("an agent reply stays plain canvas — the log's bulk must not shout", () => {
    const { container } = render(
      <EventList events={[{ kind: 'driver', event: { type: 'text', text: 'working on it' } }]} stick={false} />,
    )
    expect(container.querySelector('[class*="bg-info"], [class*="bg-danger"], [class*="bg-success"]')).toBeNull()
  })
})

// A screen line (a command the agent ran showing something, e.g. its browser): the newest open one
// is live, and its line opens the pane that shows the screen; an older one, or one after the session
// ended with nothing keeping it, is a line of text; an `ended` line is hidden, and so is a line
// that keeps a screen past its session. Every one of them is one line. No screen is in the chat.
describe('EventList screen rows', () => {
  const at = (n: number) => `http://127.0.0.1:${n}/?t=x`
  const opens = () => screen.queryAllByRole('button', { name: /^browser/ }).map(row => row.textContent)
  const show = (events: SessionEvent[]) => {
    const onOpenScreen = vi.fn()
    render(<EventList events={events} stick={false} onOpenScreen={onOpenScreen} />)
    return onOpenScreen
  }

  test('the newest screen at an address is live: its line opens the screen; the one before it is text', () => {
    const onOpenScreen = show([
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/' },
      { kind: 'driver', event: { type: 'text', text: 'looking' } },
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/b' },
    ])
    expect(opens()).toEqual(['browser · http://localhost:3000/b'])
    expect(screen.getByText('browser · http://localhost:3000/')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'browser · http://localhost:3000/b' }))
    expect(onOpenScreen).toHaveBeenCalledTimes(1)
    expect(document.querySelector('iframe')).toBeNull()
  })

  test('an ended screen is gone: its line opens nothing, and its ended line is hidden', () => {
    show([
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/' },
      { kind: 'screen', url: at(1), label: 'browser · closed', ended: true },
    ])
    expect(opens()).toEqual([])
    expect(screen.queryByText('browser · closed')).toBeNull()
    expect(screen.getByText('browser · http://localhost:3000/')).toBeTruthy()
  })

  test('the session ending ends a screen, unless the browser said it stays past it', () => {
    show([
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/' },
      { kind: 'end', ok: true },
    ])
    expect(opens()).toEqual([])
    cleanup()
    // The browser outlives its session: it says until when, and that line is no row of its own.
    const until = new Date(Date.now() + 60_000).toISOString()
    show([
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/' },
      { kind: 'end', ok: true },
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/', until },
    ])
    expect(opens()).toEqual(['browser · http://localhost:3000/'])
  })

  test('a session waiting on an answer keeps its screen live', () => {
    show([
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/' },
      { kind: 'end', ok: true, waiting: true },
    ])
    expect(opens()).toEqual(['browser · http://localhost:3000/'])
  })

  test('with no tab that shows a screen, a live screen is a line of text', () => {
    render(<EventList events={[{ kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/' }]} stick={false} />)
    expect(opens()).toEqual([])
    expect(screen.getByText('browser · http://localhost:3000/')).toBeTruthy()
  })

  test("a screen's row is one line, however long what it says is", () => {
    const long = `browser · ${'a/'.repeat(200)}`
    show([{ kind: 'screen', url: at(1), label: long }])
    const row = screen.getByRole('button', { name: long }).firstElementChild!
    expect(row.className).toContain('truncate')
    expect(row.className).not.toContain('whitespace-pre-wrap')
  })
})

// A session's subagents in its chat, the ones its agent provider started: a row where each was started,
// read off the log's `subagent` events, and the call and steps of each no row of the session's.
describe('EventList subagent rows', () => {
  const time = (at: string) => `2026-10-01T10:${at}.000Z`
  /** A subagent the agent provider starts at `at`: the `Agent` call and the subagent's first event. */
  const started = (id: string, name: string, at: string, more: { model?: string } = {}): SessionEvent[] => [
    { kind: 'driver', event: { type: 'action', label: 'Agent', detail: name, id }, at: time(at) },
    { kind: 'driver', event: { type: 'subagent', id, status: 'working', name, ...more }, at: time(at) },
  ]
  /** How it ended, at `at`. */
  const ended = (id: string, name: string, at: string, status: 'ended' | 'failed' = 'ended'): SessionEvent => ({ kind: 'driver', event: { type: 'subagent', id, status, name }, at: time(at) })
  const events: SessionEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'split the work' }, at: time('00:00') },
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'git status', id: 'b1' }, at: time('00:59') },
    ...started('toolu_v', 'Validate the form', '01:00', { model: 'claude-sonnet-5-5' }),
    { kind: 'driver', event: { type: 'text', text: 'I started one subagent.' }, at: time('01:05') },
  ]

  test('a working subagent has a row where it was started, saying its task, its model, the tool it is on and how many calls it made', () => {
    const steps: SessionEvent[] = ['01:01', '01:02', '01:03'].map((at, n) => ({ kind: 'driver', event: { type: 'action', label: 'Edit', detail: 'login.ts', id: `e${n}`, subagent: 'toolu_v' }, at: time(at) }))
    const { container } = render(<EventList events={[...events.slice(0, 4), ...steps, ...events.slice(4)]} working stick={false} />)
    expect(screen.getByText('Validate the form')).toBeTruthy()
    expect(screen.getByText('claude-sonnet-5-5')).toBeTruthy()
    expect(screen.getByText('3 calls').parentElement!.textContent).toBe('Edit·3 calls')
    // Between the step before it and what the agent said next.
    const text = container.textContent ?? ''
    expect(text.indexOf('git status')).toBeLessThan(text.indexOf('Validate the form'))
    expect(text.indexOf('Validate the form')).toBeLessThan(text.indexOf('I started one subagent.'))
  })

  test('the row of an ended subagent says how it ended and how long it took, and a click opens the subagent', () => {
    const opened: string[] = []
    render(<EventList events={[...events, ended('toolu_v', 'Validate the form', '03:10', 'failed')]} onOpenSubagent={key => opened.push(key)} stick={false} />)
    expect(screen.getByText('failed')).toBeTruthy()
    expect(screen.getByText('2m 10s')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open the subagent: Validate the form' }))
    expect(opened).toEqual(['call:toolu_v'])
  })

  test('the subagents started with nothing said between them are one line where the first was started, saying what came of them, opening to a row each; words part them', () => {
    const later: SessionEvent[] = [
      ...events.slice(0, 4),
      ...started('toolu_d', 'Write the docs', '01:02'),
      events[4]!,
      // Started after the agent said something: a group of its own, after those words.
      ...started('toolu_t', 'Write the tests', '01:35'),
      { kind: 'driver', event: { type: 'text', text: 'And a second one.' }, at: time('01:40') },
      ended('toolu_t', 'Write the tests', '01:45'),
      ended('toolu_v', 'Validate the form', '01:50'),
      { kind: 'driver', event: { type: 'start', prompt: 'go on' }, at: time('02:00') },
      ended('toolu_d', 'Write the docs', '02:07'),
      // Started in the next turn: a group of its own.
      ...started('toolu_f', 'Fix the typo', '03:00'),
      ended('toolu_f', 'Fix the typo', '04:00'),
      { kind: 'driver', event: { type: 'text', text: 'Landed it.' }, at: time('05:00') },
    ]
    const { container } = render(<EventList events={later} stick={false} />)
    // The first turn is over: its work is behind its line.
    fireEvent.click(screen.getAllByRole('button', { name: /^Worked/ })[0]!)
    fireEvent.click(screen.getByRole('button', { name: '2 subagents' }))
    expect(screen.getByText('50s')).toBeTruthy()
    const text = container.textContent ?? ''
    // Both where the first was started, ahead of what the agent said after them.
    expect(text.indexOf('2 subagents')).toBeLessThan(text.indexOf('Validate the form'))
    expect(text.indexOf('Write the docs')).toBeLessThan(text.indexOf('I started one subagent.'))
    expect(text.indexOf('Write the tests')).toBeGreaterThan(text.indexOf('I started one subagent.'))
    expect(text.indexOf('Landed it.')).toBeGreaterThan(text.indexOf('Fix the typo'))
    // A subagent alone is its own row, with no line over it.
    expect(screen.queryByText('1 subagent')).toBeNull()
  })

  test('a subagent started after the last line is the last row', () => {
    const { container } = render(<EventList events={[...events, ...started('toolu_l', 'Late task', '09:00')]} working stick={false} />)
    const text = container.textContent ?? ''
    expect(text.indexOf('I started one subagent.')).toBeLessThan(text.indexOf('Late task'))
  })

  // What an agent provider's own `Agent` call says in the log, beside the call's own row.
  const agentCall: SessionEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'look around' }, at: '2026-10-01T10:00:00.000Z' },
    { kind: 'driver', event: { type: 'action', label: 'Agent', detail: 'Map the pages', id: 'toolu_a' }, at: '2026-10-01T10:00:10.000Z' },
    { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Map the pages', role: 'Explore', prompt: 'Read how the pages are served.' }, at: '2026-10-01T10:00:10.000Z' },
    { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Map the pages', role: 'Explore', prompt: 'Read how the pages are served.', model: 'claude-haiku-5-5' }, at: '2026-10-01T10:00:11.000Z' },
    { kind: 'driver', event: { type: 'action', label: 'Read', detail: 'server.ts', id: 'toolu_b', subagent: 'toolu_a' }, at: '2026-10-01T10:00:12.000Z' },
    { kind: 'driver', event: { type: 'output', id: 'toolu_b', text: 'export…', subagent: 'toolu_a' }, at: '2026-10-01T10:00:13.000Z' },
    { kind: 'driver', event: { type: 'text', text: 'The pages are served by server.ts.', subagent: 'toolu_a' }, at: '2026-10-01T10:00:20.000Z' },
  ]
  const callEnded: SessionEvent[] = [
    { kind: 'driver', event: { type: 'output', id: 'toolu_a', text: 'The pages are served by server.ts.' }, at: '2026-10-01T10:00:41.000Z' },
    { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'ended', name: 'Map the pages', role: 'Explore', prompt: 'Read how the pages are served.', model: 'claude-haiku-5-5' }, at: '2026-10-01T10:00:41.000Z' },
    { kind: 'driver', event: { type: 'text', text: 'It found the server.' }, at: '2026-10-01T10:00:45.000Z' },
  ]

  test("a subagent of the agent provider's own is one row, and its call and what it did are no rows of the session's", () => {
    const opened: string[] = []
    const { container } = render(<EventList events={agentCall} working onOpenSubagent={key => opened.push(key)} stick={false} />)
    expect(screen.getByText('Map the pages')).toBeTruthy()
    expect(screen.getByText('claude-haiku-5-5')).toBeTruthy()
    expect(screen.getByText('1 call').parentElement!.textContent).toBe('Read·1 call')
    // Nothing of the subagent's in the session's own rows: not the call, not its steps, not its words.
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/server\.ts|Agent/)
    fireEvent.click(screen.getByRole('button', { name: 'Open the subagent: Map the pages' }))
    expect(opened).toEqual(['call:toolu_a'])
  })

  test("a subagent of the agent provider's own that ended is its row, with what it sent under its name and no row for the message; one the session left working is stopped", () => {
    const { rerender } = render(<EventList events={[...agentCall, ...callEnded]} stick={false} />)
    expect(screen.getByText('It found the server.')).toBeTruthy()
    const card = screen.getByRole('button', { name: 'Open the subagent: Map the pages' })
    expect(card.textContent).toContain('The pages are served by server.ts.')
    expect(screen.getByText('31s')).toBeTruthy()
    expect(screen.queryByText('done')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Message from subagent' })).toBeNull()
    rerender(<EventList events={agentCall} working={false} stick={false} />)
    expect(screen.getByText('stopped')).toBeTruthy()
  })

  test('a call that concerns two agents is two rows, and the call itself is no row', () => {
    const codex: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'split it' }, at: '2026-10-01T10:00:00.000Z' },
      { kind: 'driver', event: { type: 'action', label: 'collabAgentToolCall', id: 'item_1' }, at: '2026-10-01T10:00:10.000Z' },
      { kind: 'driver', event: { type: 'subagent', id: 'item_1:t1', call: 'item_1', status: 'working', name: 'Ada', role: 'worker' }, at: '2026-10-01T10:00:10.000Z' },
      { kind: 'driver', event: { type: 'subagent', id: 'item_1:t2', call: 'item_1', status: 'working', name: 'Brin', role: 'worker' }, at: '2026-10-01T10:00:10.000Z' },
      { kind: 'driver', event: { type: 'output', id: 'item_1', text: '' }, at: '2026-10-01T10:00:11.000Z' },
    ]
    const { container } = render(<EventList events={codex} working stick={false} />)
    // The line counts them, and opens to a row each.
    fireEvent.click(screen.getByRole('button', { name: '2 subagents' }))
    expect(screen.getByRole('button', { name: 'Open the subagent: Ada' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open the subagent: Brin' })).toBeTruthy()
    expect(container.textContent).not.toMatch(/collabAgentToolCall/)
  })

  // Session ticket-platform/2026-12-08T02-03-11-044Z: a command, a subagent, then two commands. The
  // two after it were folded into the line before it, "Ran 3 commands", the subagent under them.
  const at = (second: number): string => `2026-12-08T02:03:${String(second).padStart(2, '0')}.000Z`
  const around: SessionEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'count the files' }, at: at(0) },
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'grep -rn line .', id: 'g' }, at: at(47) },
    { kind: 'driver', event: { type: 'output', id: 'g', text: 'notes.txt:1:first line' }, at: at(47) },
    { kind: 'driver', event: { type: 'action', label: 'Agent', detail: 'Count files in temp folder', id: 'a' }, at: at(49) },
    { kind: 'driver', event: { type: 'subagent', id: 'a', status: 'working', name: 'Count files in temp folder' }, at: at(49) },
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'find . -type f', id: 'f', subagent: 'a' }, at: at(50) },
    { kind: 'driver', event: { type: 'output', id: 'f', text: './notes.txt', subagent: 'a' }, at: at(50) },
    { kind: 'driver', event: { type: 'subagent', id: 'a', status: 'ended', name: 'Count files in temp folder' }, at: at(52) },
    { kind: 'driver', event: { type: 'output', id: 'a', text: '1 file' }, at: at(52) },
  ]
  const after: SessionEvent[] = [
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'sleep 15 && echo done', id: 's' }, at: at(53) },
    { kind: 'driver', event: { type: 'output', id: 's', text: 'done' }, at: at(58) },
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'rm -rf tmp', id: 'r' }, at: at(59) },
    { kind: 'driver', event: { type: 'output', id: 'r', text: '' }, at: at(59) },
  ]
  const order = (container: HTMLElement): string[] => Array.from(container.querySelectorAll('[data-message-id]')).map(row => row.textContent ?? '')

  test('the steps keep their order around a subagent: the commands after it are a line of their own, under its row', () => {
    const { container } = render(<EventList events={[...around, ...after, { kind: 'driver', event: { type: 'text', text: 'Done.' }, at: at(59) }]} working stick={false} />)
    const rows = order(container)
    const grep = rows.findIndex(row => row.includes('grep -rn line .'))
    const subagent = rows.findIndex(row => row.includes('Count files in temp folder'))
    const commands = rows.findIndex(row => row.includes('Ran 2 commands'))
    expect([grep, subagent, commands].every(index => index > 0)).toBe(true)
    expect(grep).toBeLessThan(subagent)
    expect(subagent).toBeLessThan(commands)
    expect(screen.queryByRole('button', { name: 'Ran 3 commands' })).toBeNull()
  })

  test('two subagents with a step between them stand each where it was started', () => {
    const second: SessionEvent[] = [
      { kind: 'driver', event: { type: 'action', label: 'Agent', detail: 'Read the docs', id: 'b' }, at: at(54) },
      { kind: 'driver', event: { type: 'subagent', id: 'b', status: 'working', name: 'Read the docs' }, at: at(54) },
    ]
    const { container } = render(<EventList events={[...around, after[0]!, after[1]!, ...second]} working stick={false} />)
    const rows = order(container)
    const first = rows.findIndex(row => row.includes('Count files in temp folder'))
    const sleep = rows.findIndex(row => row.includes('sleep 15 && echo done'))
    const docs = rows.findIndex(row => row.includes('Read the docs'))
    expect(first).toBeLessThan(sleep)
    expect(sleep).toBeLessThan(docs)
  })

  test("the line under the prompt counts the whole turn: a subagent the agent waited on does not start it again", () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(at(51)))
      const { rerender } = render(<EventList events={around.slice(0, 7)} working stick={false} />)
      act(() => void vi.advanceTimersByTime(1000))
      expect(screen.getByText('Working for 52s')).toBeTruthy()
      // The subagent ended and the agent goes on: 35s became 4s in that session, counted from the subagent's end.
      vi.setSystemTime(new Date(at(55)))
      rerender(<EventList events={[...around, after[0]!]} working stick={false} />)
      act(() => void vi.advanceTimersByTime(1000))
      expect(screen.getByText('Working for 56s')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })
})

// What the session's details already count is not said again in the chat, and a turn that ended
// cleanly or on a question has no end line: only a stopped or failed end is said.
describe('EventList turn ends', () => {
  const prompt = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
  const reply = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const turnEnd = { kind: 'driver', event: { type: 'result', text: '' } } as SessionEvent
  const cost: SessionEvent = { kind: 'usage', costUsd: 0.12 }
  const end = (over: Record<string, unknown> = {}) => ({ kind: 'end', ok: true, ...over }) as SessionEvent

  test("a turn's end and the spend so far are not rows", () => {
    render(<EventList events={[prompt('go'), reply('did it'), turnEnd, cost, end()]} stick={false} />)
    expect(screen.queryByText(/turn complete/)).toBeNull()
    expect(screen.queryByText(/spend/)).toBeNull()
    expect(screen.queryByText('cost')).toBeNull()
  })

  test('a clean end is not a row: not between two turns, and not as the last line', () => {
    render(<EventList events={[prompt('go'), reply('one'), end(), prompt('more'), reply('two'), end()]} stick={false} />)
    expect(screen.queryByText(/finished/)).toBeNull()
    expect(screen.getByText('two')).toBeTruthy()
  })

  test('an end waiting on an answer is not a row, before the answer and after it', () => {
    const asked = end({ ok: false, waiting: true })
    const { unmount } = render(<EventList events={[prompt('go'), asked]} stick={false} />)
    expect(screen.queryByText(/waiting for an answer/)).toBeNull()
    unmount()
    render(<EventList events={[prompt('go'), asked, prompt('Approve'), reply('on it')]} stick={false} />)
    expect(screen.queryByText(/waiting for an answer/)).toBeNull()
  })

  test('a failed end is a row where it happened, also once the session went on, and a stopped one is its rule', () => {
    const failed = end({ ok: false, detail: 'boom' })
    const stopped = end({ ok: false, stopped: true })
    const clean = end()
    const waiting = end({ ok: false, waiting: true })
    const events = [prompt('go'), failed, prompt('again'), stopped, prompt('once more'), waiting, prompt('yes'), clean]
    expect([...quietEnds(events)]).toEqual([waiting, clean])
    render(<EventList events={events} sending="try again" stick={false} />)
    expect(screen.getByText('Failed — boom')).toBeTruthy()
    expect(screen.getByText('Stopped')).toBeTruthy()
    expect(screen.queryByText(/finished|waiting for an answer/)).toBeNull()
  })
})

describe('EventList replies a question follows', () => {
  const long = 'The plan is saved. '.repeat(10)
  const prompt: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'plan it' } }
  const reply = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const choice = { kind: 'choice', id: 'question', title: 'Start?', options: [{ id: 'a', label: 'Approve' }] } as SessionEvent

  test('the reply a question follows is the last reply before the question in its turn', () => {
    const early = reply(long + 'early')
    const asked = reply(long + 'asked')
    const later = reply(long + 'later')
    const events = [prompt, early, asked, choice, { kind: 'driver', event: { type: 'start', prompt: 'Approve' } } as SessionEvent, later, { kind: 'usage', costUsd: 0.2 } as SessionEvent]
    expect([...askedReplies(events)]).toEqual([asked])
    // A question in a later turn is not about a reply of the turn before.
    expect(askedReplies([prompt, early, { kind: 'driver', event: { type: 'start', prompt: 'go on' } } as SessionEvent, choice]).size).toBe(0)
  })
})

describe('EventList hides the block a question is written in', () => {
  const prompt: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'ask me' } }
  const reply = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const choice = { kind: 'choice', id: 'question', title: 'Which color?', options: [{ id: 'a', label: 'Blue' }] } as SessionEvent
  const block = '```await-choices\n{ "title": "Which color?", "options": [{ "label": "Blue" }] }\n```'

  test('the reply a question follows shows its words and not the block', () => {
    render(<EventList events={[prompt, reply(`Pick one, please.\n\n${block}\n`), choice]} stick={false} />)
    expect(screen.getByText('Pick one, please.')).toBeTruthy()
    expect(screen.queryByText(/"title"/)).toBeNull()
  })

  test('a reply that is only the block is no row', () => {
    render(<EventList events={[prompt, reply(block), choice]} stick={false} />)
    expect(screen.queryByText(/"title"/)).toBeNull()
    expect(screen.queryByText('agent')).toBeNull()
  })

  test('a block no question came of stays as written, once its turn is over: it is how the reader sees it did not parse', () => {
    const broken = '```await-choices\n{ "title": "Which color?", "options": [ }\n```'
    render(<EventList events={[prompt, reply(`Pick one.\n\n${broken}`), { kind: 'end', ok: true } as SessionEvent]} stick={false} />)
    expect(screen.getByText(/"title"/)).toBeTruthy()
  })

  test("the last message of a turn not over yet leaves its block out: the session says the question it asks a moment later", () => {
    const asking = reply(`Pick one.\n\n${block}`)
    render(<EventList events={[prompt, asking]} stick={false} />)
    expect(screen.getByText('Pick one.')).toBeTruthy()
    expect(screen.queryByText(/"title"/)).toBeNull()
    // Things that only count or time the turn do not end it; an empty message after it neither.
    const usage = { kind: 'usage', costUsd: 0.1 } as SessionEvent
    expect(replyBeforeEnd([prompt, asking, usage, reply(' ')])).toBe(asking)
  })

  test('a block the agent went on from, or one of a turn that is over, is no question to come', () => {
    const asking = reply(block)
    const step: SessionEvent = { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls' } }
    expect(replyBeforeEnd([prompt, asking, step])).toBeUndefined()
    expect(replyBeforeEnd([prompt, asking, { kind: 'end', ok: true } as SessionEvent])).toBeUndefined()
    // A subagent's message is not the agent's last word.
    expect(replyBeforeEnd([prompt, { kind: 'driver', event: { type: 'text', text: block, subagent: 'toolu_1' } }])).toBeUndefined()
    // Once the question came, the message is the one it follows; nor is one of a turn before.
    expect(replyBeforeEnd([prompt, asking, choice])).toBeUndefined()
    expect(replyBeforeEnd([prompt, asking, choice, { kind: 'driver', event: { type: 'start', prompt: 'Blue' } } as SessionEvent])).toBeUndefined()
  })

  test('where ask is off, no block is left out: nothing asks its question', () => {
    rendered(<EventList events={[prompt, reply(`Pick one, please.\n\n${block}\n`), choice]} stick={false} />)
    expect(screen.getByText(/"title"/)).toBeTruthy()
  })

  test('the message being written never shows the block, closed or not, and the words before it stay', () => {
    const { rerender } = render(<EventList events={[prompt]} writing={'Pick one.\n\n```await-choices\n{ "title": "Whi'} working stick={false} />)
    // Its words come in one by one: the message says them.
    expect(screen.getByText((_, el) => el?.hasAttribute('data-markdown') === true && el.textContent === 'Pick one.')).toBeTruthy()
    expect(screen.queryByText(/"title"/)).toBeNull()
    rerender(<EventList events={[prompt]} writing={'```await-choices\n{ "title": "Whi'} working stick={false} />)
    expect(screen.queryByText(/"title"/)).toBeNull()
  })
})

// The scroller brings its anchor to the top; only the newest prompt may be one.
describe('EventList scroll anchor', () => {
  const prompt = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
  const reply = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const anchors = (container: HTMLElement) => [...container.querySelectorAll('[data-scroll-anchor="true"]')].map(el => el.textContent)

  test('no row is the anchor: a message sent lands under the last answer, sliding in, and the page is not lifted to it', () => {
    const events = [prompt('first'), reply('one'), { kind: 'end', ok: true } as SessionEvent, prompt('second'), reply('two')]
    const { container, rerender } = render(<EventList events={events} stick={false} />)
    expect(anchors(container)).toEqual([])
    rerender(<EventList events={events} sending="third" stick={false} />)
    expect(anchors(container)).toEqual([])
    const mine = screen.getAllByLabelText('Your message')
    expect(mine.at(-1)!.textContent).toBe('third')
    expect(mine.at(-1)!.closest('.group\\/prompt')!.className).toContain('bubble-in')
    // A message already in the log does not slide in again.
    expect(mine[0]!.closest('.group\\/prompt')!.className).not.toContain('bubble-in')
  })

  test('a row keeps its identity when a row above it stops being shown', () => {
    const events = [prompt('first'), reply('one'), { kind: 'end', ok: true } as SessionEvent]
    const { container, rerender } = render(<EventList events={events} stick={false} />)
    const ids = () => [...container.querySelectorAll('[data-message-id]')].map(el => el.getAttribute('data-message-id'))
    expect(ids()).toEqual(['turn:1', '1'])
    // The session goes on: the new rows are known by their own place in the log, past the end's.
    rerender(<EventList events={[...events, prompt('second'), reply('two')]} stick={false} />)
    expect(ids()).toEqual(['turn:1', '1', 'turn:2', '4'])
  })

  test('the live line keeps its place when it has nothing to say: nothing under it moves when the turn ends', () => {
    const events = [prompt('first'), reply('one')]
    const { rerender } = render(<EventList events={events} working stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeTruthy()
    rerender(<EventList events={[...events, { kind: 'end', ok: true } as SessionEvent]} stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeNull()
  })

  test('a main agent blocked on its subagents has no live line; once one ended and it thinks again, the line is back, saying the thought', () => {
    const ev = (event: Extract<SessionEvent, { kind: 'driver' }>['event'], at: string): SessionEvent => ({ kind: 'driver', event, at: `2026-10-01T10:${at}.000Z` })
    const events = [
      ev({ type: 'start', prompt: 'two subagents' }, '00:00'),
      ev({ type: 'text', text: "I'll start both." }, '00:02'),
      ev({ type: 'action', label: 'Agent', id: 'a' }, '00:03'),
      ev({ type: 'subagent', id: 'a', status: 'working', name: 'Summarize README' }, '00:03'),
    ]
    const { rerender } = render(<EventList events={events} working stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeNull()
    const woke = [...events, ev({ type: 'subagent', id: 'a', status: 'ended' }, '00:10'), ev({ type: 'output', id: 'a', text: 'Two lines.' }, '00:10'), ev({ type: 'thought', text: 'Both are back.' }, '00:11')]
    rerender(<EventList events={woke} working stick={false} />)
    expect(shownText(screen.getByTestId('live-line').querySelector('[role="status"]')!)).toBe('Both are back.')
  })
})

// What the chat says in place of the line that was above the message box.
describe('EventList queued messages', () => {
  const ids = () => Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.getAttribute('data-message-id'))
  const prompt: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
  const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Hello.' } }

  test('a message the working agent has not read yet is the last row: my box, with Send now under it, and on hover Cancel and edit', () => {
    const onSendNow = vi.fn()
    const onEdit = vi.fn()
    render(<EventList events={[prompt, said]} working queued={[{ id: 'm1', text: 'and then this', onSendNow, onEdit }]} stick={false} />)
    expect(ids()).toEqual(['turn:1', '1', 'queued-m1'])
    const box = screen.getByLabelText('Your message, waiting')
    expect(box.textContent).toBe('and then this')
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    expect(onSendNow).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel and edit message' }))
    expect(onEdit).toHaveBeenCalledTimes(1)
    // A message that was read says neither.
    const read = screen.getByLabelText('Your message')
    expect(within(read.parentElement!).queryByText(/Send now|Queued/)).toBeNull()
  })

  test('while OpenAgent is not answering, a waiting message can be neither sent now nor taken back', async () => {
    const { OpenAgentDownContext } = await import('../../../../ui/dashboard/lib/use-openagent-health.js')
    render(
      <OpenAgentDownContext.Provider value>
        <EventList events={[prompt, said]} working queued={[{ id: 'm1', text: 'and then this', onSendNow: vi.fn(), onEdit: vi.fn() }]} stick={false} />
      </OpenAgentDownContext.Provider>,
    )
    expect((screen.getByRole('button', { name: 'Send now' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Cancel and edit message' }) as HTMLButtonElement).disabled).toBe(true)
  })

  test("its line is under the bubble, at its right, as a sent message's time and copy are: when it is read, Send now, the copy, Cancel and edit; nothing to the bubble's left", () => {
    render(<EventList events={[prompt, said]} working queued={[{ id: 'm1', text: 'and then this', onSendNow: vi.fn(), onEdit: vi.fn() }]} stick={false} />)
    const box = screen.getByLabelText('Your message, waiting')
    const line = screen.getByRole('group', { name: 'Waiting message' })
    expect(box.parentElement).toBe(line.parentElement)
    expect(box.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(box.previousElementSibling).toBeNull()
    expect(line.className).toContain('justify-end')
    const parts = Array.from(line.querySelectorAll('span, button')).filter(el => el.tagName === 'BUTTON' || el.children.length === 0)
    expect(parts.map(el => el.getAttribute('aria-label') ?? el.textContent)).toEqual(["Read at the agent's next step", 'Send now', 'Copy this message', 'Cancel and edit message'])
  })

  test('several waiting messages are each a row, in the order sent; none waiting, none drawn', () => {
    const { rerender } = render(<EventList events={[prompt]} working queued={[{ id: 'a', text: 'one' }, { id: 'b', text: 'two' }]} stick={false} />)
    expect(screen.getAllByLabelText('Your message, waiting').map(n => n.textContent)).toEqual(['one', 'two'])
    rerender(<EventList events={[prompt]} working stick={false} />)
    expect(screen.queryByLabelText('Your message, waiting')).toBeNull()
  })

  test('a waiting message is a bubble as a sent one is, under the live line; a long one is cut, and opens to the whole of it on a press', () => {
    const long = Array.from({ length: 12 }, (_, at) => `- step ${at + 1} of the seat map on a phone`).join('\n')
    render(<EventList events={[prompt, said]} working queued={[{ id: 'a', text: 'Also:\n\n- pinch to zoom' }, { id: 'b', text: long }]} stick={false} />)
    const [short, tall] = screen.getAllByLabelText('Your message, waiting')
    expect(short!.textContent).toContain('pinch to zoom')
    expect(within(short!).queryByRole('button', { name: 'Show more' })).toBeNull()
    // The live line comes before them all.
    const order = [...document.querySelectorAll('[data-testid="live-line"], [aria-label="Your message, waiting"]')]
    expect(order[0]!.getAttribute('data-testid')).toBe('live-line')
    fireEvent.click(within(tall!).getByRole('button', { name: 'Show more' }))
    expect(within(tall!).getByRole('button', { name: 'Show less' })).toBeTruthy()
    expect(tall!.textContent).toContain('step 12')
  })

  test('while the agent works, its next output glides the chat up, from the frame after it opened at its place; an ended chat does not glide', async () => {
    const { rerender } = render(<EventList events={[prompt, said]} working stick />)
    const viewport = () => screen.getByRole('region', { name: 'Agent output' })
    // Opened at its place at once: no glide through the history.
    expect(viewport().className.split(' ')).not.toContain('motion-safe:scroll-smooth')
    await waitFor(() => expect(viewport().className.split(' ')).toContain('motion-safe:scroll-smooth'))
    rerender(<EventList events={[prompt, said, { kind: 'end', ok: true }]} stick />)
    await waitFor(() => expect(viewport().className.split(' ')).not.toContain('motion-safe:scroll-smooth'))
  })

  test('a message the agent read as it worked is my message where it landed, between its steps', () => {
    const events: SessionEvent[] = [
      prompt,
      { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'sleep 3', id: 'c1' } },
      { kind: 'driver', event: { type: 'steered', text: 'Also the README.', id: 'm1' } },
      { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'echo hi', id: 'c2' } },
      said,
    ]
    render(<EventList events={events} stick={false} />)
    const mine = screen.getAllByLabelText('Your message').map(n => n.textContent)
    expect(mine).toEqual(['go', 'Also the README.'])
    // The steps on either side of it are two lines, not one.
    const order = Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.textContent ?? '')
    const at = order.findIndex(text => text.includes('Also the README.'))
    expect(at).toBeGreaterThan(1)
    expect(order.slice(at + 1).some(text => /Ran|echo/.test(text))).toBe(true)
  })
})

// A finished turn is its line and its answer, as T3 Code folds one.
describe('EventList finished turns', () => {
  const at = (seconds: number): string => new Date(Date.UTC(2026, 0, 1, 10, 0, seconds)).toISOString()
  const prompt = (text: string, seconds: number): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text }, at: at(seconds) })
  const ran = (id: string, seconds: number): SessionEvent => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: `echo ${id}`, id }, at: at(seconds) })
  const said = (text: string, seconds: number): SessionEvent => ({ kind: 'driver', event: { type: 'text', text }, at: at(seconds) })
  const settled = (seconds: number): SessionEvent => ({ kind: 'driver', event: { type: 'result', text: '' }, at: at(seconds) })
  const turn = [prompt('go', 0), said('Looking at it.', 5), ran('one', 10), said('Half way.', 60), ran('two', 70), said('All done.', 130), settled(131)]

  test('the turn OpenAgent went on with after a restart says "Continued for", under the card of its stop', () => {
    const events: SessionEvent[] = [
      ...turn.slice(0, 3),
      { kind: 'end', ok: false, paused: true, by: { openagent: 'restart' }, at: at(12) },
      { kind: 'driver', event: { type: 'start', prompt: restartedPrompt([]) }, at: at(20) },
      ran('three', 21),
      said('Back at it, done.', 23),
      settled(23),
    ]
    render(<EventList events={events} stick={false} />)
    expect(screen.getByRole('button', { name: 'Continued for 3s' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Worked for/ })).toBeNull()
    // The part the stop cut is shown whole, as one a person stopped is.
    expect(screen.getByText('Looking at it.')).toBeTruthy()
    const text = document.body.textContent ?? ''
    expect(text.indexOf('The session was paused for 8s, then continued by itself.')).toBeLessThan(text.indexOf('Continued for 3s'))
  })

  test("a turn a module says was answered in its own place (`chat.message`'s `answered`) has its last words behind its line too, the module's cards under the line; any other turn has its answer as ever", () => {
    const comment = 'Ana commented on the design "Cart" (2026-12-11_cart):\n\n> Bolder'
    const answer = (seconds: number): SessionEvent => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'designs answer 2026-12-11_cart c1 < answer.md', id: `answer-${seconds}` }, at: at(seconds) })
    const events: SessionEvent[] = [
      prompt(comment, 0),
      ran('one', 5),
      answer(8),
      { kind: 'driver', event: { type: 'output', id: 'answer-8', text: '' }, at: at(9) },
      said('The total is bolder now.', 10),
      settled(11),
      // A turn the person asked for in the chat itself: answered in the chat.
      prompt('and the header?', 20),
      ran('two', 25),
      said('The header is next.', 30),
      settled(31),
      // A comment the agent did not answer in its thread: what it said in the chat is all there is.
      prompt(comment, 40),
      ran('three', 45),
      said('I could not find that board.', 50),
      settled(51),
    ]
    const Row = () => <p>Asked in Cart</p>
    const Card = ({ calls }: UiCallProps) => <p>Card of {calls.length} calls</p>
    const sent = (text: string) => text.startsWith('Ana commented on the design')
    const modules = mountedOf({
      views: {
        'chat.message': [{ place: 'chat.message', id: 'designs', sent, answered: (_text, calls) => calls.some(call => call.command.startsWith('designs answer')), View: Row, package: '@openagt/designs', projects: ['p1'] }],
        'chat.call': [{ place: 'chat.call', id: 'designs', View: Card, package: '@openagt/designs', projects: ['p1'] }],
      },
    })
    rendered(
      <ModulesContext.Provider value={modules}>
        <CallSession.Provider value={{ projectId: 'p1', sessionId: 'session-1', working: false }}>
          <EventList events={events} stick={false} projectId="p1" />
        </CallSession.Provider>
      </ModulesContext.Provider>,
    )
    expect(screen.getAllByText('Asked in Cart')).toHaveLength(2)
    expect(screen.queryByText('The total is bolder now.'), 'said in the thread already').toBeNull()
    expect(screen.getByText('The header is next.')).toBeTruthy()
    expect(screen.getByText('I could not find that board.')).toBeTruthy()
    // What the turn made stays in sight, under its line; its words are one click away, never gone.
    const lines = screen.getAllByRole('button', { name: /^Worked for/ })
    expect(lines[0]!.closest('[data-message-id]')!.textContent).toContain('Card of 1 calls')
    fireEvent.click(lines[0]!)
    expect(screen.getByText('The total is bolder now.')).toBeTruthy()
  })

  test('a turn is judged answered in its own place by its commands whole, as the page is sent them: one too long for its one line, which is cut before the words that answer', () => {
    const comment = 'Ana commented on the design "Wayword" (2026-12-13_language-app-landing):\n\n> Make this headline shorter'
    const whole = `cd /home/openagent/projects/openagent/.branches/agent-language-app-landing && printf '%s\\n' 'The headline is now "Ten minutes a day.", on the phone page too. "A new language" moved up into the small line above it so the page still says what the app teaches.' | designs answer 2026-12-13_language-app-landing cmxl8xa3x011a | jq -c .ok && rm -rf $TMPDIR/wayword && branches status | jq -c '{clean}'`
    const detail = `${whole.slice(0, 199)}…`
    expect(detail).not.toContain('designs answer')
    // The session's log, then what the page is sent of it.
    const log: SessionEvent[] = [
      prompt(comment, 0),
      ran('one', 5),
      { kind: 'driver', event: { type: 'action', label: 'Bash', detail, whole, summary: 'Answer the comment and clean up scratch', id: 'answer' }, at: at(8) },
      { kind: 'driver', event: { type: 'output', id: 'answer', text: 'true\n{"clean":true}' }, at: at(9) },
      said('The headline now reads "Ten minutes a day."', 10),
      { kind: 'driver', event: { type: 'result', text: 'The headline now reads "Ten minutes a day."' }, at: at(11) },
    ]
    const { events } = windowOf(log, 0)
    const Row = () => <p>Asked in Wayword</p>
    const sent = (text: string) => text.startsWith('Ana commented on the design')
    const answered = (_text: string, calls: readonly { command: string }[]) => calls.some(call => /\sdesigns answer 2026-12-13_language-app-landing cmxl8xa3x011a\s/.test(call.command))
    const modules = mountedOf({ views: { 'chat.message': [{ place: 'chat.message', id: 'designs', sent, answered, View: Row, package: '@openagt/designs', projects: ['p1'] }] } })
    rendered(
      <ModulesContext.Provider value={modules}>
        <CallSession.Provider value={{ projectId: 'p1', sessionId: 'session-1', working: false }}>
          <EventList events={events} stick={false} projectId="p1" />
        </CallSession.Provider>
      </ModulesContext.Provider>,
    )
    expect(screen.getByText('Asked in Wayword')).toBeTruthy()
    expect(screen.queryByText('The headline now reads "Ten minutes a day."'), 'said in the thread already').toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Worked for/ }))
    expect(screen.getByText('The headline now reads "Ten minutes a day."')).toBeTruthy()
  })

  test('its steps and what the agent wrote on the way are behind one line, which says how long it worked and opens them', () => {
    render(<EventList events={turn} stick={false} />)
    expect(screen.getByText('All done.')).toBeTruthy()
    expect(screen.queryByText('Half way.')).toBeNull()
    expect(screen.queryByRole('button', { name: /echo one/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Worked for 2m 11s' }))
    expect(screen.getByText('Looking at it.')).toBeTruthy()
    expect(screen.getByText('Half way.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /echo one/ })).toBeTruthy()
    // The line closes it again.
    fireEvent.click(screen.getByRole('button', { name: 'Worked for 2m 11s' }))
    expect(screen.queryByText('Half way.')).toBeNull()
  })

  test("the images its steps read or made are the agent's own: not at its line, nor under their row, but in their step once it is opened", () => {
    const chart = `${'c'.repeat(64)}.png`
    const made: SessionEvent = { kind: 'driver', event: { type: 'output', id: 'one', text: 'done', images: [{ name: chart, path: 'chart.png' }] }, at: at(11) }
    render(<EventList events={[...turn.slice(0, 3), made, ...turn.slice(3)]} stick={false} />)
    expect(screen.queryByRole('button', { name: 'Open chart.png' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Worked for 2m 11s' }))
    expect(screen.queryByRole('button', { name: 'Open chart.png' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /echo one/ }))
    const under = screen.getByRole('list', { name: 'Images' })
    expect(within(under).getByRole('button', { name: 'Open chart.png' }).closest('li')!.className).toContain('max-w-[min(230px,100%)]')
    expect(screen.getAllByRole('button', { name: 'Open chart.png' })).toHaveLength(1)
  })

  test('a picture of its steps someone has open stays open when the turn ends and its steps fold behind its line', async () => {
    const chart = `${'c'.repeat(64)}.png`
    const made: SessionEvent = { kind: 'driver', event: { type: 'output', id: 'one', text: 'done', images: [{ name: chart, path: 'chart.png' }] }, at: at(11) }
    const events = [...turn.slice(0, 3), made, ...turn.slice(3, 6)]
    const { rerender } = render(<EventList events={events} working stick={false} />)
    fireEvent.click(screen.getByRole('button', { name: /echo one/ }))
    fireEvent.click(within(screen.getByRole('list', { name: 'Images' })).getByRole('button', { name: 'Open chart.png' }))
    expect((await screen.findByRole('dialog', { name: 'Image' })).querySelector('img')!.getAttribute('src')).toBe(`/_images/${chart}`)
    rerender(<EventList events={[...events, settled(131)]} stick={false} />)
    // The steps are behind the line now (the page under the picture is hidden from a screen reader), the picture still over the page.
    expect(screen.getByRole('button', { name: 'Worked for 2m 11s', hidden: true })).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Images', hidden: true })).toBeNull()
    const large = screen.getByRole('dialog', { name: 'Image' })
    expect(large.querySelector('img')!.getAttribute('src')).toBe(`/_images/${chart}`)
    // Its close still closes it.
    fireEvent.click(within(large).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Image' })).toBeNull())
  })

  test('where the agent used its browser is behind the line with its other steps; in a turn still going on it stays shown', () => {
    const looked = (seconds: number): SessionEvent => ({ kind: 'screen', url: 'http://127.0.0.1:1/?t=x', label: `browser · localhost:3000/${seconds}`, at: at(seconds) })
    const browsing = [prompt('go', 0), said('Looking at it.', 5), looked(20), ran('one', 30), looked(40), said('All done.', 130)]
    render(<EventList events={[...browsing, settled(131)]} stick={false} />)
    expect(screen.queryByText(/^browser ·/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Worked for 2m 11s' }))
    expect(screen.getAllByText(/^browser ·/).map(row => row.textContent)).toEqual(['browser · localhost:3000/20', 'browser · localhost:3000/40'])
    cleanup()
    render(<EventList events={browsing} working stick={false} />)
    expect(screen.getAllByText(/^browser ·/)).toHaveLength(2)
  })

  test('a turn still going on is shown whole, and one that failed too', () => {
    const { rerender } = render(<EventList events={turn.slice(0, 5)} working stick={false} />)
    expect(screen.queryByRole('button', { name: /^Worked/ })).toBeNull()
    expect(screen.getByText('Half way.')).toBeTruthy()
    rerender(<EventList events={[...turn.slice(0, 6), { kind: 'driver', event: { type: 'error', message: 'It broke.' }, at: at(140) }]} stick={false} />)
    expect(screen.queryByRole('button', { name: /^Worked/ })).toBeNull()
    expect(screen.getByText('Half way.')).toBeTruthy()
  })

  test('a turn the agent was woken in again is a part for each time it worked: each with its line, what it said before it waited left in place', () => {
    const woken = [...turn, ran('three', 400), said('It came back.', 420), settled(421)]
    const { rerender } = render(<EventList events={woken} stick={false} />)
    expect(screen.getAllByRole('button', { name: /^Worked for/ }).map(line => line.textContent)).toEqual(['Worked for 2m 11s', 'Worked for 21s'])
    // Both answers stand, each under its own line; the steps are behind them.
    const text = document.body.textContent ?? ''
    expect(text.indexOf('All done.')).toBeLessThan(text.indexOf('Worked for 21s'))
    expect(text.indexOf('Worked for 21s')).toBeLessThan(text.indexOf('It came back.'))
    expect(screen.queryByRole('button', { name: /echo three/ })).toBeNull()
    // Woken and at work: the first part stays folded, the one going on is whole under "Working for".
    rerender(<EventList events={woken.slice(0, 8)} working stick={false} />)
    expect(screen.getByRole('button', { name: 'Worked for 2m 11s' })).toBeTruthy()
    expect(screen.getByText(/^Working for/)).toBeTruthy()
    expect(screen.queryByText('Half way.')).toBeNull()
  })

  test("what its steps made stays in sight once they fold: a module's card stands under its answer, given every call behind the line; while the turn goes on, under its row, said to be of the turn going on", () => {
    const Card = ({ calls, live, answer }: UiCallProps) => <p>{`card${live ? ' live' : ''}${answer ? ' answer' : ''}: ${calls.map(call => `${call.at.slice(14, 19)}-${call.ended.slice(14, 19)}`).join(' | ')}`}</p>
    card = { ...card, modules: { ...card.modules, views: { ...card.modules.views, 'chat.call': [{ place: 'chat.call', id: 'designs', View: Card, package: '@openagt/designs', projects: ['p1'] }] } } }
    // A step made at `seconds` that gave back five seconds on.
    const put = (detail: string, id: string, seconds: number): SessionEvent[] => [
      { kind: 'driver', event: { type: 'action', label: 'Bash', detail, id }, at: at(seconds) },
      { kind: 'driver', event: { type: 'output', id, text: '' }, at: at(seconds + 5) },
    ]
    const made = [prompt('a landing page', 0), said('Making it.', 5), ...put('designs put 2026-12-12_a/design.json < d.json', 'p1', 10), said('Now its board.', 60), ...put('designs put 2026-12-12_a/a.html < a.html', 'p2', 70), said('Done: one board.', 130)]
    const inSession = (events: SessionEvent[], working: boolean) => (
      <CallSession.Provider value={{ projectId: 'p1', sessionId: 'session-1', working }}>
        <EventList events={events} working={working} stick={false} />
      </CallSession.Provider>
    )
    const { rerender } = render(inSession(made, true))
    expect(screen.getAllByText(/^card/).map(row => row.textContent)).toEqual(['card live: 00:10-00:15', 'card live: 01:10-01:15'])
    rerender(inSession([...made, settled(131)], false))
    expect(screen.getAllByText(/^card/).map(row => row.textContent)).toEqual(['card answer: 00:10-00:15 | 01:10-01:15'])
    // With the answer, before its footer.
    const text = document.body.textContent ?? ''
    expect(text.indexOf('Done: one board.')).toBeLessThan(text.indexOf('card answer'))
    // Opened, the turn has the cards under their rows again, and none under its answer.
    fireEvent.click(screen.getByRole('button', { name: 'Worked for 2m 11s' }))
    expect(screen.getAllByText(/^card/).map(row => row.textContent)).toEqual(['card: 00:10-00:15', 'card: 01:10-01:15'])
  })

  test('a turn of one answer and no step has no line', () => {
    render(<EventList events={[prompt('hi', 0), said('Hello.', 2), settled(3)]} stick={false} />)
    expect(screen.queryByRole('button', { name: /^Worked/ })).toBeNull()
    expect(screen.getByText('Hello.')).toBeTruthy()
  })
})

// A turn that edited files ends on its answer, as T3 Code's: no card of the files under it; the Changes pane counts them.
describe('EventList a turn that edited files', () => {
  const ids = () => Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.getAttribute('data-message-id'))
  const prompt = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
  const said: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'Done.' } }
  // How a turn settles, the last line of an ended one.
  const settled: SessionEvent = { kind: 'driver', event: { type: 'result', text: 'Done.' } }
  const WS = '/repo/.branches/agent-1'
  const edit = (id: string, path: string, added: number, removed: number): SessionEvent[] => [
    { kind: 'driver', event: { type: 'action', label: 'Edit', detail: path, id } },
    { kind: 'driver', event: { type: 'output', id, text: 'ok', changed: [{ path, added, removed }] } },
  ]

  test('has no card of its files: each turn is its line and its answer, the answer with its copy and time under it', () => {
    const at = '2026-09-25T10:04:05.000Z'
    const events = [prompt('go'), ...edit('c1', `${WS}/A.md`, 2, 1), { ...said, at }, prompt('more'), ...edit('c2', `${WS}/src/b.ts`, 5, 0), { ...said, at }, settled]
    render(<EventList events={events} setup={{ workspace: WS }} stick={false} />)
    expect(ids()).toEqual(['turn:1', 'fold-turn:1', '3', 'turn:2', 'fold-turn:2', '7'])
    expect(screen.queryByRole('list', { name: 'Files changed' })).toBeNull()
    for (const id of ['3', '7']) {
      const row = document.querySelector(`[data-message-id="${id}"]`) as HTMLElement
      expect(within(row).getByRole('button', { name: 'Copy this message' })).toBeTruthy()
      expect(row.querySelector('time')?.getAttribute('datetime')).toBe(at)
    }
  })

  test("the folded line of the turn's calls counts the commands and the files changed; inside, the edit names its file", () => {
    const events = [prompt('go'), { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls', id: 'b1' } } as SessionEvent, ...edit('c1', `${WS}/A.md`, 2, 1), said, settled]
    render(<EventList events={events} setup={{ workspace: WS }} stick={false} />)
    fireEvent.click(screen.getByRole('button', { name: /^Worked/ }))
    const line = screen.getByRole('button', { name: 'Ran 1 command and changed 1 file' }).parentElement!
    expect(line.textContent).toBe('Ran 1 command and changed 1 file')
    fireEvent.click(line)
    expect(screen.getByRole('button', { name: 'Updated A.md' }).parentElement!.textContent).toBe('UpdatedA.md')
  })
})

// A message sent after a turn ended: the session writes its prompt line seconds later, and Claude Code
// on the web shows its moving line the moment the message is sent.
describe('EventList a message just sent', () => {
  const done: SessionEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'go' }, at: '2026-11-04T10:00:00.000Z' },
    { kind: 'driver', event: { type: 'text', text: 'did it' }, at: '2026-11-04T10:00:05.000Z' },
    { kind: 'driver', event: { type: 'result', text: '' }, at: '2026-11-04T10:00:06.000Z' },
  ]

  test('shows the moving row at once, saying "Thinking"', () => {
    render(<EventList events={done} working sending="and again" stick={false} />)
    const line = screen.getByTestId('live-line')
    expect(shownText(within(line).getByRole('status'))).toBe('Thinking')
  })

  test('counts from the send, and goes on counting when the session writes its prompt line and its first thought', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-04T10:01:00.000Z'))
    const { rerender } = render(<EventList events={done} working sending="and again" stick={false} />)
    vi.setSystemTime(new Date('2026-11-04T10:01:07.000Z'))
    const again: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'and again' }, at: '2026-11-04T10:01:06.000Z' },
      { kind: 'driver', event: { type: 'thought', text: 'hm' }, at: '2026-11-04T10:01:06.500Z' },
    ]
    rerender(<EventList events={[...done, ...again]} working stick={false} />)
    act(() => void vi.advanceTimersByTime(1000))
    // 8 seconds from the send; from the prompt line it would be 2. The count is the turn's line's, under its prompt.
    expect(screen.getByText('Working for 8s')).toBeTruthy()
    expect(screen.getByTestId('live-line').textContent).not.toContain('8s')
  })

  test('counts from when the message was sent, on a page opened after the send', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-04T10:01:30.000Z'))
    render(<EventList events={done} working sending="and again" sendingAt="2026-11-04T10:01:00.000Z" stick={false} />)
    act(() => void vi.advanceTimersByTime(1000))
    expect(screen.getByText('Working for 31s')).toBeTruthy()
  })
})

// The agent idle on a command it left running in the background: a full test run can take twenty
// minutes, and a line that only counts from the turn's start reads the same as a stuck agent.
describe('EventList an agent waiting on work in the background', () => {
  const waiting: SessionEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'run the tests' }, at: '2026-11-21T19:13:00.000Z' },
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'pnpm test > /tmp/test.log 2>&1', id: 'toolu_1' }, at: '2026-11-21T19:13:09.000Z' },
    { kind: 'driver', event: { type: 'output', id: 'toolu_1', text: 'Command running in background with ID: b1.' }, at: '2026-11-21T19:13:10.000Z' },
    { kind: 'driver', event: { type: 'text', text: 'Waiting for the tests.' }, at: '2026-11-21T19:13:11.000Z' },
    { kind: 'driver', event: { type: 'background', tasks: [{ id: 'b1', description: 'Run the tests', command: 'pnpm test > /tmp/test.log 2>&1', since: '2026-11-21T19:13:10.000Z' }] }, at: '2026-11-21T19:13:12.000Z' },
  ]

  test("says at once that Stop was pressed, and who pressed it when that is not the session's person, in place of what it waits on, until the turn ends", () => {
    const stop: SessionEvent = { kind: 'act', act: 'Stopped', by: { login: 'brillout', name: 'Rom' }, at: '2026-11-21T19:14:00.000Z' }
    const { rerender } = render(<EventList events={[...waiting, stop]} working person="suleimansh" stick={false} />)
    const line = screen.getByTestId('live-line')
    expect(line.textContent).toBe('Stop pressed by Rom, stopping…')
    expect(line.textContent).not.toContain('Waiting on')
    // A Stop of an earlier turn says nothing of this one.
    rerender(<EventList events={[stop, ...waiting]} working person="suleimansh" stick={false} />)
    expect(screen.getByTestId('live-line').textContent).toContain('Waiting on a background command:')
    // Ended, the bubble says it.
    rerender(<EventList events={[...waiting, stop, { kind: 'end', ok: false, stopped: true }]} person="suleimansh" stick={false} />)
    expect(screen.queryByText(/stopping…/)).toBeNull()
    expect(screen.getByRole('group', { name: 'Done by Rom' }).textContent).toBe('Stopped')
    // The session's own person's Stop names nobody.
    const own: SessionEvent = { ...stop, by: { login: 'SuleimanSh', name: 'Suleiman Shahbari' } }
    rerender(<EventList events={[...waiting, own]} working person="suleimansh" stick={false} />)
    expect(screen.getByTestId('live-line').textContent).toBe('Stop pressed, stopping…')
    rerender(<EventList events={[...waiting, own, { kind: 'end', ok: false, stopped: true }]} person="suleimansh" stick={false} />)
    expect(screen.getByText('Stopped')).toBeTruthy()
  })

  test('says which command it waits on and how long that has run, until the agent wakes', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-11-21T19:30:15.000Z'))
      const { rerender } = render(<EventList events={waiting} working stick={false} />)
      act(() => void vi.advanceTimersByTime(1000))
      const line = screen.getByTestId('live-line')
      expect(line.textContent).toContain('Waiting on a background command:')
      expect(line.textContent).toContain('pnpm test > /tmp/test.log 2>&1')
      expect(line.textContent).toContain('17m 6s')
      // Not a row of the chat: the line under it says it.
      expect(screen.queryAllByText(/pnpm test/).filter(el => !line.contains(el))).toHaveLength(1)
      const woke: SessionEvent[] = [
        { kind: 'driver', event: { type: 'background', tasks: [] }, at: '2026-11-21T19:30:20.000Z' },
        { kind: 'driver', event: { type: 'text', text: 'All pass.' }, at: '2026-11-21T19:30:21.000Z' },
      ]
      rerender(<EventList events={[...waiting, ...woke]} working stick={false} />)
      expect(screen.getByTestId('live-line').textContent).not.toContain('Waiting on')
      expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  test('several: names the oldest and how many more', () => {
    const two: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'b2', command: 'node dist/bin.js', since: '2026-11-21T19:20:00.000Z' }, { id: 'b1', command: 'pnpm test', since: '2026-11-21T19:13:10.000Z' }] } }
    render(<EventList events={[...waiting, two]} working stick={false} />)
    const line = screen.getByTestId('live-line')
    expect(line.textContent).toContain('Waiting on 2 background commands:')
    expect(line.textContent).toContain('pnpm test')
    expect(line.textContent).toContain('and 1 more')
  })

  test('says nothing of it once the session is over', () => {
    render(<EventList events={waiting} stick={false} />)
    expect(screen.queryByText(/Waiting on/)).toBeNull()
  })
  test("a subagent the CLI lists among its background tasks is the subagent's row, no command", () => {
    const subagent: SessionEvent = { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Review the diff', task: 'aac4' } }
    const both: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'aac4', description: 'Review the diff', since: '2026-11-21T19:13:10.000Z' }, { id: 'b1', command: 'pnpm test', since: '2026-11-21T19:13:10.000Z' }] } }
    expect(backgroundWait([...waiting, subagent, both])?.map(task => task.id)).toEqual(['b1'])
    const onlySubagent: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'aac4', since: '2026-11-21T19:13:10.000Z' }] } }
    expect(backgroundWait([...waiting, subagent, onlySubagent])).toBeUndefined()
  })

  test('since when the agent waits in the background: the first set said in this wait, its subagents aside; none once it woke', () => {
    const prompt: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
    const subagent: SessionEvent = { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Review the diff', task: 'aac4' } }
    const onSubagent: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'aac4', since: '2026-11-21T19:10:00.000Z' }] }, at: '2026-11-21T19:10:00.000Z' }
    const first: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'b1', command: 'pnpm dev', since: '2026-11-21T19:12:00.000Z' }] }, at: '2026-11-21T19:13:00.000Z' }
    const changed: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'b1', command: 'pnpm dev', since: '2026-11-21T19:12:00.000Z' }, { id: 'b2', command: 'sleep 60', since: '2026-11-21T19:14:00.000Z' }] }, at: '2026-11-21T19:14:00.000Z' }
    const woke: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [] }, at: '2026-11-21T19:15:00.000Z' }
    expect(backgroundSince([prompt, first, changed])).toBe('2026-11-21T19:13:00.000Z')
    expect(backgroundSince([prompt, first, changed, woke])).toBeUndefined()
    expect(backgroundSince([prompt, subagent, onSubagent])).toBeUndefined()
    expect(backgroundSince([prompt, first, changed, woke, { kind: 'driver', event: { type: 'action', label: 'Bash' } }, changed])).toBe('2026-11-21T19:14:00.000Z')
    expect(backgroundSince([first, prompt])).toBeUndefined()
  })

  test('the commands that finished while the agent waits are counted, also once none runs; none once the agent is awake', () => {
    const task = (id: string) => ({ id, command: id, since: '2026-11-21T19:13:10.000Z' })
    const prompt: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
    const two: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [task('dev'), task('watch')] } }
    const one: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [task('watch')] } }
    const none: SessionEvent = { kind: 'driver', event: { type: 'background', tasks: [] } }
    const stopped: SessionEvent = { kind: 'driver', event: { type: 'notice', message: 'Background task stopped · dev' } }
    expect(backgroundFinished([prompt, two])).toBe(0)
    expect(backgroundFinished([prompt, two, stopped, one])).toBe(1)
    expect(backgroundFinished([prompt, two, stopped, one, none])).toBe(2)
    expect(backgroundFinished([prompt, two, none, { kind: 'driver', event: { type: 'text', text: 'They ended.' } }])).toBe(0)
    // A new turn counts its own.
    expect(backgroundFinished([prompt, two, one, prompt])).toBe(0)
  })
})

describe('the usage readings in the chat', () => {
  const reading = (status: string, percentUsed: number, window = 'seven_day'): SessionEvent => ({ kind: 'driver', event: { type: 'rate-limit', limit: { status, window, resetsAt: Date.UTC(2026, 11, 8, 17), windows: [{ window, percentUsed, resetsAt: Date.UTC(2026, 11, 8, 17) }] } } })
  test('a reading is a row only where it says a change: one "running low" for a run of them, again once it was allowed between, and when it is used up', () => {
    const steps: SessionEvent[] = [reading('allowed', 59), reading('allowed_warning', 60), reading('allowed_warning', 61), reading('allowed_warning', 61), reading('rejected', 100), reading('allowed', 10), reading('allowed_warning', 70)]
    const shown = usageLimitChanges(steps)
    expect(steps.map(step => shown.has(step))).toEqual([false, true, false, false, true, false, true])
    expect(usageLimitNow(steps)).toEqual({ window: 'seven_day', status: 'allowed_warning', percentUsed: 70, resetsAt: Date.UTC(2026, 11, 8, 17) })
  })

  test('the chat says "running low" once between the steps of a turn, not after each', () => {
    const step = (label: string): SessionEvent => ({ kind: 'driver', event: { type: 'action', label } })
    render(<EventList events={[reading('allowed_warning', 60), step('Read a.ts'), reading('allowed_warning', 61), step('Read b.ts'), reading('allowed_warning', 61)]} stick={false} />)
    expect(screen.getAllByText(/usage limit is almost reached/)).toHaveLength(1)
  })
})
