import type { RunEvent } from '@openagt/hooks'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render as rendered, screen, waitFor, within } from '@testing-library/react'
import { answersPrompt, continuationPrompt, restartedPrompt, ROOM_AGAIN_PROMPT, switchedAccountPrompt, switchedNotice } from '@openagt/hooks'
import { formatClock, formatResetMoment } from '../lib/format-date.js'
import { ModulesContext, mountedOf } from '../lib/use-modules.js'
import { MARKDOWN_RENDER, SAMPLE_CALLS, imageStore, questionCard } from '../test-utils.js'
import { RunCalls } from './ToolCalls.js'

/** What a reader gets of an element: its words less the ones fading out of it (CrossFade). */
const shownText = (el: Element): string | null => {
  const copy = el.cloneNode(true) as Element
  copy.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove())
  return copy.textContent
}

// The session line names the model as the daemon lists it; no daemon here, so the list never answers.
vi.mock('../rpc/agents.js', () => ({ onCodingAgents: async () => [{ id: 'claude-code', label: 'Claude Code', models: { models: [] } }, { id: 'codex', label: 'Codex', models: { models: [] } }], onNamesRuns: async () => true }))

const { EventList, askedReplies, backgroundFinished, backgroundWait, quietEnds, quotaChanges, quotaNow, replyBeforeEnd } = await import('./EventList.js')

// Every list here is in a page where ask is on, as the distribution starts it: its card asks a
// question (a stand-in, which keeps what it was given), and the chat leaves its block out of the
// message whose question the card asks. Its run is on a coding agent that words its calls.
let card = questionCard()
const render = (ui: ReactElement) => {
  const { modules } = card
  return rendered(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ModulesContext.Provider value={modules}>
        <RunCalls.Provider value={SAMPLE_CALLS}>{children}</RunCalls.Provider>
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
  test('a quota reading is a row only when the quota is running low or used up', () => {
    const quota = (status: string): RunEvent => ({ kind: 'driver', event: { type: 'rate-limit', limit: { status, window: 'five_hour', resetsAt: Date.UTC(2026, 8, 30, 11, 30) } } })
    render(<EventList events={[{ kind: 'driver', event: { type: 'start', prompt: 'hello' } }, quota('allowed'), quota('allowed_warning'), quota('rejected')]} stick={false} />)
    // Two rows, not three: a quota that is fine is no row at all.
    expect(screen.queryAllByText(/quota/)).toHaveLength(2)
    expect(screen.getByText(/five-hour quota is running low/)).toBeTruthy()
    expect(screen.getByText(/five-hour quota is used up/)).toBeTruthy()
    // When it comes back is said on the reader's own clock, not in the machine's spelling.
    expect(screen.getAllByText(`resets ${formatResetMoment(Date.UTC(2026, 8, 30, 11, 30))}`)).toHaveLength(2)
    expect(screen.queryByText(/2026-09-30T11:30/)).toBeNull()
  })

  test('the name the session was given is no row: it is the name, not a step the agent took', () => {
    const events: RunEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'make readme.md shorter' } },
      { kind: 'title', text: 'README.md condensing' },
      { kind: 'driver', event: { type: 'text', text: 'done' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(screen.queryByText(/Named the session/)).toBeNull()
    expect(screen.queryByText('README.md condensing')).toBeNull()
    expect(screen.getByText('done')).toBeTruthy()
  })

  test("the agent's session id is not a row: it is plumbing, read by the run's menu", () => {
    const events: RunEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'hello' } },
      { kind: 'session-update', sessionId: '88cd200f-6f76-4e3e-b694-b161ea9b5e3e' },
      { kind: 'driver', event: { type: 'text', text: 'hi' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(screen.queryByText(/88cd200f/)).toBeNull()
    expect(screen.queryByText('resume')).toBeNull()
  })

  test('a message just sent shows at once as the last prompt, a box of its own', () => {
    const events: RunEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'first' } },
      { kind: 'driver', event: { type: 'text', text: 'done' } },
    ]
    render(<EventList events={events} sending="second" stick={false} />)
    const boxes = screen.getAllByLabelText('Your message')
    expect(boxes).toHaveLength(2)
    expect(boxes[1]!.textContent).toBe('second')
  })

  test('a prompt is a card on the right, and neither it nor the reply wears a label', () => {
    const events: RunEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'what is your name?' } },
      { kind: 'driver', event: { type: 'text', text: 'I am **Claude**.' } },
    ]
    render(<EventList events={events} stick={false} />)
    const box = screen.getByLabelText('Your message')
    expect(box.textContent).toBe('what is your name?')
    expect(box.className).toContain('bg-card')
    expect(box.parentElement!.className).toContain('items-end')
    expect(box.closest('.font-sans')).toBeTruthy()
    expect(screen.queryByText('you')).toBeNull()
    expect(screen.queryByText('agent')).toBeNull()
  })

  test('no row wears a label saying its kind, and the rows sit in one centered column', () => {
    const events: RunEvent[] = [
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
    const events: RunEvent[] = [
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
    const prompt: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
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
  const prompt: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
  const call = (label: string, detail: string): RunEvent => ({ kind: 'driver', event: { type: 'action', label, detail } })
  const thought = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'thought', text } })
  const said = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'text', text } })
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

  test('a thought is no row: among calls it is inside their line, and with no call it shows nowhere', () => {
    render(<EventList events={[prompt, thought('plan it'), call('Bash', 'ls'), said('Done.'), thought('all good'), said('Bye.')]} stick={false} />)
    expect(screen.queryByText(/Thinking|Thought|plan it|all good/)).toBeNull()
    expect(ids()).toEqual(['turn:1', '1', '3', '5'])
    // Nor inside: thinking is no step the agent took, and the panel is the steps. Settings turns it on.
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    expect(screen.queryByText('plan it')).toBeNull()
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
    const run = (id: string, detail: string): RunEvent => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail, id } })
    const printed = (id: string, text: string): RunEvent => ({ kind: 'driver', event: { type: 'output', id, text } })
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

  test('once a call has printed, it is over: it joins its run and the last line names no step', () => {
    const run: RunEvent = { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls', id: 't1' } }
    const { rerender } = render(<EventList events={[prompt, run]} working stick={false} />)
    expect(screen.getByRole('status').textContent).toBe('Runningls')
    rerender(<EventList events={[prompt, run, { kind: 'driver', event: { type: 'output', id: 't1', text: 'a.ts' } }]} working stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    // Between two calls there is no step to name: the dots say the agent is at it, as Claude Code's do.
    expect(screen.getByRole('status').textContent).toBe('')
  })

  test('the moving line counts the tokens the turn wrote once it has answered something, as Claude Code on the web does', () => {
    const tokens = (n: number): RunEvent => ({ kind: 'driver', event: { type: 'tokens', tokens: n } })
    const { rerender } = render(<EventList events={[prompt, tokens(12_000), call('Bash', 'ls'), tokens(96_912)]} working stick={false} />)
    expect(screen.getByRole('status').textContent).toBe('Runningls')
    rerender(<EventList events={[prompt, tokens(12_000), call('Bash', 'ls'), tokens(96_912), { kind: 'driver', event: { type: 'text', text: 'Listed.' } }, tokens(98_100)]} working stick={false} />)
    expect(screen.getByRole('status').textContent).toBe('·98.1k tokens written')
  })

  test("while its turn is over and its own subagents still work it waits with no moving line; a subagent's message wakes it, and the line counts from then", () => {
    const started: RunEvent = { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Map' }, at: '2026-10-01T10:00:10.000Z' }
    const over: RunEvent = { kind: 'driver', event: { type: 'result', text: 'Both run.' }, at: '2026-10-01T10:00:20.000Z' }
    const { rerender } = render(<EventList events={[prompt, started, { kind: 'driver', event: { type: 'text', text: 'Both run.' }, at: '2026-10-01T10:00:19.000Z' }, over]} working stick={false} />)
    expect(screen.queryByRole('status')).toBeNull()
    const woke: RunEvent = { kind: 'driver', event: { type: 'thinking' }, at: new Date().toISOString() }
    rerender(<EventList events={[prompt, started, { kind: 'driver', event: { type: 'text', text: 'Both run.' }, at: '2026-10-01T10:00:19.000Z' }, over, woke]} working stick={false} />)
    expect(screen.getByRole('status')).toBeTruthy()
  })

  test('while the agent thinks the moving line is its dots and seconds, with no word for it, as Claude Code on the web\u2019s is', () => {
    const thinking: RunEvent = { kind: 'driver', event: { type: 'thinking' } }
    const { rerender } = render(<EventList events={[prompt]} working stick={false} />)
    expect(screen.getByRole('status').textContent).toBe('')
    rerender(<EventList events={[prompt, thinking]} working stick={false} />)
    expect(screen.getByRole('status').textContent).toBe('')
    expect(screen.queryByText(/Thinking/)).toBeNull()
  })

  test('while the agent works, the call going on is its run\u2019s row, which says the steps taken once it is done', () => {
    const { rerender } = render(<EventList events={[prompt, call('Bash', 'ls'), call('Read', '/repo/AGENTS.md')]} working stick={false} />)
    expect(screen.queryByRole('button', { name: 'Ran ls' })).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('ReadingAGENTS.md')
    // The next event came: the call is over and joins its run; the agent is between calls.
    rerender(<EventList events={[prompt, call('Bash', 'ls'), call('Read', '/repo/AGENTS.md'), thought('next')]} working stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran a command, read a file' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('')
  })

  test('the first call of a turn is the line going on now alone: no run line above it yet', () => {
    render(<EventList events={[prompt, call('Bash', 'ls')]} working stick={false} />)
    expect(screen.getByRole('status').textContent).toBe('Runningls')
    expect(screen.queryByRole('button', { name: 'Ran ls' })).toBeNull()
  })

  test('once the agent has ended, or while it writes its message, the last call is in its run', () => {
    const events = [prompt, call('Bash', 'ls')]
    const { rerender } = render(<EventList events={events} stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    rerender(<EventList events={events} working writing="So" stick={false} />)
    expect(screen.getByRole('button', { name: 'Ran ls' })).toBeTruthy()
    // The agent is still at it while its reply streams: the dots stay, naming no step.
    expect(screen.getByRole('status').textContent).toBe('')
  })

  test('the line going on now counts from the time of the last event', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-04T10:00:07.000Z'))
    render(<EventList events={[prompt, { ...call('Bash', 'ls'), at: '2026-10-04T10:00:00.000Z' }]} working stick={false} />)
    expect(screen.getByRole('status').textContent).toBe('Runningls7s')
    vi.useRealTimers()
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
  const asked: RunEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'Ask me which color' } },
    { kind: 'driver', event: { type: 'text', text: 'Which color do you prefer?\n\n```await-choices\n{ "title": "Which color do you prefer?" }\n```' } },
    { kind: 'choice', id: 'question', title: 'Which color do you prefer?', options: [{ id: 'opt:0', label: 'Red' }, { id: 'opt:1', label: 'Blue' }] },
    { kind: 'end', ok: false, waiting: true },
  ] as RunEvent[]
  const resumed = (prompt: string): RunEvent[] =>
    [...asked, { kind: 'driver', event: { type: 'start', prompt } }, { kind: 'driver', event: { type: 'text', text: 'Red it is.' } }, { kind: 'end', ok: true }] as RunEvent[]

  test("a question that waits is the card of the module that asks, in the chat, with its choices, answered there", () => {
    render(<EventList events={asked} projectId="p1" agentId="r1" stick={false} />)
    const region = screen.getByRole('region', { name: 'Which color do you prefer?' })
    expect(within(region).getByRole('button', { name: 'Red' })).toBeTruthy()
    expect(within(region).getByRole('button', { name: 'Blue' })).toBeTruthy()
    // The card answers the run, in its project; the keys are the newest question's.
    expect(card.given.at(-1)).toMatchObject({ projectId: 'p1', agentId: 'r1', active: true, question: { id: 'question', title: 'Which color do you prefer?' } })
  })

  test('where no module draws questions, a question that waits is said in words, and the person replies with a message', () => {
    rendered(<EventList events={asked} projectId="p1" agentId="r1" stick={false} />)
    const region = screen.getByRole('region', { name: 'Which color do you prefer?' })
    expect(within(region).getByText('Red')).toBeTruthy()
    expect(within(region).queryByRole('button')).toBeNull()
  })

  test('under a question the run waits on, the live line says nothing: the card is what waits', () => {
    const { rerender } = render(<EventList events={asked} projectId="p1" agentId="r1" stick={false} />)
    expect(screen.getByTestId('live-line').textContent).toBe('')
    rerender(<EventList events={resumed('Red')} projectId="p1" agentId="r1" stick={false} />)
    expect(screen.getByTestId('live-line').textContent).toBe('')
  })

  test('a question passed by with a message instead is one grey line, named by its header, opening to the question', () => {
    const header = asked.map(e => (e.kind === 'choice' ? { ...e, header: 'Colour' } : e))
    render(<EventList events={[...header, { kind: 'driver', event: { type: 'start', prompt: 'run ls first' } }, { kind: 'driver', event: { type: 'text', text: 'Done.' } }] as RunEvent[]} projectId="p1" agentId="r1" stick={false} />)
    expect(screen.queryByRole('region', { name: 'Which color do you prefer?' })).toBeNull()
    const line = screen.getByRole('button', { name: /Asked “Colour”\s*Replied in chat/ })
    expect(screen.queryByText('Which color do you prefer?', { selector: 'div:not([data-markdown])' })).toBeNull()
    fireEvent.click(line)
    expect(screen.getByText('Which color do you prefer?', { selector: 'div:not([data-markdown])' })).toBeTruthy()
  })

  test('with no header, the passed question is named by the question itself', () => {
    render(<EventList events={[...asked, { kind: 'driver', event: { type: 'start', prompt: 'run ls first' } }] as RunEvent[]} projectId="p1" agentId="r1" stick={false} />)
    expect(screen.getByRole('button', { name: /Asked “Which color do you prefer\?”/ })).toBeTruthy()
  })

  test('the card waits for the words above it: not while they are being typed, nor while more are coming', async () => {
    const long = 'Three tasks, each with its own files. '.repeat(10)
    const said: RunEvent = { kind: 'driver', event: { type: 'text', text: long } }
    const events = [asked[0]!, said, asked[2]!, asked[3]!]
    const card = () => screen.queryByRole('region', { name: 'Which color do you prefer?' })
    // The setup file asks for less motion; this reader did not.
    const media = window.matchMedia
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
    // The reply is written on the live line, then the whole message takes its place and goes on from there.
    const { rerender } = render(<EventList events={[asked[0]!]} working writing={long} projectId="p1" agentId="r1" stick={false} />)
    rerender(<EventList events={events} working projectId="p1" agentId="r1" stick={false} />)
    expect(card()).toBeNull()
    await waitFor(() => expect(card()).toBeTruthy(), { timeout: 4000 })
    // More words still arriving hold it back too.
    rerender(<EventList events={events} working writing="And more" projectId="p1" agentId="r1" stick={false} />)
    expect(card()).toBeNull()
    window.matchMedia = media
  })

  test('a message that came whole is shown whole, and its question card with it', () => {
    const media = window.matchMedia
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
    const said: RunEvent = { kind: 'driver', event: { type: 'text', text: 'A reply nobody saw being written.' }, at: new Date().toISOString() }
    render(<EventList events={[asked[0]!, said, asked[2]!, asked[3]!]} working projectId="p1" agentId="r1" stick={false} />)
    expect(screen.getByText('A reply nobody saw being written.')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Which color do you prefer?' })).toBeTruthy()
    window.matchMedia = media
  })

  test('the turn a question ended has its copy and time under the card, not under what was said before it; the copy takes what was said, and a reply that was only the question\'s block adds nothing', async () => {
    const at = '2026-09-25T10:04:05.000Z'
    const said: RunEvent = { kind: 'driver', event: { type: 'text', text: 'Here is the plan.' }, at }
    const block: RunEvent = { kind: 'driver', event: { type: 'text', text: '```await-choices\n{ "title": "Which color do you prefer?", "options": [{ "label": "Red" }] }\n```' }, at }
    render(<EventList events={[asked[0]!, said, block, { ...asked[2]!, at }, asked[3]!]} projectId="p1" agentId="r1" stick={false} />)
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

  test("after an update restarted OpenAgent, the prompt that resumed the run is OpenAgent's note, not my message", () => {
    const events: RunEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'fix the parser' } },
      { kind: 'driver', event: { type: 'text', text: 'Looking at the parser.' } },
      { kind: 'end', ok: false, paused: true },
      { kind: 'driver', event: { type: 'start', prompt: restartedPrompt([], true) } },
      { kind: 'driver', event: { type: 'text', text: 'Going on with the parser.' } },
    ]
    render(<EventList events={events} stick={false} />)
    // One message is mine; the words OpenAgent told the agent are not shown as a bubble of mine.
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
    expect(screen.queryByText(restartedPrompt([], true))).toBeNull()
    const note = screen.getByText(/^OpenAgent restarted \(it was updated\) and the agent went on where it was/).closest('[data-message-id]')!
    expect(note.hasAttribute('data-prompt')).toBe(false)
    expect(screen.getByText('Going on with the parser.')).toBeTruthy()
  })

  test("after a usage limit, the prompt the run went on with once there was room again is OpenAgent's note, not my message", () => {
    const events: RunEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'fix the parser' } },
      { kind: 'driver', event: { type: 'error', message: "You've hit your 5-hour limit" } },
      { kind: 'end', ok: false, detail: 'claude-code exited (1)' },
      { kind: 'driver', event: { type: 'start', prompt: ROOM_AGAIN_PROMPT } },
      { kind: 'driver', event: { type: 'text', text: 'Going on with the parser.' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
    expect(screen.queryByText(ROOM_AGAIN_PROMPT)).toBeNull()
    const note = screen.getByText('The usage limit has room again, and the agent went on where it stopped.').closest('[data-message-id]')!
    expect(note.hasAttribute('data-prompt')).toBe(false)
  })

  test('a usage limit OpenAgent went on from on another account is one calm line, with no red box', () => {
    const said = "You've hit your weekly limit · resets Dec 6, 4pm (Europe/Budapest)"
    const events: RunEvent[] = [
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
    expect(screen.getByText("Dani's Claude hit its weekly limit, went on with Dani_4's")).toBeTruthy()
    expect(screen.queryByText(said)).toBeNull()
    expect(screen.queryByText('The agent reported an error')).toBeNull()
    expect(screen.queryByText(/quota is used up/)).toBeNull()
    expect(screen.queryByText(/Switched to/)).toBeNull()
    expect(container.querySelector('[class*="bg-danger/10"]')).toBeNull()
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
  })

  test('the questions answered at once are one box, a row per question with its answer under it', () => {
    render(<EventList events={resumed(answersPrompt([{ question: 'Which color do you prefer?', answer: 'Red' }, { question: 'Which fields?', answer: 'Title, Time' }, { question: 'Who signs up?' }]))} projectId="p1" stick={false} />)
    const box = screen.getByRole('group', { name: 'Your answer' })
    expect(Array.from(box.children).map(n => n.textContent)).toEqual(['Which color do you prefer?', 'Red', 'Which fields?', 'Title, Time', 'Who signs up?', 'Skipped'])
    expect(screen.queryByText(/You paused to ask/)).toBeNull()
    // The card is gone: its question was answered.
    expect(screen.queryByRole('region', { name: 'Which color do you prefer?' })).toBeNull()
  })

  test('an agent that asks twice under one id: each answered question is said once, by its box', () => {
    const second: RunEvent[] = [
      ...resumed('You paused to ask: "Which color do you prefer?". The user chose: Red. Continue with that decision.'),
      { kind: 'choice', id: 'question', title: 'Which size?', options: [{ id: 'opt:0', label: 'Small' }] },
      { kind: 'end', ok: false, waiting: true },
      { kind: 'driver', event: { type: 'start', prompt: 'You paused to ask: "Which size?". The user chose: Small. Continue with that decision.' } },
    ] as RunEvent[]
    render(<EventList events={second} projectId="p1" stick={false} />)
    expect(screen.getAllByRole('group', { name: 'Your answer' }).map(n => n.textContent)).toEqual(['Which color do you prefer?Red', 'Which size?Small'])
    expect(screen.queryByText(/\? Which/)).toBeNull()
    expect(screen.queryByRole('button', { name: /^Asking/ })).toBeNull()
  })

  test('skipped, the box says the question was skipped, and the question is not left in the chat as text', () => {
    render(<EventList events={resumed('You paused to ask: "Which color do you prefer?". The user skipped it. Continue without an answer.')} projectId="p1" stick={false} />)
    const box = screen.getByRole('group', { name: 'Your answer' })
    expect(Array.from(box.children).map(n => n.textContent)).toEqual(['Which color do you prefer?', 'Skipped'])
    expect(screen.queryByText(/You paused to ask/)).toBeNull()
    expect(screen.queryByText(/○ Red/)).toBeNull()
    expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(1)
  })

  test('an answered question goes on the same turn: one footer at its end, whose copy takes all the agent said since my message', async () => {
    const before: RunEvent = { kind: 'driver', event: { type: 'text', text: 'Here are the words.' } }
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

// The "Initialized session" line: what was made for the agent before it began, under the first prompt.
describe('EventList session line', () => {
  const setup = { workspace: '/repo/.branches/agent-1', branch: 'agent-1', driver: 'codex' }
  const ids = () => Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.getAttribute('data-message-id'))
  const prompt: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
  const said: RunEvent = { kind: 'driver', event: { type: 'text', text: 'Hello.' } }

  test('a prompt with a sentence added after it shows the person\'s words alone; the sentence is in the opened setup line', () => {
    const told: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'Fix the typo', added: 'When you finish, if you changed any file, commit your work.' } }
    render(<EventList events={[told, { kind: 'driver', event: { type: 'text', text: 'Fixed.' } }]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(screen.getByText('Fix the typo')).toBeTruthy()
    expect(screen.queryByText(/When you finish/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Initialized session' }))
    expect(screen.getByText('“When you finish, if you changed any file, commit your work.”')).toBeTruthy()
  })

  test('a prompt with a text attached shows the person\'s words alone, and "Sent with this message" under them opens to the text as it was sent; a prompt with none has no such line', () => {
    const found = 'What the check printed is below.\n[{"url":"https://example.test/1"}]'
    const handed: RunEvent = { kind: 'driver', event: { type: 'start', prompt: '/answer-comments', attached: found, added: 'When you finish, if you changed any file, commit your work.' } }
    const { container } = render(<EventList events={[handed, said, { kind: 'driver', event: { type: 'start', prompt: 'And this one' } }]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    expect(screen.getByText('/answer-comments')).toBeTruthy()
    expect(container.textContent).not.toContain('What the check printed')
    const opens = screen.getAllByRole('button', { name: 'Sent with this message' })
    expect(opens.length).toBe(1)
    expect(opens[0]!.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(opens[0]!)
    expect(opens[0]!.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('pre')?.textContent).toBe(found)
    fireEvent.click(opens[0]!)
    expect(container.querySelector('pre')).toBeNull()
  })

  test('a message\'s images stand as tiles over its box, from the copy of the module that keeps them, for a message read mid-turn and one still waiting too; one this computer no longer keeps says so', () => {
    const shot = `${'a'.repeat(64)}.png`
    const other = `${'b'.repeat(64)}.jpg`
    const events: RunEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'What word is in it?', images: [shot] } },
      said,
      { kind: 'driver', event: { type: 'steered', text: 'And this one?', id: 'm1', images: [other] } },
    ]
    card = { ...card, modules: { ...card.modules, options: { ...card.modules.options, 'composer.images': [imageStore()] } } }
    render(<EventList events={events} working queued={[{ id: 'm2', text: 'And a third', images: [shot] }]} setup={{ workspace: '/w', branch: 'agent-1' }} stick={false} />)
    // One still waiting is a bubble as a sent one is: its images stand over it too.
    const rows = screen.getAllByRole('list', { name: 'Images' })
    expect(rows.map(row => [...row.querySelectorAll('img')].map(img => img.getAttribute('src')))).toEqual([[`/_images/${shot}`], [`/_images/${other}`], [`/_images/${shot}`]])
    // In the chat a tile has no X: what was sent stays sent.
    expect(screen.queryByRole('button', { name: /^Remove image/ })).toBeNull()
    fireEvent.error(rows[1]!.querySelector('img')!)
    expect(screen.getByRole('img', { name: 'Image 1: Not on this computer' })).toBeTruthy()
  })

  test('it sits right under the first prompt, and opens to what was set up', () => {
    render(<EventList events={[prompt, said, { ...prompt }]} setup={setup} stick={false} />)
    expect(ids()).toEqual(['turn:1', 'setup', '1', 'turn:2'])
    fireEvent.click(screen.getByRole('button', { name: 'Initialized session' }))
    expect(screen.getByText('agent-1')).toBeTruthy()
  })

  test('under a prompt with nothing after it yet, and above everything in a log with no prompt', () => {
    const { rerender } = render(<EventList events={[prompt]} setup={setup} stick={false} />)
    expect(ids()).toEqual(['turn:1', 'setup'])
    rerender(<EventList events={[said]} setup={setup} stick={false} />)
    expect(ids()).toEqual(['setup', '0'])
  })

  test('while the agent works on its first prompt and nothing has come yet, the line names the step going on, and it is the only moving line', async () => {
    const { rerender } = render(<EventList events={[prompt]} setup={{}} working stick={false} />)
    expect(screen.getAllByRole('status').map(shownText)).toEqual(['Starting session'])
    rerender(<EventList events={[prompt]} setup={{ driver: 'codex' }} working stick={false} />)
    expect(screen.getAllByRole('status').map(shownText)).toEqual(['Making the checkout'])
    rerender(<EventList events={[prompt]} setup={setup} working stick={false} />)
    await waitFor(() => expect(screen.getAllByRole('status').map(shownText)).toEqual(['Starting Codex']))
    // The agent's first output: set up, and the usual moving line takes over.
    rerender(<EventList events={[prompt, { kind: 'driver', event: { type: 'thought', text: 'hm' } }]} setup={setup} working stick={false} />)
    expect(screen.getByRole('button', { name: 'Initialized session' })).toBeTruthy()
    expect(screen.getAllByRole('status').map(shownText)).toEqual([''])
  })

  test('a later prompt is no set-up: the line stays folded and the moving line is the only one', () => {
    render(<EventList events={[prompt, said, { ...prompt }]} setup={setup} working stick={false} />)
    expect(screen.getByRole('button', { name: 'Initialized session' })).toBeTruthy()
    expect(screen.getAllByRole('status').map(n => n.textContent)).toEqual([''])
  })

  test('the agent\'s first row came before its card was read: the line is there with that row, not after it', () => {
    render(<EventList events={[prompt, said]} setup={{}} working stick={false} />)
    expect(ids()).toEqual(['turn:1', 'setup', '1'])
    expect(screen.getByText('Initialized session')).toBeTruthy()
  })

  test('a first call with nothing of its own to open still opens to the set-up it carries', () => {
    const call: RunEvent = { kind: 'driver', event: { type: 'action', label: 'TodoWrite' } }
    render(<EventList events={[prompt, call, said]} setup={setup} stick={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Updated todos' }))
    expect(screen.getByRole('button', { name: 'Initialized session' })).toBeTruthy()
  })

  test('a group of steps, opened, says when its last step was taken at the line\'s end; closed, it has no time', () => {
    const steps: RunEvent[] = ['10:04:05', '10:04:09'].map((time, n) => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: `ls ${n}` }, at: `2026-09-25T${time}.000Z` }))
    render(<EventList events={[prompt, ...steps, said]} setup={setup} stick={false} working />)
    const line = () => screen.getByRole('button', { name: 'Ran 2 commands' }).closest('.group\\/status') as HTMLElement
    expect(line().querySelector('.tabular-nums')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ran 2 commands' }))
    expect(line().querySelector('.tabular-nums')?.textContent).toBe(formatClock('2026-09-25T10:04:09.000Z'))
  })

  test('as the first row of a box of steps, opened, its lines have no box of their own; alone, they do; the line of steps has no time', () => {
    const at = '2026-09-25T10:04:05.000Z'
    const call: RunEvent = { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls' }, at }
    const { unmount } = render(<EventList events={[prompt, call, said]} setup={setup} stick={false} />)
    // The first command is named, as every later one is: the set-up it carries opens with it.
    fireEvent.click(screen.getByRole('button', { name: 'Ran ls' }))
    // Opened: the set-up, then the command itself, named once, on the line (vike #3833's session named it again under the set-up).
    expect(screen.getAllByRole('button', { name: 'Ran ls' })).toHaveLength(1)
    expect(within(screen.getByRole('group', { name: 'Steps' })).getByText('ls')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Initialized session' }))
    const lines = screen.getByText('agent-1').closest('.flex-col') as HTMLElement
    expect(lines.className).not.toContain('border')
    // A step's own time is its row's, under the pointer only.
    expect(screen.getByRole('button', { name: 'Ran ls' }).closest('[data-message-id]')!.querySelector('.tabular-nums:not(.hidden)')).toBeNull()
    unmount()
    render(<EventList events={[prompt, said]} setup={setup} stick={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Initialized session' }))
    expect((screen.getByText('agent-1').closest('.flex-col') as HTMLElement).className).toContain('border')
  })

  test('with no setup given there is no line', () => {
    render(<EventList events={[prompt, said]} stick={false} />)
    expect(screen.queryByText('Initialized session')).toBeNull()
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
    render(<EventList events={[{ kind: 'error', headline: 'gh is not logged in' }]} stick={false} />)
    expect(screen.getByText(/gh is not logged in/).className).toContain('text-danger')
  })

  test('a failed run renders in red (#1199)', () => {
    render(<EventList events={[{ kind: 'end', ok: false, detail: 'exited 1' }]} stick={false} />)
    expect(screen.getByText('Failed — exited 1').className).toContain('text-danger')
  })

  test('a stopped run is no error: a rule says where the person stopped it, as T3 Code\'s chat has it (#1199)', () => {
    render(<EventList events={[{ kind: 'end', ok: false, stopped: true }]} stick={false} />)
    expect(screen.getByText('Stopped')).toBeTruthy()
    expect(document.querySelector('.text-danger')).toBeNull()
  })

  test('a run waiting on its question is not a failure, and a finished one is not either: neither has an end line (#1774, #1199)', () => {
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
    const events: RunEvent[] = [
      { kind: 'session', driver: 'claude-code', workspace: '/repo', fake: false },
      { kind: 'driver', event: { type: 'start', prompt: 'add a search box' } },
      { kind: 'driver', event: { type: 'text', text: 'done' } },
    ]
    render(<EventList events={events} stick={false} />)
    expect(rowText()[0]).toContain('add a search box')
  })

  test('a later turn stays where it happened, in the conversation (#1170)', () => {
    const events: RunEvent[] = [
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
    const events: RunEvent[] = [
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
  const gate = (id = 'gate-1'): RunEvent => ({
    kind: 'choice',
    id,
    title: 'Start the next backlog item?',
    options: [
      { id: 'work', label: 'Work on it' },
      { id: 'stop', label: 'Stop the loop' },
    ],
    recommended: 'work',
  })
  const resolved = (id = 'gate-1'): RunEvent => ({ kind: 'choice-resolved', id, picked: 'work', by: 'user' })

  test('a turn that ended on a question the person answered has no copy and time under what was said before it: the answer stands where the card was', async () => {
    const said: RunEvent = { kind: 'driver', event: { type: 'text', text: 'Here is the plan.' } }
    const answered: RunEvent = { kind: 'driver', event: { type: 'start', prompt: continuationPrompt('Start the next backlog item?', 'Work on it') } }
    const first: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'Plan the next item' } }
    render(<EventList events={[first, said, gate(), answered, { kind: 'driver', event: { type: 'text', text: 'On it.' } }]} stick={false} projectId="p1" agentId="r1" />)
    expect(screen.getByRole('group', { name: 'Your answer' }).textContent).toBe('Start the next backlog item?Work on it')
    const before = screen.getByText('Here is the plan.').closest('[data-message-id]') as HTMLElement
    expect(within(before).queryByRole('button', { name: 'Copy this message' })).toBeNull()
  })

  test('an answer just given stands where the card was, and the agent\'s own line of it lands in that same place: nothing comes at the end and goes back up', async () => {
    const first: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'Plan the next item' } }
    const said: RunEvent = { kind: 'driver', event: { type: 'text', text: 'Here is the plan.' } }
    const waiting: RunEvent = { kind: 'end', ok: false, waiting: true }
    const answer = continuationPrompt('Start the next backlog item?', 'Work on it')
    const order = () => [...document.querySelectorAll('[data-message-id]')].map(row => (row.querySelector('[aria-label="Your answer"]') ? 'answer' : (row.textContent ?? '').slice(0, 9)))
    const { rerender } = render(<EventList events={[first, said, gate(), waiting]} sending={answer} stick={false} projectId="p1" agentId="r1" />)
    expect(screen.queryByRole('region', { name: 'Start the next backlog item?' })).toBeNull()
    expect(screen.getByRole('group', { name: 'Your answer' }).textContent).toBe('Start the next backlog item?Work on it')
    const sent = order()
    expect(sent).toEqual(['Plan the n', 'Here is t', 'answer'].map(t => t.slice(0, 9)))
    const sentRow = screen.getByRole('group', { name: 'Your answer' }).closest('[data-message-id]')!.className
    // The agent's own line of it arrives: the same box, in the same place, with the same room around it.
    rerender(<EventList events={[first, said, gate(), waiting, { kind: 'driver', event: { type: 'start', prompt: answer } }]} stick={false} projectId="p1" agentId="r1" />)
    expect(order()).toEqual(sent)
    expect(screen.getByRole('group', { name: 'Your answer' }).closest('[data-message-id]')!.className).toBe(sentRow)
  })

  test('an open gate is its card in the flow, right under what the agent said', () => {
    const said: RunEvent = { kind: 'driver', event: { type: 'text', text: 'Here is the plan.' } }
    render(<EventList events={[said, gate()]} stick={false} projectId="p1" agentId="r1" />)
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

  test('a run that ended waiting on its question asks it in its card; once the agent went on with no recorded pick, the question is its text (#1774)', () => {
    const waiting: RunEvent = { kind: 'end', ok: false, waiting: true }
    const { rerender } = render(<EventList events={[gate(), waiting]} stick={false} projectId="p1" agentId="r1" />)
    expect(screen.getByRole('region', { name: 'Start the next backlog item?' })).toBeTruthy()
    expect(screen.queryByText(/\? Start the next backlog item\?/)).toBeNull()
    // The person's own message resumed the run: no pick was recorded, so the question stays as text.
    const next: RunEvent = { kind: 'driver', event: { type: 'text', text: 'On it.' } }
    rerender(<EventList events={[gate(), waiting, next]} stick={false} projectId="p1" agentId="r1" />)
    expect(screen.queryByRole('region', { name: 'Start the next backlog item?' })).toBeNull()
    expect(screen.getByText(/Start the next backlog item\?/)).toBeTruthy()
  })

  test('of a re-fired gate only the latest firing is the open question: the earlier one keeps its text', () => {
    render(<EventList events={[gate(), gate()]} stick={false} projectId="p1" agentId="r1" />)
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
// is live, and its line opens the pane that shows the screen; an older one, or one after the run
// ended with nothing keeping it, is a line of text; an `ended` line is hidden, and so is a line
// that keeps a screen past its run. Every one of them is one line. No screen is in the chat.
describe('EventList screen rows', () => {
  const at = (n: number) => `http://127.0.0.1:${n}/?t=x`
  const opens = () => screen.queryAllByRole('button', { name: /^browser/ }).map(row => row.textContent)
  const show = (events: RunEvent[]) => {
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

  test('the run ending ends a screen, unless the browser said it stays past it', () => {
    show([
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/' },
      { kind: 'end', ok: true },
    ])
    expect(opens()).toEqual([])
    cleanup()
    // The browser outlives its run: it says until when, and that line is no row of its own.
    const until = new Date(Date.now() + 60_000).toISOString()
    show([
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/' },
      { kind: 'end', ok: true },
      { kind: 'screen', url: at(1), label: 'browser · http://localhost:3000/', until },
    ])
    expect(opens()).toEqual(['browser · http://localhost:3000/'])
  })

  test('a run waiting on an answer keeps its screen live', () => {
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

// A run's subagents in its chat, the ones its coding agent started: a row where each was started,
// read off the log's `subagent` events, and the call and steps of each no row of the run's.
describe('EventList subagent rows', () => {
  const time = (at: string) => `2026-10-01T10:${at}.000Z`
  /** A subagent the coding agent starts at `at`: the `Agent` call and the subagent's first event. */
  const started = (id: string, name: string, at: string, more: { model?: string } = {}): RunEvent[] => [
    { kind: 'driver', event: { type: 'action', label: 'Agent', detail: name, id }, at: time(at) },
    { kind: 'driver', event: { type: 'subagent', id, status: 'working', name, ...more }, at: time(at) },
  ]
  /** How it ended, at `at`. */
  const ended = (id: string, name: string, at: string, status: 'ended' | 'failed' = 'ended'): RunEvent => ({ kind: 'driver', event: { type: 'subagent', id, status, name }, at: time(at) })
  const events: RunEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'split the work' }, at: time('00:00') },
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'git status', id: 'b1' }, at: time('00:59') },
    ...started('toolu_v', 'Validate the form', '01:00', { model: 'claude-sonnet-5-5' }),
    { kind: 'driver', event: { type: 'text', text: 'I started one subagent.' }, at: time('01:05') },
  ]

  test('a working subagent has a row where it was started, saying its task, its model, the tool it is on and how many calls it made', () => {
    const steps: RunEvent[] = ['01:01', '01:02', '01:03'].map((at, n) => ({ kind: 'driver', event: { type: 'action', label: 'Edit', detail: 'login.ts', id: `e${n}`, subagent: 'toolu_v' }, at: time(at) }))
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
    const later: RunEvent[] = [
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

  // What a coding agent's own `Agent` call says in the log, beside the call's own row.
  const agentCall: RunEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'look around' }, at: '2026-10-01T10:00:00.000Z' },
    { kind: 'driver', event: { type: 'action', label: 'Agent', detail: 'Map the pages', id: 'toolu_a' }, at: '2026-10-01T10:00:10.000Z' },
    { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Map the pages', role: 'Explore', prompt: 'Read how the pages are served.' }, at: '2026-10-01T10:00:10.000Z' },
    { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Map the pages', role: 'Explore', prompt: 'Read how the pages are served.', model: 'claude-haiku-5-5' }, at: '2026-10-01T10:00:11.000Z' },
    { kind: 'driver', event: { type: 'action', label: 'Read', detail: 'server.ts', id: 'toolu_b', subagent: 'toolu_a' }, at: '2026-10-01T10:00:12.000Z' },
    { kind: 'driver', event: { type: 'output', id: 'toolu_b', text: 'export…', subagent: 'toolu_a' }, at: '2026-10-01T10:00:13.000Z' },
    { kind: 'driver', event: { type: 'text', text: 'The pages are served by server.ts.', subagent: 'toolu_a' }, at: '2026-10-01T10:00:20.000Z' },
  ]
  const callEnded: RunEvent[] = [
    { kind: 'driver', event: { type: 'output', id: 'toolu_a', text: 'The pages are served by server.ts.' }, at: '2026-10-01T10:00:41.000Z' },
    { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'ended', name: 'Map the pages', role: 'Explore', prompt: 'Read how the pages are served.', model: 'claude-haiku-5-5' }, at: '2026-10-01T10:00:41.000Z' },
    { kind: 'driver', event: { type: 'text', text: 'It found the server.' }, at: '2026-10-01T10:00:45.000Z' },
  ]

  test("a subagent of the coding agent's own is one row, and its call and what it did are no rows of the run's", () => {
    const opened: string[] = []
    const { container } = render(<EventList events={agentCall} working onOpenSubagent={key => opened.push(key)} stick={false} />)
    expect(screen.getByText('Map the pages')).toBeTruthy()
    expect(screen.getByText('claude-haiku-5-5')).toBeTruthy()
    expect(screen.getByText('1 call').parentElement!.textContent).toBe('Read·1 call')
    // Nothing of the subagent's in the run's own rows: not the call, not its steps, not its words.
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/server\.ts|Agent/)
    fireEvent.click(screen.getByRole('button', { name: 'Open the subagent: Map the pages' }))
    expect(opened).toEqual(['call:toolu_a'])
  })

  test("a subagent of the coding agent's own that ended is its row, with what it sent under its name and no row for the message; one the run left working is stopped", () => {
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
    const codex: RunEvent[] = [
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
})

// What the run's details already count is not said again in the chat, and a turn that ended
// cleanly or on a question has no end line: only a stopped or failed end is said.
describe('EventList turn ends', () => {
  const prompt = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
  const reply = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const turnEnd = { kind: 'driver', event: { type: 'result', text: '' } } as RunEvent
  const cost: RunEvent = { kind: 'usage', costUsd: 0.12 }
  const end = (over: Record<string, unknown> = {}) => ({ kind: 'end', ok: true, ...over }) as RunEvent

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

  test('a failed end is a row where it happened, also once the run went on, and a stopped one is its rule', () => {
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
  const prompt: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'plan it' } }
  const reply = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const choice = { kind: 'choice', id: 'question', title: 'Start?', options: [{ id: 'a', label: 'Approve' }] } as RunEvent

  test('the reply a question follows is the last reply before the question in its turn', () => {
    const early = reply(long + 'early')
    const asked = reply(long + 'asked')
    const later = reply(long + 'later')
    const events = [prompt, early, asked, choice, { kind: 'driver', event: { type: 'start', prompt: 'Approve' } } as RunEvent, later, { kind: 'usage', costUsd: 0.2 } as RunEvent]
    expect([...askedReplies(events)]).toEqual([asked])
    // A question in a later turn is not about a reply of the turn before.
    expect(askedReplies([prompt, early, { kind: 'driver', event: { type: 'start', prompt: 'go on' } } as RunEvent, choice]).size).toBe(0)
  })
})

describe('EventList hides the block a question is written in', () => {
  const prompt: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'ask me' } }
  const reply = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const choice = { kind: 'choice', id: 'question', title: 'Which color?', options: [{ id: 'a', label: 'Blue' }] } as RunEvent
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
    render(<EventList events={[prompt, reply(`Pick one.\n\n${broken}`), { kind: 'end', ok: true } as RunEvent]} stick={false} />)
    expect(screen.getByText(/"title"/)).toBeTruthy()
  })

  test("the last message of a turn not over yet leaves its block out: the run says the question it asks a moment later", () => {
    const asking = reply(`Pick one.\n\n${block}`)
    render(<EventList events={[prompt, asking]} stick={false} />)
    expect(screen.getByText('Pick one.')).toBeTruthy()
    expect(screen.queryByText(/"title"/)).toBeNull()
    // Things that only count or time the turn do not end it; an empty message after it neither.
    const usage = { kind: 'usage', costUsd: 0.1 } as RunEvent
    expect(replyBeforeEnd([prompt, asking, usage, reply(' ')])).toBe(asking)
  })

  test('a block the agent went on from, or one of a turn that is over, is no question to come', () => {
    const asking = reply(block)
    const step: RunEvent = { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls' } }
    expect(replyBeforeEnd([prompt, asking, step])).toBeUndefined()
    expect(replyBeforeEnd([prompt, asking, { kind: 'end', ok: true } as RunEvent])).toBeUndefined()
    // A subagent's message is not the agent's last word.
    expect(replyBeforeEnd([prompt, { kind: 'driver', event: { type: 'text', text: block, subagent: 'toolu_1' } }])).toBeUndefined()
    // Once the question came, the message is the one it follows; nor is one of a turn before.
    expect(replyBeforeEnd([prompt, asking, choice])).toBeUndefined()
    expect(replyBeforeEnd([prompt, asking, choice, { kind: 'driver', event: { type: 'start', prompt: 'Blue' } } as RunEvent])).toBeUndefined()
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
  const prompt = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
  const reply = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'text', text } })
  const anchors = (container: HTMLElement) => [...container.querySelectorAll('[data-scroll-anchor="true"]')].map(el => el.textContent)

  test('no row is the anchor: a message sent lands under the last answer, sliding in, and the page is not lifted to it', () => {
    const events = [prompt('first'), reply('one'), { kind: 'end', ok: true } as RunEvent, prompt('second'), reply('two')]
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
    const events = [prompt('first'), reply('one'), { kind: 'end', ok: true } as RunEvent]
    const { container, rerender } = render(<EventList events={events} stick={false} />)
    const ids = () => [...container.querySelectorAll('[data-message-id]')].map(el => el.getAttribute('data-message-id'))
    expect(ids()).toEqual(['turn:1', '1'])
    // The run goes on: the new rows are known by their own place in the log, past the end's.
    rerender(<EventList events={[...events, prompt('second'), reply('two')]} stick={false} />)
    expect(ids()).toEqual(['turn:1', '1', 'turn:2', '4'])
  })

  test('the live line keeps its place when it has nothing to say: nothing under it moves when the turn ends', () => {
    const events = [prompt('first'), reply('one')]
    const { rerender } = render(<EventList events={events} working stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeTruthy()
    rerender(<EventList events={[...events, { kind: 'end', ok: true } as RunEvent]} stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeNull()
  })

  test('a main agent blocked on its subagents has no live line; once one ended and it thinks again, the line is back', () => {
    const ev = (event: Extract<RunEvent, { kind: 'driver' }>['event'], at: string): RunEvent => ({ kind: 'driver', event, at: `2026-10-01T10:${at}.000Z` })
    const events = [
      ev({ type: 'start', prompt: 'two subagents' }, '00:00'),
      ev({ type: 'text', text: "I'll start both." }, '00:02'),
      ev({ type: 'action', label: 'Agent', id: 'a' }, '00:03'),
      ev({ type: 'subagent', id: 'a', status: 'working', name: 'Summarize README' }, '00:03'),
    ]
    const { rerender } = render(<EventList events={events} working stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeNull()
    const woke = [...events, ev({ type: 'subagent', id: 'a', status: 'ended' }, '00:10'), ev({ type: 'output', id: 'a', text: 'Two lines.' }, '00:10'), ev({ type: 'thinking' }, '00:11')]
    rerender(<EventList events={woke} working stick={false} />)
    expect(screen.getByTestId('live-line').querySelector('[role="status"]')).toBeTruthy()
  })
})

// What the chat says in place of the line that was above the message box.
describe('EventList queued messages', () => {
  const ids = () => Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.getAttribute('data-message-id'))
  const prompt: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
  const said: RunEvent = { kind: 'driver', event: { type: 'text', text: 'Hello.' } }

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
    const { DaemonDown } = await import('../lib/use-daemon-health.js')
    render(
      <DaemonDown.Provider value>
        <EventList events={[prompt, said]} working queued={[{ id: 'm1', text: 'and then this', onSendNow: vi.fn(), onEdit: vi.fn() }]} stick={false} />
      </DaemonDown.Provider>,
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
    expect(viewport().className.split(' ')).not.toContain('scroll-smooth')
    await waitFor(() => expect(viewport().className.split(' ')).toContain('scroll-smooth'))
    rerender(<EventList events={[prompt, said, { kind: 'end', ok: true }]} stick />)
    await waitFor(() => expect(viewport().className.split(' ')).not.toContain('scroll-smooth'))
  })

  test('a message the agent read as it worked is my message where it landed, between its steps', () => {
    const events: RunEvent[] = [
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
  const prompt = (text: string, seconds: number): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt: text }, at: at(seconds) })
  const ran = (id: string, seconds: number): RunEvent => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: `echo ${id}`, id }, at: at(seconds) })
  const said = (text: string, seconds: number): RunEvent => ({ kind: 'driver', event: { type: 'text', text }, at: at(seconds) })
  const settled = (seconds: number): RunEvent => ({ kind: 'driver', event: { type: 'result', text: '' }, at: at(seconds) })
  const turn = [prompt('go', 0), said('Looking at it.', 5), ran('one', 10), said('Half way.', 60), ran('two', 70), said('All done.', 130), settled(131)]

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

  test('a turn of one answer and no step has no line', () => {
    render(<EventList events={[prompt('hi', 0), said('Hello.', 2), settled(3)]} stick={false} />)
    expect(screen.queryByRole('button', { name: /^Worked/ })).toBeNull()
    expect(screen.getByText('Hello.')).toBeTruthy()
  })
})

// A row for each file a turn's edits changed, at the end of the turn.
describe('EventList changed files', () => {
  const ids = () => Array.from(document.querySelectorAll('[data-message-id]')).map(n => n.getAttribute('data-message-id'))
  const prompt = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
  const said: RunEvent = { kind: 'driver', event: { type: 'text', text: 'Done.' } }
  // How a turn settles, the last line of an ended one.
  const settled: RunEvent = { kind: 'driver', event: { type: 'result', text: 'Done.' } }
  const WS = '/repo/.branches/agent-1'
  const edit = (id: string, path: string, added: number, removed: number): RunEvent[] => [
    { kind: 'driver', event: { type: 'action', label: 'Edit', detail: path, id } },
    { kind: 'driver', event: { type: 'output', id, text: 'ok', changed: [{ path, added, removed }] } },
  ]
  const rows = () => screen.queryAllByRole('list', { name: 'Files changed' }).map(list => list.textContent)

  test('an ended turn\'s files are a row each right after its last row, before the next prompt; the last turn\'s close the chat', () => {
    const events = [prompt('go'), ...edit('c1', `${WS}/A.md`, 2, 1), { ...said }, prompt('more'), ...edit('c2', `${WS}/src/b.ts`, 5, 0), { ...said }, settled]
    render(<EventList events={events} setup={{ workspace: WS }} stick={false} />)
    // Each ended turn is its line and what the agent said last; the steps are behind the line.
    expect(ids()).toEqual(['turn:1', 'fold-turn:1', '3', 'changes-turn:2', 'turn:2', 'fold-turn:2', '7', 'changes-last'])
    // Opened, the first turn's work opens with the session's set-up: no row of its own.
    fireEvent.click(screen.getAllByRole('button', { name: /^Worked/ })[0]!)
    expect(ids().slice(0, 4)).toEqual(['turn:1', 'fold-turn:1', '1', '3'])
    expect(rows()).toEqual(['A.md+2 −1', 'b.ts+5 −0'])
  })

  test('a turn that ended on its files has its copy and time under their card, as Claude Code puts them, and none under what was said', () => {
    const at = '2026-09-25T10:04:05.000Z'
    const events = [prompt('go'), ...edit('c1', `${WS}/A.md`, 2, 1), { ...said, at }, prompt('more'), ...edit('c2', `${WS}/b.ts`, 5, 0), { ...said, at }, settled]
    render(<EventList events={events} setup={{ workspace: WS }} stick={false} />)
    const rowOf = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement
    for (const id of ['changes-turn:2', 'changes-last']) {
      expect(within(rowOf(id)).getByRole('button', { name: 'Copy this message' })).toBeTruthy()
      expect(rowOf(id).querySelector('time')?.getAttribute('datetime')).toBe(at)
    }
    for (const id of ['3', '7']) expect(within(rowOf(id)).queryByRole('button', { name: 'Copy this message' })).toBeNull()
  })

  test('while the agent works on a turn, that turn\'s files are not listed yet', () => {
    const events = [prompt('go'), ...edit('c1', `${WS}/A.md`, 2, 1), said, settled]
    const { rerender } = render(<EventList events={events} working stick={false} />)
    expect(rows()).toEqual([])
    rerender(<EventList events={events} stick={false} />)
    expect(rows()).toHaveLength(1)
  })

  test("a turn's card closes it: drawn only once its log says it ended, whatever said the agent stopped, never with its new lines coming in above it", () => {
    // The page read the agent as stopped (a list of runs read late) while its turn went on: the card stood at the
    // chat's end and each new line came in above it, reading as a finished message with text inserted before it.
    const going = [prompt('go'), ...edit('c1', `${WS}/A.md`, 2, 1), said, ...edit('c2', `${WS}/b.ts`, 1, 0)]
    const { rerender } = render(<EventList events={going} stick={false} />)
    expect(rows()).toEqual([])
    rerender(<EventList events={[...going, { kind: 'driver', event: { type: 'text', text: 'Now the tests.' } }]} stick={false} />)
    expect(rows()).toEqual([])
    // The turn settles: its card closes the chat, under its last words.
    const ended = [...going, { kind: 'driver', event: { type: 'text', text: 'Now the tests.' } } as RunEvent, settled]
    rerender(<EventList events={ended} stick={false} />)
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatch(/A\.md\+2 −1.*b\.ts\+1 −0/)
    expect(ids().at(-1)).toBe('changes-last')
    // A message on its way whose run already began its turn: that turn's files wait for its end too.
    rerender(<EventList events={[...ended, prompt('and more'), ...edit('c3', `${WS}/c.ts`, 3, 0)]} sending="and more" working stick={false} />)
    expect(ids().filter(id => id?.startsWith('changes-'))).toEqual(['changes-turn:2'])
  })

  test('a turn whose last words are still coming in word by word has no card of its files and no copy yet: they come once the words are all there', async () => {
    // Seen on experiment (12-06): the card of the turn's files stood under an answer whose text was still growing above it.
    const media = window.matchMedia
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
    const long = 'All five tasks are done and pushed. '.repeat(12)
    const answer: RunEvent = { kind: 'driver', event: { type: 'text', text: long }, at: '2026-09-25T10:04:05.000Z' }
    const going = [prompt('go'), ...edit('c1', `${WS}/A.md`, 2, 1)]
    // The answer is written on the live line; then the turn settles while its words are still coming.
    const { rerender } = render(<EventList events={going} working writing={long} setup={{ workspace: WS }} stick={false} />)
    rerender(<EventList events={[...going, answer, { kind: 'driver', event: { type: 'result', text: long } }]} setup={{ workspace: WS }} stick={false} />)
    const copies = () => screen.queryAllByRole('button', { name: 'Copy this message' }).length
    const before = copies()
    expect(rows()).toEqual([])
    await waitFor(() => expect(rows()).toEqual(['A.md+2 −1']), { timeout: 4000 })
    // The answer's own copy, under its card.
    expect(copies()).toBe(before + 1)
    window.matchMedia = media
  })

  test('a message just sent leaves the ended turn\'s files where they were, above it: they do not go and come back', () => {
    const events = [prompt('go'), ...edit('c1', `${WS}/A.md`, 2, 1), said, settled]
    const { rerender } = render(<EventList events={events} stick={false} />)
    expect(ids()).toEqual(['turn:1', 'fold-turn:1', '3', 'changes-last'])
    rerender(<EventList events={events} sending="and more" working stick={false} />)
    // Under the message, the line of the turn that began: "Working for".
    expect(ids()).toEqual(['turn:1', 'fold-turn:1', '3', 'changes-last', 'turn:2', 'fold-turn:2'])
    expect(rows()).toEqual(['A.md+2 −1'])
    // Its own prompt line arrives: the same rows, above it.
    rerender(<EventList events={[...events, prompt('and more')]} working stick={false} />)
    expect(ids()).toEqual(['turn:1', 'fold-turn:1', '3', 'changes-turn:2', 'turn:2'])
    expect(rows()).toEqual(['A.md+2 −1'])
  })

  test("the folded line of the turn's calls counts the commands and names the edited file; inside, the edit has its size", () => {
    const events = [prompt('go'), { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls', id: 'b1' } } as RunEvent, ...edit('c1', `${WS}/A.md`, 2, 1), said, settled]
    render(<EventList events={events} setup={{ workspace: WS }} stick={false} />)
    fireEvent.click(screen.getByRole('button', { name: /^Worked/ }))
    const line = screen.getByRole('button', { name: 'Ran a command, edited A.md' }).parentElement!
    expect(line.textContent).toBe('Ran a command, edited A.md+2−12 added, 1 removed')
    fireEvent.click(line)
    expect(screen.getByRole('button', { name: 'Updated A.md' }).parentElement!.textContent).toBe('UpdatedA.md+2−12 added, 1 removed')
  })

  test('a turn that edited no file has no such row', () => {
    render(<EventList events={[prompt('go'), said]} stick={false} />)
    expect(rows()).toEqual([])
  })

  test('a click on a file\'s row asks for the file by its path in the checkout; with no way to show it the row is no button', () => {
    const onOpenChange = vi.fn()
    const events = [prompt('go'), ...edit('c1', `${WS}/docs/A.md`, 2, 1), said, settled]
    const { rerender } = render(<EventList events={events} setup={{ workspace: WS }} onOpenChange={onOpenChange} stick={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show the change to A.md' }))
    expect(onOpenChange.mock.calls).toEqual([['docs/A.md']])
    rerender(<EventList events={events} setup={{ workspace: WS }} stick={false} />)
    expect(screen.queryByRole('button', { name: 'Show the change to A.md' })).toBeNull()
  })
})

// A message sent after a turn ended: the run writes its prompt line seconds later, and Claude Code
// on the web shows its moving line the moment the message is sent.
describe('EventList a message just sent', () => {
  const done: RunEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'go' }, at: '2026-11-04T10:00:00.000Z' },
    { kind: 'driver', event: { type: 'text', text: 'did it' }, at: '2026-11-04T10:00:05.000Z' },
    { kind: 'driver', event: { type: 'result', text: '' }, at: '2026-11-04T10:00:06.000Z' },
  ]

  test('shows the moving line at once, with no tokens of the turn before', () => {
    render(<EventList events={done} working sending="and again" stick={false} />)
    const line = screen.getByTestId('live-line')
    expect(line.querySelector('.dot-wave')).not.toBeNull()
    expect(line.textContent).not.toMatch(/tokens/)
  })

  test('counts from the send, and goes on counting when the run writes its prompt line and its first thought', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-04T10:01:00.000Z'))
    const { rerender } = render(<EventList events={done} working sending="and again" stick={false} />)
    vi.setSystemTime(new Date('2026-11-04T10:01:07.000Z'))
    const again: RunEvent[] = [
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
  const waiting: RunEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'run the tests' }, at: '2026-11-21T19:13:00.000Z' },
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'pnpm test > /tmp/test.log 2>&1', id: 'toolu_1' }, at: '2026-11-21T19:13:09.000Z' },
    { kind: 'driver', event: { type: 'output', id: 'toolu_1', text: 'Command running in background with ID: b1.' }, at: '2026-11-21T19:13:10.000Z' },
    { kind: 'driver', event: { type: 'text', text: 'Waiting for the tests.' }, at: '2026-11-21T19:13:11.000Z' },
    { kind: 'driver', event: { type: 'background', tasks: [{ id: 'b1', description: 'Run the tests', command: 'pnpm test > /tmp/test.log 2>&1', since: '2026-11-21T19:13:10.000Z' }] }, at: '2026-11-21T19:13:12.000Z' },
  ]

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
      const woke: RunEvent[] = [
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
    const two: RunEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'b2', command: 'node dist/bin.js', since: '2026-11-21T19:20:00.000Z' }, { id: 'b1', command: 'pnpm test', since: '2026-11-21T19:13:10.000Z' }] } }
    render(<EventList events={[...waiting, two]} working stick={false} />)
    const line = screen.getByTestId('live-line')
    expect(line.textContent).toContain('Waiting on 2 background commands:')
    expect(line.textContent).toContain('pnpm test')
    expect(line.textContent).toContain('and 1 more')
  })

  test('says nothing of it once the run is over', () => {
    render(<EventList events={waiting} stick={false} />)
    expect(screen.queryByText(/Waiting on/)).toBeNull()
  })
  test("a subagent the CLI lists among its background tasks is the subagent's row, no command", () => {
    const subagent: RunEvent = { kind: 'driver', event: { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Review the diff', task: 'aac4' } }
    const both: RunEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'aac4', description: 'Review the diff', since: '2026-11-21T19:13:10.000Z' }, { id: 'b1', command: 'pnpm test', since: '2026-11-21T19:13:10.000Z' }] } }
    expect(backgroundWait([...waiting, subagent, both])?.map(task => task.id)).toEqual(['b1'])
    const onlySubagent: RunEvent = { kind: 'driver', event: { type: 'background', tasks: [{ id: 'aac4', since: '2026-11-21T19:13:10.000Z' }] } }
    expect(backgroundWait([...waiting, subagent, onlySubagent])).toBeUndefined()
  })

  test('the commands that finished while the agent waits are counted, also once none runs; none once the agent is awake', () => {
    const task = (id: string) => ({ id, command: id, since: '2026-11-21T19:13:10.000Z' })
    const prompt: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'go' } }
    const two: RunEvent = { kind: 'driver', event: { type: 'background', tasks: [task('dev'), task('watch')] } }
    const one: RunEvent = { kind: 'driver', event: { type: 'background', tasks: [task('watch')] } }
    const none: RunEvent = { kind: 'driver', event: { type: 'background', tasks: [] } }
    const stopped: RunEvent = { kind: 'driver', event: { type: 'notice', message: 'Background task stopped · dev' } }
    expect(backgroundFinished([prompt, two])).toBe(0)
    expect(backgroundFinished([prompt, two, stopped, one])).toBe(1)
    expect(backgroundFinished([prompt, two, stopped, one, none])).toBe(2)
    expect(backgroundFinished([prompt, two, none, { kind: 'driver', event: { type: 'text', text: 'They ended.' } }])).toBe(0)
    // A new turn counts its own.
    expect(backgroundFinished([prompt, two, one, prompt])).toBe(0)
  })
})

describe('the quota readings in the chat', () => {
  const reading = (status: string, percentUsed: number, window = 'seven_day'): RunEvent => ({ kind: 'driver', event: { type: 'rate-limit', limit: { status, window, resetsAt: Date.UTC(2026, 11, 8, 17), windows: [{ window, percentUsed, resetsAt: Date.UTC(2026, 11, 8, 17) }] } } })
  test('a reading is a row only where it says a change: one "running low" for a run of them, again once it was allowed between, and when it is used up', () => {
    const steps: RunEvent[] = [reading('allowed', 59), reading('allowed_warning', 60), reading('allowed_warning', 61), reading('allowed_warning', 61), reading('rejected', 100), reading('allowed', 10), reading('allowed_warning', 70)]
    const shown = quotaChanges(steps)
    expect(steps.map(step => shown.has(step))).toEqual([false, true, false, false, true, false, true])
    expect(quotaNow(steps)).toEqual({ window: 'seven_day', status: 'allowed_warning', percentUsed: 70, resetsAt: Date.UTC(2026, 11, 8, 17) })
  })

  test('the chat says "running low" once between the steps of a turn, not after each', () => {
    const step = (label: string): RunEvent => ({ kind: 'driver', event: { type: 'action', label } })
    render(<EventList events={[reading('allowed_warning', 60), step('Read a.ts'), reading('allowed_warning', 61), step('Read b.ts'), reading('allowed_warning', 61)]} stick={false} />)
    expect(screen.getAllByText(/quota is running low/)).toHaveLength(1)
  })
})
