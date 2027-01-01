import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import type { SessionOptions } from '../../../src/session-options.js'

// The two writes this component makes: what the person says to the session, and the slot's Stop (#1455).
const sendMessage = vi.hoisted(() => vi.fn())
const sendStop = vi.hoisted(() => vi.fn())
vi.mock('../../parts/server.js', () => ({ sessionsServer: { agents: async () => [], naming: async () => true, profileDefaults: async () => ({}) }, projectSessions: { message: sendMessage, stop: sendStop } }))
// The "Auto" menu is tested on its own; here a stand-in says the pick it shows and offers a pick.
vi.mock('../../parts/AutoMenu.js', () => ({
  autoSaid: (publish: string, _levels: unknown, target?: { into: string }) => `auto ${publish}${target ? ` → ${target.into}` : ''}`,
  useAutoLevels: () => [],
  IN_FOLDER: [{ id: 'folder', label: 'Project’s folder' }],
  AutoMenu: ({ publish, onPublish, levels }: { publish: string; onPublish: (pick: string) => void; levels: { id: string }[] }) => (
    <span>
      Auto: {publish}
      {levels.length > 0 && ` of ${levels.map(level => level.id).join(', ')}`}
      <button type="button" onClick={() => onPublish('pr')}>pick Open PR</button>
      <button type="button" onClick={() => onPublish('commit')}>pick Commit</button>
    </span>
  ),
}))
vi.mock('../lib/use-project-remote.js', () => ({ useProjectRemote: () => ({ remote: true }) }))

// The Composer is exercised by its own tests; here it only has to hand back a submit and report
// the props this component sets on it.
const box = vi.hoisted(() => ({ clear: vi.fn((): unknown => ({ text: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }] }, attachments: [] })), restore: vi.fn(), focus: vi.fn(), edit: vi.fn(), append: vi.fn() }))
vi.mock('./Composer.js', async () => {
  const { forwardRef, useImperativeHandle } = await import('react')
  const Composer = forwardRef((props: any, ref: any) => {
    useImperativeHandle(ref, () => box)
    return (
    <div>
      <button type="button" disabled={props.busy} onClick={() => props.onSubmit('hello', { later: false, attachments: [] })}>
        submit
      </button>
      <button type="button" disabled={props.busy} onClick={() => props.onSubmit('hello', { later: true, attachments: [] })}>
        submit later
      </button>
      <button type="button" disabled={props.busy} onClick={() => props.onSubmit('and this?', { later: false, attachments: [`${'a'.repeat(64)}.png`] })}>
        submit with image
      </button>
      {props.notes}
      <span data-testid="composer-props">
        {JSON.stringify({ inAgent: props.inAgent, label: props.submitLabel, queueLabel: props.queueLabel, busyLabel: props.submitBusyLabel, placeholder: props.placeholder, autoFocus: props.autoFocus })}
      </span>
      {/* The empty-box slot control (#1455), rendered so the Stop/Resume tests can press it. */}
      {props.idleControl}
      <span data-testid="composer-setup" data-said={props.setup?.said} data-warn={props.setup?.warn === true}>{props.setup?.lines}</span>
      <span data-testid="composer-controls">{props.controls}</span>
      <span data-testid="composer-files">{props.attached?.join(', ')}</span>
      <span data-testid="composer-row-end">{props.rowEnd}</span>
      <span data-testid="composer-on-box">{props.onBox}</span>
    </div>
    )
  })
  return { Composer }
})

const { SessionComposer } = await import('./SessionComposer.js')
import type { GiveBack } from './SessionComposer.js'
const { keepDraft, keptDraft } = await import('../../../../ui/dashboard/lib/draft-handoff.js')
const { dropSentPick, keepSentPick, sentOptions, setNextOptions, useRecordedOptions } = await import('../lib/next-options.js')
const { ConfirmDialog } = await import('../../../../ui/dashboard/components/ui/confirm-dialog.js')

function renderComposer(over: Partial<Parameters<typeof SessionComposer>[0]> = {}) {
  const onContinued = vi.fn()
  render(<SessionComposer projectId="p1" sessionId="session-1" live files={[]} onContinued={onContinued} {...over} />)
  return { onContinued }
}

const props = (): { inAgent: boolean; label: string; queueLabel?: string; busyLabel: string; placeholder: string; autoFocus?: boolean } =>
  JSON.parse(screen.getByTestId('composer-props').textContent ?? '{}')

beforeEach(() => {
  sendMessage.mockReset()
  sendStop.mockReset()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// The empty box's submit slot holds Stop while the agent is live, and nothing (the launcher
// collapse) once it ended, however it ended: a message continues it.
// The box sits in the chat's column: centered, at the transcript's width.
describe('SessionComposer column', () => {
  test('the box is centered at the transcript\'s column width', () => {
    const { container } = render(<SessionComposer projectId="p1" sessionId="session-1" live files={[]} />)
    const box = container.firstElementChild!
    expect(box.className).toContain('mx-auto')
    expect(box.className).toContain('max-w-3xl')
  })
})

describe('SessionComposer: what the session says at its box', () => {
  test('its next step goes to the composer: the step\'s label for the right end of the row under the box, its card for the box', () => {
    renderComposer({ step: { label: <span>the step's label</span>, card: <span>the step's card</span> } })
    expect(screen.getByTestId('composer-row-end').textContent).toBe("the step's label")
    expect(screen.getByTestId('composer-on-box').textContent).toBe("the step's card")
  })
})

describe('SessionComposer row under the box', () => {
  test('the launcher\'s gear, line for line in its places, the session\'s own said and not offered: Auto; the files picked are chips in the box, nothing of the caller\'s after the gear', () => {
    const contextSet = { context: new Set(['src/app.ts']), add: vi.fn(), remove: vi.fn(), toggle: vi.fn(), reset: vi.fn() }
    renderComposer({ publish: 'pr', contextSet })
    expect(screen.getByTestId('composer-setup').textContent).toBe('Auto: prpick Open PRpick Commit')
    expect(screen.getByTestId('composer-files').textContent).toBe('src/app.ts')
    expect(screen.getByTestId('composer-controls').textContent).toBe('')
  })

  test("a session with no project: Auto for its copies of repos in the gear; no file Context after it, the repos being a module's control", () => {
    renderComposer({ projectId: 'session' })
    expect(screen.getByTestId('composer-setup').textContent).toBe('Auto: nothingpick Open PRpick Commit')
    expect(screen.getByTestId('composer-controls').textContent).toBe('')
  })

  test("a session in the project's folder has the folder alone in \"When it finishes\": it has no branch to take its work further", () => {
    renderComposer({ options: { 'git-branches': { worksIn: 'folder' } }, publish: 'commit' })
    expect(screen.getByTestId('composer-setup').textContent).toBe('Auto: folder of folderpick Open PRpick Commit')
  })

  test("the gear's hover says the setup with its menu shut: the level", () => {
    renderComposer({ publish: 'pr' })
    expect(screen.getByTestId('composer-setup').dataset.said).toBe('auto pr')
    cleanup()
    renderComposer()
    expect(screen.getByTestId('composer-setup').dataset.said).toBe('auto nothing')
    // No project: the level is said all the same, for the repos a module's control gives it.
    cleanup()
    renderComposer({ projectId: 'session' })
    expect(screen.getByTestId('composer-setup').dataset.said).toBe('auto nothing')
    expect(screen.getByTestId('composer-setup').dataset.warn).toBe('false')
  })
})

describe('SessionComposer box', () => {
  test('a session opened takes what is typed next in its box; on a phone it waits for a tap', () => {
    renderComposer()
    expect(props().autoFocus).toBe(true)
    cleanup()
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    try {
      renderComposer()
      expect(props().autoFocus).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('the box says what sending does, live or ended, in one short line', () => {
    renderComposer()
    // A working agent: the keys, as Claude Code's box says them.
    expect(props().placeholder).toMatch(/^Enter to send now, (⌘Enter|Ctrl\+Enter) to queue$/)
    cleanup()
    renderComposer({ live: false })
    expect(props().placeholder).toBe('Message the agent to continue it…')
    cleanup()
    // Ended on a question its card asks: a message answers it.
    renderComposer({ live: false, asked: true })
    expect(props().placeholder).toBe('Or answer in your own words…')
  })

  test('a working agent is sent to now or queued for after its turn, by two presses; an ended one is only sent to', () => {
    renderComposer()
    expect(props().label).toBe('Send now')
    expect(props().queueLabel).toBe('Queue')
    cleanup()
    renderComposer({ live: false })
    expect(props().label).toBe('Send')
    expect(props().queueLabel).toBeUndefined()
  })

  test('on a touch screen the box names no keys', () => {
    const matchMedia = window.matchMedia
    window.matchMedia = (query: string) => ({ ...matchMedia(query), matches: query === '(pointer: coarse)' || matchMedia(query).matches })
    try {
      renderComposer()
      expect(props().placeholder).toBe('Message the agent…')
    } finally {
      window.matchMedia = matchMedia
    }
  })

  test("on a phone's width the box names no keys either: they would not fit", () => {
    const matchMedia = window.matchMedia
    window.matchMedia = (query: string) => ({ ...matchMedia(query), matches: query === '(width < 48rem)' || matchMedia(query).matches })
    try {
      renderComposer()
      expect(props().placeholder).toBe('Message the agent…')
    } finally {
      window.matchMedia = matchMedia
    }
  })
})

describe('SessionComposer slot control (#1455)', () => {
  test('a live session offers Stop in the slot, and pressing it stops this session', async () => {
    sendStop.mockResolvedValue({ ok: true })
    renderComposer({ sessionId: 'session-stopped' })
    const stop = screen.getByRole('button', { name: 'Stop agent' })
    fireEvent.click(stop)
    await waitFor(() => expect(sendStop).toHaveBeenCalledWith('p1', { sessionId: 'session-stopped' }))
    // A landed Stop must not be re-fireable while the end event is still in flight: the button
    // waits ("Stopping…") until `live` flips, and takes no second press.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop agent' }).getAttribute('aria-disabled')).toBe('true'))
    fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }))
    expect(sendStop).toHaveBeenCalledTimes(1)
  })

  test('the second click of a double click on Send lands on Stop, and stops nothing; a click later does', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    sendStop.mockResolvedValue({ ok: true })
    const clock = vi.spyOn(Date, 'now')
    try {
      clock.mockReturnValue(10_000)
      renderComposer({ sessionId: 'session-double' })
      fireEvent.click(screen.getByRole('button', { name: 'submit' }))
      clock.mockReturnValue(10_200)
      fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }))
      await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1))
      expect(sendStop).not.toHaveBeenCalled()
      clock.mockReturnValue(10_600)
      fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }))
      expect(sendStop).toHaveBeenCalledWith('p1', { sessionId: 'session-double' })
    } finally {
      clock.mockRestore()
    }
  })

  test('a Stop that reached nothing says why, and Stop is offered again', async () => {
    sendStop.mockResolvedValue({ ok: false, error: 'The session had already ended.' })
    renderComposer({ sessionId: 'session-refused' })
    fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'The session had already ended.')
    expect(screen.getByRole('button', { name: 'Stop agent' }).getAttribute('aria-disabled')).toBeNull()
  })

  test('a message sent while a Stop is on its way says so to the page, which waits before it takes it for one the session never read', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    sendStop.mockResolvedValue({ ok: true })
    const onQueued = vi.fn()
    renderComposer({ sessionId: 'session-stopping', onQueued })
    fireEvent.click(screen.getByRole('button', { name: 'submit' }))
    await waitFor(() => expect(onQueued).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'submit' }))
    await waitFor(() => expect(onQueued).toHaveBeenCalledTimes(2))
    expect(onQueued.mock.calls.map(([message]) => message.stopping)).toEqual([undefined, true])
  })

  test('the Stopping… latch releases when the stop lands, so a continued session gets a working Stop again', async () => {
    // A message continues the SAME agent (#762) — same id — so a latch keyed to the session id alone
    // re-engaged on the resumed session and froze its Stop as a disabled spinner.
    sendStop.mockResolvedValue({ ok: true })
    const ui = (live: boolean) => <SessionComposer projectId="p1" sessionId="session-continued" live={live} files={[]} />
    const { rerender } = render(ui(true))
    fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop agent' }).getAttribute('aria-disabled')).toBe('true'))
    rerender(ui(false)) // the end lands: the session is no longer live
    rerender(ui(true)) // the resume brings the same session back
    expect(screen.getByRole('button', { name: 'Stop agent' }).getAttribute('aria-disabled')).toBeNull()
  })

  test('a Stop that failed says so and can be pressed again, by the button or by Esc', async () => {
    sendStop.mockRejectedValueOnce('offline').mockResolvedValue(undefined)
    renderComposer()
    fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not stop the agent.'))
    expect((screen.getByRole('button', { name: 'Stop agent' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(sendStop).toHaveBeenCalledTimes(2))
  })

  test('while OpenAgent is not answering, Stop is off, and Esc stops nothing', async () => {
    const { OpenAgentDownContext } = await import('../../../../ui/dashboard/lib/use-openagent-health.js')
    render(
      <OpenAgentDownContext.Provider value>
        <SessionComposer projectId="p1" sessionId="session-1" live files={[]} />
      </OpenAgentDownContext.Provider>,
    )
    expect((screen.getByRole('button', { name: 'Stop agent' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(sendStop).not.toHaveBeenCalled()
  })

  test('an ended session offers nothing in the slot, a stopped one too: a message continues it', () => {
    renderComposer({ live: false })
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Stop agent' })).toBeNull()
  })

  test('Esc stops a live session, as in Claude Code, unless a question or the box took it', async () => {
    // The clock alone is stood in for: a double press is told by it.
    vi.useFakeTimers({ toFake: ['Date'] })
    sendStop.mockResolvedValue({ ok: true })
    renderComposer({ sessionId: 'session-esc' })
    // A question over the session: the key is its Cancel.
    const question = render(<ConfirmDialog open onOpenChange={() => {}} title="Delete this session?" body="It goes for good." confirmLabel="Delete" />)
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(sendStop).not.toHaveBeenCalled()
    question.unmount()
    // What has an Esc of its own has the keyboard (the agent's browser, a design): the key is its.
    const own = document.createElement('div')
    own.setAttribute('data-own-escape', '')
    own.innerHTML = '<button></button>'
    vi.setSystemTime(Date.now() + 600)
    document.body.appendChild(own)
    fireEvent.keyDown(own.firstElementChild!, { key: 'Escape' })
    expect(sendStop).not.toHaveBeenCalled()
    own.remove()
    // The box's own suggestions are open: the key closes them, and stops nothing.
    const box = document.createElement('div')
    box.className = 'ProseMirror'
    box.setAttribute('aria-expanded', 'true')
    document.body.appendChild(box)
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(sendStop).not.toHaveBeenCalled()
    // Closed, an Esc straight after the one that closed them is the same press, said twice; so is a key held down.
    box.setAttribute('aria-expanded', 'false')
    box.addEventListener('keydown', event => event.preventDefault())
    fireEvent.keyDown(box, { key: 'Escape' })
    vi.setSystemTime(Date.now() + 600)
    fireEvent.keyDown(box, { key: 'Escape', repeat: true })
    expect(sendStop).not.toHaveBeenCalled()
    // A press of its own in the box stops the agent, even when the box takes the key.
    fireEvent.keyDown(box, { key: 'Escape' })
    await waitFor(() => expect(sendStop).toHaveBeenCalledWith('p1', { sessionId: 'session-esc' }))
    box.remove()
    sendStop.mockClear()
    cleanup()
    sendStop.mockReset()
    renderComposer({ live: false })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(sendStop).not.toHaveBeenCalled()
  })
})

describe('SessionComposer, live (#714)', () => {
  test('nothing is said above the box, whatever the agent\'s state: the chat says it', () => {
    const states: Partial<Parameters<typeof SessionComposer>[0]>[] = [
      {},
      { live: false },
    ]
    for (const state of states) {
      const { container } = render(<SessionComposer projectId="p1" sessionId="session-1" live files={[]} {...state} />)
      expect(container.querySelector('p')).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()
      cleanup()
    }
  })

  test('a submit goes to the session as a message named by an id, and the page is told it waits to be read', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    const onQueued = vi.fn()
    const { onContinued } = renderComposer({ onQueued })
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', text: 'hello', id: expect.any(String) }))
    const id = (sendMessage.mock.calls[0]![1] as { id: string }).id
    await waitFor(() => expect(onQueued).toHaveBeenCalledWith({ id, text: 'hello', later: false }))
    // The session was live already: nothing was started, so the shell is told nothing.
    expect(onContinued).not.toHaveBeenCalled()
  })

  test("what the session's controls changed goes with the next message, a Context picked on its meter too (#2598), and is dropped once it went", async () => {
    sendMessage.mockResolvedValue({ ok: true })
    const options = { 'agent-driver': { driver: 'claude-code', context: 500_000 } }
    renderComposer({ options })
    // As the Activity panel's Context meter picks it, for the same session.
    act(() => setNextOptions('p1', 'session-1', { 'agent-driver': { driver: 'claude-code', context: 1_000_000 } }))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', text: 'hello', id: expect.any(String), options: { 'agent-driver': { driver: 'claude-code', context: 1_000_000 } } }))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2))
    expect(sendMessage.mock.calls[1]![1]).toEqual({ sessionId: 'session-1', text: 'hello', id: expect.any(String) })
  })

  test('the model and the effort go with a message only once one of them changed: the session goes on with what a message names, and ends a turn for it (#3004)', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    const options = { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 500_000 } }
    renderComposer({ options })
    act(() => setNextOptions('p1', 'session-1', { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', context: 200_000 } }))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', text: 'hello', id: expect.any(String), options: { 'agent-driver': { driver: 'claude-code', context: 200_000 } } }))
    act(() => setNextOptions('p1', 'session-1', { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'low', context: 500_000 } }))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2))
    expect(sendMessage.mock.calls[1]![1]).toEqual({ sessionId: 'session-1', text: 'hello', id: expect.any(String), options: { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'low', context: 500_000 } } })
  })

  test('a model picked with a message queued behind the turn stays in view until the session takes it, so an effort picked meanwhile goes with it, not with the model before; taken back, it is gone (#3004)', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    const recorded = { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }
    renderComposer({ options: recorded })
    act(() => setNextOptions('p1', 'session-1', { 'agent-driver': { driver: 'claude-code', model: 'fable', effort: 'high' } }))
    fireEvent.click(screen.getByText('submit later'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1))
    const id = (sendMessage.mock.calls[0]![1] as { id: string }).id
    // The record says Opus until the turn ends: the box shows the pick, and compares the next one with it.
    const shown = renderHook(({ options }) => useRecordedOptions('p1', 'session-1', options), { initialProps: { options: recorded as SessionOptions } })
    await waitFor(() => expect(shown.result.current?.['agent-driver']).toEqual({ driver: 'claude-code', model: 'fable', effort: 'high' }))
    expect(sentOptions({ 'agent-driver': { driver: 'claude-code', model: 'fable', effort: 'low' } }, shown.result.current)).toEqual({ 'agent-driver': { driver: 'claude-code', model: 'fable', effort: 'low' } })
    // Taken back before the turn ended: the session never had it.
    act(() => dropSentPick('p1', 'session-1', id))
    await waitFor(() => expect(shown.result.current).toBe(recorded))
    // Sent again and taken: the record says it, at the model's own level, and the box goes by the record again.
    keepSentPick('p1', 'session-1', id, { 'agent-driver': { driver: 'claude-code', model: 'fable' } }, recorded)
    await waitFor(() => expect(shown.result.current?.['agent-driver']).toEqual({ driver: 'claude-code', model: 'fable' }))
    const took = { 'agent-driver': { driver: 'claude-code', model: 'fable', effort: 'medium' } }
    shown.rerender({ options: took })
    await waitFor(() => expect(shown.result.current).toBe(took))
    shown.rerender({ options: recorded })
    expect(shown.result.current).toBe(recorded)
  })

  test('⌘Enter sends it for after the turn', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    const onQueued = vi.fn()
    renderComposer({ onQueued })
    fireEvent.click(screen.getByText('submit later'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', text: 'hello', id: expect.any(String), later: true }))
    await waitFor(() => expect(onQueued).toHaveBeenCalledWith(expect.objectContaining({ text: 'hello', later: true })))
  })

  test('the box is emptied as the message goes, so what is typed meanwhile stays; a refused one comes back to it', async () => {
    let answer: (outcome: unknown) => void = () => {}
    sendMessage.mockReturnValue(new Promise(resolve => (answer = resolve)))
    box.clear.mockClear()
    box.restore.mockClear()
    renderComposer()
    fireEvent.click(screen.getByText('submit'))
    expect(box.clear).toHaveBeenCalledTimes(1)
    act(() => answer({ ok: false, error: 'unknown session' }))
    // What the box held, as it handed it over (SessionComposer.editor.test.tsx: its chips and Context too).
    await waitFor(() => expect(box.restore).toHaveBeenCalledWith(box.clear.mock.results[0]!.value))
    expect(box.clear).toHaveBeenCalledTimes(1)
  })

  test('a refused message shows why, and is not reported as queued', async () => {
    sendMessage.mockResolvedValue({ ok: false, error: 'unknown session' })
    const onQueued = vi.fn()
    renderComposer({ onQueued })
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('unknown session'))
    expect(onQueued).not.toHaveBeenCalled()
  })
})

describe('SessionComposer, another session picked', () => {
  const composer = (sessionId: string) => <SessionComposer projectId="p1" sessionId={sessionId} live files={[]} />

  test('a send going and its refusal are its own session’s, the refusal said there however late it comes back', async () => {
    let answer: (outcome: unknown) => void = () => {}
    sendMessage.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const page = render(composer('session-1'))
    fireEvent.click(screen.getByText('submit'))
    expect((screen.getByText('submit') as HTMLButtonElement).disabled).toBe(true)
    page.rerender(composer('session-2'))
    expect((screen.getByText('submit') as HTMLButtonElement).disabled).toBe(false)
    await act(async () => answer({ ok: false, error: 'session A refused it' }))
    expect(screen.queryByRole('alert')).toBeNull()
    page.rerender(composer('session-1'))
    expect(screen.getByRole('alert').textContent).toBe('session A refused it')
  })

  test('a Stop that failed is said in its own session, not in the next one picked', async () => {
    sendStop.mockRejectedValueOnce(new Error('session A could not be stopped'))
    const page = render(composer('session-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('session A could not be stopped'))
    page.rerender(composer('session-2'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('a send refused once another session is shown gives its words back to its own session’s box, after what it holds, and leaves the shown box and its focus alone', async () => {
    let answer: (outcome: unknown) => void = () => {}
    sendMessage.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const page = render(composer('session-1'))
    fireEvent.click(screen.getByText('submit'))
    // Typed in session-1's box while the message went.
    keepDraft('p1:session-1', 'and one more thing')
    page.rerender(composer('session-2'))
    box.append.mockClear()
    box.restore.mockClear()
    box.focus.mockClear()
    await act(async () => answer({ ok: false, error: 'session A refused it' }))
    expect([box.append.mock.calls, box.restore.mock.calls, box.focus.mock.calls]).toEqual([[], [], []])
    page.rerender(composer('session-1'))
    // What session-1's box opens with (Composer's own test).
    expect(keptDraft('p1:session-1')).toBe('and one more thing\n\nhello')
  })

  test('a message to an ended session that met OpenAgent restarting goes once it is back, though the page was left meanwhile, and nothing goes back to the box', async () => {
    const { Unreachable } = await import('../../../../ui/dashboard/lib/rpc.js')
    sendMessage.mockRejectedValueOnce(new Unreachable()).mockResolvedValue({ ok: true })
    const onContinued = vi.fn()
    const page = render(<SessionComposer projectId="p1" sessionId="session-1" live={false} files={[]} onContinued={onContinued} />)
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1))
    // Another page opened, a moment after the send.
    page.unmount()
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2), { timeout: 4_000 })
    expect(sendMessage.mock.calls[1]).toEqual(['p1', { sessionId: 'session-1', text: 'hello' }])
    await waitFor(() => expect(onContinued).toHaveBeenCalledWith('hello'))
    expect(keptDraft('p1:session-1')).toBeUndefined()
  })

  test('a page reloaded while its message waits for OpenAgent leaves the message in the draft; one that is going, or went, does not', async () => {
    const { Unreachable } = await import('../../../../ui/dashboard/lib/rpc.js')
    let answer: (outcome: unknown) => void = () => {}
    sendMessage.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    render(<SessionComposer projectId="p1" sessionId="session-1" live files={[]} />)
    fireEvent.click(screen.getByText('submit'))
    // On its way, the browser sees it through.
    fireEvent(window, new Event('pagehide'))
    expect(keptDraft('p1:session-1')).toBeUndefined()
    await act(async () => answer({ ok: true }))
    sendMessage.mockRejectedValue(new Unreachable())
    fireEvent.click(screen.getByText('submit'))
    await act(async () => {})
    fireEvent(window, new Event('pagehide'))
    expect(keptDraft('p1:session-1')).toBe('hello')
  })

  test('a late successful Stop for A leaves B stoppable', async () => {
    let finish!: () => void
    sendStop.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const ui = (sessionId: string) => <SessionComposer projectId="p1" sessionId={sessionId} live files={[]} />
    const page = render(ui('A'))
    fireEvent.click(screen.getByRole('button', { name: 'Stop agent' }))
    page.rerender(ui('B'))
    expect((screen.getByRole('button', { name: 'Stop agent' }) as HTMLButtonElement).disabled).toBe(false)
    await act(async () => finish())
    expect((screen.getByRole('button', { name: 'Stop agent' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('SessionComposer, given back what the session never sent', () => {
  test('says the words were not sent and why, until the next message goes', async () => {
    const giveBack: { current: GiveBack | null } = { current: null }
    sendMessage.mockResolvedValue({ ok: true })
    renderComposer({ live: false, giveBack })
    expect(screen.queryByRole('status')).toBeNull()
    act(() => giveBack.current!('and add a test', undefined, 'stopped'))
    expect(screen.getByRole('status').textContent).toBe('Not sent: the session stopped first.')
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    act(() => giveBack.current!('and add a test', undefined, 'failed'))
    expect(screen.getByRole('status').textContent).toBe('Not sent: the session could not continue. Try sending it again.')
  })
})

describe('SessionComposer, ended (#720, #1774)', () => {
  test('the box\'s own words say the session can be continued, rather than leaving it a dead end', () => {
    renderComposer({ live: false })
    expect(props().placeholder).toMatch(/continue it/)
    expect(props().busyLabel).toBe('Continuing…')
  })

  test('a message\'s images go with it: to a working session, and shown waiting with it; to an ended session, and shown with it as it goes', async () => {
    const shot = `${'a'.repeat(64)}.png`
    sendMessage.mockResolvedValue({ ok: true })
    const onQueued = vi.fn()
    renderComposer({ onQueued })
    fireEvent.click(screen.getByText('submit with image'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', text: 'and this?', id: expect.any(String), images: [shot] }))
    await waitFor(() => expect(onQueued).toHaveBeenCalledWith({ id: expect.any(String), text: 'and this?', later: false, attachments: [shot] }))
    cleanup()
    sendMessage.mockClear()
    const onSending = vi.fn()
    renderComposer({ live: false, onSending })
    fireEvent.click(screen.getByText('submit with image'))
    expect(onSending).toHaveBeenCalledWith('and this?', [shot])
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', text: 'and this?', images: [shot] }))
  })

  test('a message sent to an ended session is not queued: it continues the session', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    const onQueued = vi.fn()
    const { onContinued } = renderComposer({ live: false, onQueued })
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(onContinued).toHaveBeenCalled())
    expect(onQueued).not.toHaveBeenCalled()
  })

  test('a send is the same message call: OpenAgent resumes the session, and the shell is told the session it was shown for goes on', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    const { onContinued } = renderComposer({ live: false })
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', text: 'hello' }))
    await waitFor(() => expect(onContinued).toHaveBeenCalledWith('hello'))
  })

  test('a refused resume shows why and moves nowhere', async () => {
    sendMessage.mockResolvedValue({ ok: false, error: 'the resume hook: no session session-1 in this project' })
    const { onContinued } = renderComposer({ live: false })
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('the resume hook: no session session-1 in this project'))
    expect(onContinued).not.toHaveBeenCalled()
  })
})

// An ended session's continuation takes seconds to write its first line: the message shows at once.
describe('SessionComposer sending to an ended session', () => {
  test('the message is handed to the feed before the send resolves', async () => {
    let resolve: (value: unknown) => void = () => {}
    sendMessage.mockReturnValue(new Promise(r => (resolve = r)))
    const onSending = vi.fn()
    renderComposer({ live: false, onSending })
    fireEvent.click(screen.getByRole('button', { name: 'submit' }))
    expect(onSending).toHaveBeenCalledWith('hello')
    resolve(undefined)
    await waitFor(() => expect(sendMessage).toHaveBeenCalled())
    expect(onSending).toHaveBeenCalledTimes(1)
  })

  test('a send that fails takes the message back', async () => {
    sendMessage.mockRejectedValue(new Error('nope'))
    const onSending = vi.fn()
    renderComposer({ live: false, onSending })
    fireEvent.click(screen.getByRole('button', { name: 'submit' }))
    await waitFor(() => expect(onSending).toHaveBeenLastCalledWith(null))
  })

  test('a live session is not shown this way: its message waits in the inbox, under its own note', async () => {
    sendMessage.mockResolvedValue(undefined)
    const onSending = vi.fn()
    renderComposer({ live: true, onSending })
    fireEvent.click(screen.getByRole('button', { name: 'submit' }))
    await waitFor(() => expect(sendMessage).toHaveBeenCalled())
    expect(onSending).not.toHaveBeenCalled()
  })

  test('the Context picked goes with the next message, at its end, and is cleared once it went (his pick)', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    const remove = vi.fn()
    const contextSet = { context: new Set(['src/app.ts']), add: vi.fn(), remove, toggle: vi.fn(), reset: vi.fn() }
    renderComposer({ contextSet })
    expect(screen.getByTestId('composer-files').textContent).toBe('src/app.ts')
    fireEvent.click(screen.getByText('submit'))
    // Cleared of what it went with, which is all of it here (SessionComposer.editor.test.tsx: what was picked meanwhile stays).
    await waitFor(() => expect(remove).toHaveBeenCalledWith('src/app.ts'))
    expect(sendMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', text: 'hello\n\nContext: src/app.ts', id: expect.any(String) })
  })

  test('a refused message keeps the Context picked', async () => {
    sendMessage.mockResolvedValue({ ok: false, error: 'no' })
    const reset = vi.fn()
    renderComposer({ contextSet: { context: new Set(['a.ts']), add: vi.fn(), remove: vi.fn(), toggle: vi.fn(), reset } })
    fireEvent.click(screen.getByText('submit'))
    await screen.findByRole('alert')
    expect(reset).not.toHaveBeenCalled()
  })

  test('"Auto" shows the session\'s level; a pick goes with the next message, and shows until the session\'s record says it (his pick)', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    render(<SessionComposer projectId="p1" sessionId="session-1" live files={[]} publish="commit" />)
    expect(screen.getByText(/Auto: commit/)).toBeTruthy()
    fireEvent.click(screen.getByText('submit'))
    // No pick: no level.
    await waitFor(() => expect(sendMessage).toHaveBeenLastCalledWith('p1', { sessionId: 'session-1', text: 'hello', id: expect.any(String) }))
    fireEvent.click(screen.getByText('pick Open PR'))
    expect(screen.getByText(/Auto: pr/)).toBeTruthy()
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenLastCalledWith('p1', { sessionId: 'session-1', text: 'hello', publish: 'pr', id: expect.any(String) }))
    expect(screen.getByText(/Auto: pr/), 'still shown while the session has not taken it').toBeTruthy()
    // Picked back to what the record says: nothing to send.
    fireEvent.click(screen.getByText('pick Commit'))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenLastCalledWith('p1', { sessionId: 'session-1', text: 'hello', id: expect.any(String) }))
  })

  test('sent to an ended session, the menu goes back to what the record says: a resume that never records the level must not read as changed', async () => {
    sendMessage.mockResolvedValue({ ok: true })
    render(<SessionComposer projectId="p1" sessionId="session-1" live={false} files={[]} publish="commit" />)
    fireEvent.click(screen.getByText('pick Open PR'))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(sendMessage).toHaveBeenLastCalledWith('p1', { sessionId: 'session-1', text: 'hello', publish: 'pr' }))
    await waitFor(() => expect(screen.getByText(/Auto: commit/)).toBeTruthy())
  })

  test('a session with no level shows Off', () => {
    render(<SessionComposer projectId="p1" sessionId="session-1" live files={[]} />)
    expect(screen.getByText(/Auto: nothing/)).toBeTruthy()
  })
})
