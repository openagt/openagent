import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { SessionEvent } from '../../../src/log/session-event.js'
import type { SessionOptions } from '../../../src/session-options.js'
import { continuationPrompt } from '@openagt/agent-driver/browser'
import { ModulesContext, mountedOf, type MountedView } from '@openagt/ui/module/testing'
import { questionCard } from '../../test-utils.js'
import { forgetRemembered } from '../../../../ui/dashboard/lib/use-async.js'
import { WaitingContext } from '../../../../ui/dashboard/lib/use-waiting.js'
import type { UiChatPartProps } from '@openagt/sessions/parts'

const readLog = vi.hoisted(() => vi.fn(async () => [] as unknown))
const folder = vi.hoisted(() => vi.fn(async () => null as string | null))
const { sendMessage, withdrawMessage, sendNow } = vi.hoisted(() => ({
  sendMessage: vi.fn(async () => ({ ok: true }) as unknown),
  withdrawMessage: vi.fn(async () => ({ ok: true }) as unknown),
  sendNow: vi.fn(async () => ({ ok: true }) as unknown),
}))
// The models each agent lists, with what one of them holds: OpenAgent's read, stubbed here so the
// context circle has a window to measure against; what is said to a session; and its log and its
// folder. The read answers the end of the session's log by its place in it (`src/log/log-window.ts`):
// a log the stub gives as its lines is one that starts at its first.
const limitStop = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<unknown> => null))
vi.mock('../../parts/server.js', () => ({ projectSessions: { limitStop, log: async (...args: unknown[]) => {
  const lines = await (readLog as (...args: unknown[]) => Promise<unknown>)(...args)
  return Array.isArray(lines) ? { from: 0, turns: 0, earlier: [], sent: [], events: lines } : lines
}, folder, message: sendMessage, withdraw: withdrawMessage, sendNow, stopTask: vi.fn(async () => ({ ok: true })) }, sessionsServer: {
  agents: () => Promise.resolve([{ id: 'claude-code', label: 'Claude Code', logo: '<svg/>', models: { models: [{ id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5', contextWindow: 200_000 }] } }, { id: 'codex', label: 'Codex', models: { models: [] } }]),
  naming: () => Promise.resolve(true),
} }))
// The page's parts read the preferences module, whose RPC reads must not fetch an OpenAgent that is
// not there.
vi.mock('../../../../ui/dashboard/lib/preferences.js', () => ({
  usePreferences: () => ({}),
  updatePreferences: vi.fn(),
}))
// The frame around the feed is not under test: the bar and composer reach for session state of
// their own, and the swap decision this file cares about is visible in the feed alone.
vi.mock('./SessionActionBar.js', () => ({
  SessionActionBar: ({ live, ready, retainedWorktree, stands, onToggle }: { live?: boolean; ready?: boolean; retainedWorktree?: boolean; stands?: { state: string; word: string }; onToggle?: () => void }) => (
    <>
      <span data-testid="bar-status">{String(stands?.state)}</span>
      <span data-testid="bar-word">{stands?.word}</span>
      <span data-testid="bar-frame" />
      <span data-testid="bar-live">{String(live)}</span>
      <button type="button" onClick={onToggle}>details</button>
      <span data-testid="bar-ready">{String(ready)}</span>
      <span data-testid="bar-kept-checkout">{String(retainedWorktree)}</span>
    </>
  ),
}))
// The composer shows only what the view tells it about the session going: the one fact of it under test here.
let queuedIds = 0
const edited: string[] = []
const givenBack: string[] = []
/** Why each of those was given back, as the box says it. */
const givenWhy: string[] = []
vi.mock('./SessionComposer.js', () => ({
  SessionComposer: ({ live, asked, options, context, onSending, onQueued, editInBox, giveBack, step, overBox, publish }: { publish?: string; step?: { label: ReactNode; card: ReactNode }; overBox?: ReactNode; live: boolean; asked?: boolean; options?: { skills?: { project?: 'all' | 'none' | string[] } }; context?: ReactNode; onSending?: (text: string | null) => void; onQueued?: (message: { id: string; text: string; later: boolean; stopping?: true }) => void; editInBox?: { current: ((text: string) => void) | null }; giveBack?: { current: ((text: string, attachments: string[] | undefined, why: string) => void) | null }; row?: ReactNode }) => {
    if (editInBox) editInBox.current = text => void edited.push(text)
    if (giveBack)
      giveBack.current = (text, _attachments, why) => {
        givenBack.push(text)
        givenWhy.push(why)
      }
    return (
      <>
        <span data-testid="step-label">{step?.label}</span>
        {step?.card}
        {overBox}
        <button type="button" onClick={() => onQueued?.({ id: `m${++queuedIds}`, text: 'and then this', later: false })}>queue-one</button>
        <button type="button" onClick={() => onQueued?.({ id: `m${++queuedIds}`, text: 'and then this', later: false, stopping: true })}>queue-stopping</button>
        <button type="button" onClick={() => onQueued?.({ id: `m${++queuedIds}`, text: 'after the turn', later: true })}>queue-later</button>
        <button type="button" onClick={() => onSending?.('add a logout button')}>continue-it</button>
        <span data-testid="composer-options">{JSON.stringify(options ?? null)}</span>
        <span data-testid="composer-auto" data-publish={publish ?? ''} />
        <span data-testid="composer-project-skills" data-value={options?.skills?.project === undefined || options.skills.project === 'all' ? 'all' : options.skills.project === 'none' ? 'none' : options.skills.project.join('+')} />
        <span data-testid="composer-context">{context}</span>
        <span data-testid="composer-live">{String(live)}</span>
        <span data-testid="composer-asked">{String(asked)}</span>
      </>
    )
  },
}))

const { SessionView } = await import('./SessionView.js')

const LIVE_EVENTS = [{ kind: 'log', message: 'the channel delivered this line' }] as SessionEvent[]
const ARCHIVED = [{ kind: 'log', message: 'the archive delivered this line' }] as SessionEvent[]

const view = (over: Partial<Parameters<typeof SessionView>[0]> = {}) => (
  <SessionView projectId="p1" sessionId="session-1" events={LIVE_EVENTS} live={false} files={[]} {...over} />
)

/** A module's row of the session's work (`chat.part` at `work`), saying what the view told it. */
const Work = ({ sessionId, working, ended, saving, projectName, pr }: UiChatPartProps) => (
  <div data-testid="work-row" data-agent={sessionId} data-working={String(working)} data-ended={String(ended)} data-saving={String(saving)} data-project={projectName ?? ''} data-pr={pr ? `${pr.number} ${pr.state ?? ''} ${pr.title ?? ''}` : ''} />
)
const WORK: MountedView<'chat.part'> = { place: 'chat.part', at: 'work', id: 'project', View: Work, package: '@openagt/git-branches', projects: ['p1'] }
const withWork = (ui: ReactNode) => <ModulesContext.Provider value={mountedOf({ views: { 'chat.part': [WORK] } })}>{ui}</ModulesContext.Provider>
/** The row the module drew in the Activity panel's Changes (the line above the box draws the same rows). */
const row = () => within(screen.getByRole('region', { name: 'Changes' })).getByTestId('work-row').dataset

beforeEach(() => {
  vi.clearAllMocks()
  folder.mockResolvedValue(null)
  // A log read ahead in one test is no answer in the next.
  forgetRemembered()
})
afterEach(cleanup)

describe('SessionView event source (#1026/#1383)', () => {
  test('a finished session swaps to its archived log once it has events', async () => {
    readLog.mockResolvedValue(ARCHIVED)
    render(view())
    await waitFor(() => expect(readLog).toHaveBeenCalledWith('p1', { sessionId: 'session-1' }))
    await waitFor(() => expect(screen.getByText(/the archive delivered this line/)).toBeTruthy())
    expect(screen.queryByText(/the channel delivered this line/)).toBeNull()
  })

  test('an empty archive never replaces the events already on screen (#1383)', async () => {
    // `readLog` answers `[]` for "not archived yet" as well as "gone", and a Stop races the archive
    // write: swapping a populated live feed for that `[]` blanked the view to "This session has
    // no events." until a manual refresh.
    readLog.mockResolvedValue([])
    render(view())
    await waitFor(() => expect(screen.getByText(/the channel delivered this line/)).toBeTruthy())
    expect(screen.queryByText("This session's log is empty.")).toBeNull()
  })

  test('a finished session with nothing anywhere still says its log is empty', async () => {
    readLog.mockResolvedValue([])
    render(view({ events: [] }))
    await waitFor(() => expect(readLog).toHaveBeenCalledWith('p1', { sessionId: 'session-1' }))
    await waitFor(() => expect(screen.getByText("This session's log is empty.")).toBeTruthy())
  })

  test('a stale archive never hides a resumed leg: the channel wins the moment it knows more (#1460)', async () => {
    // On Resume the new leg streams over the channel while `live` waits on the 2s sessions poll.
    // Serving the frozen archive for that window rendered nothing of the continuation — or, when
    // the poll lost the race outright, nothing until a manual refresh.
    readLog.mockResolvedValue(ARCHIVED)
    const resumed = [
      ...ARCHIVED,
      { kind: 'session', driver: 'claude-code', workspace: '/w' },
      { kind: 'log', message: 'the resumed leg streamed this line' },
    ] as SessionEvent[]
    render(view({ events: resumed }))
    await waitFor(() => expect(screen.getByText(/the resumed leg streamed this line/)).toBeTruthy())
  })

  test("a foreign journal's events never beat this session's archive, however long (#1460)", async () => {
    // The live channel is not guaranteed to be this agent's journal: an ended agent whose worktree is
    // gone resolves to the project ROOT journal server-side, which holds whatever root run wrote
    // it last. "The channel knows more" must not let that longer foreign feed replace the archive.
    readLog.mockResolvedValue(ARCHIVED)
    const foreign = [
      { kind: 'log', message: 'a different session wrote this line' },
      { kind: 'session', driver: 'claude-code', workspace: '/w' },
      { kind: 'log', message: 'and its newest segment never ended' },
    ] as SessionEvent[]
    render(view({ events: foreign }))
    await waitFor(() => expect(screen.getByText(/the archive delivered this line/)).toBeTruthy())
    expect(screen.queryByText(/a different session wrote this line/)).toBeNull()
  })

  test('an archive that catches up takes back over, bringing the epilogue events with it (#1460)', async () => {
    // A line written as the session is recorded only ever lands in the archive — the worktree journal
    // dies with the teardown — so once the feed outgrows the copy on screen the archive is re-read,
    // and the re-read is how the PR line reaches the screen without a manual refresh.
    const ahead = [...ARCHIVED, { kind: 'session', driver: 'claude-code', workspace: '/w' }, { kind: 'end', ok: true }] as SessionEvent[]
    const full = [...ahead, { kind: 'pull-request', number: 7, url: 'https://x/pr/7' }] as SessionEvent[]
    readLog.mockResolvedValueOnce(ARCHIVED).mockResolvedValue(full)
    render(view({ events: ahead }))
    await waitFor(() => expect(readLog.mock.calls.length).toBeGreaterThanOrEqual(2))
    await waitFor(() => expect(screen.getByText('#7')).toBeTruthy())
  })
})

describe('SessionView: a continued session reads as going', () => {
  test('once the feed showed the new turn, the session stays going while the archive catches up and the poll has not said so yet, and ends with the turn', async () => {
    const ended = [{ kind: 'session', driver: 'claude-code', workspace: '/w' }, { kind: 'log', message: 'first turn' }, { kind: 'end', ok: true }] as SessionEvent[]
    const going = [...ended, { kind: 'session', driver: 'claude-code', workspace: '/w' }, { kind: 'log', message: 'second turn' }] as SessionEvent[]
    // The archive as it was, then caught up with the channel: the same lines, no more.
    readLog.mockResolvedValueOnce(ended).mockResolvedValue(going)
    const { rerender } = render(view({ events: ended }))
    await waitFor(() => expect(screen.getByText(/first turn/)).toBeTruthy())
    expect(screen.getByTestId('composer-live').textContent).toBe('false')

    rerender(view({ events: going }))
    await waitFor(() => expect(screen.getByTestId('composer-live').textContent).toBe('true'))
    // The archive is read again and now holds as much as the channel: still going, with the poll still saying ended.
    await waitFor(() => expect(readLog.mock.calls.length).toBeGreaterThanOrEqual(2))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.getByTestId('composer-live').textContent).toBe('true')

    // The turn ends in the log: the session is over, whatever the poll says.
    const over = [...going, { kind: 'end', ok: true }] as SessionEvent[]
    readLog.mockResolvedValue(over)
    rerender(view({ events: over }))
    await waitFor(() => expect(screen.getByTestId('composer-live').textContent).toBe('false'))
  })

  test('an ended session whose archive holds an open turn the feed never showed starting is not read as going', async () => {
    const open = [{ kind: 'session', driver: 'claude-code', workspace: '/w' }, { kind: 'log', message: 'cut short' }] as SessionEvent[]
    readLog.mockResolvedValue(open)
    render(view({ events: open }))
    await waitFor(() => expect(screen.getByText(/cut short/)).toBeTruthy())
    expect(screen.getByTestId('composer-live').textContent).toBe('false')
  })
})

describe("SessionView: the rows of the session's work in its Activity panel", () => {
  test("the modules' rows sit in the Changes of the Activity panel, beside the chat", () => {
    render(withWork(view()))
    const panel = screen.getByRole('complementary', { name: 'Activity panel' })
    expect(within(within(panel).getByRole('region', { name: 'Changes' })).getByTestId('work-row')).toBeTruthy()
    // At the box only the first step waiting: a row with none is no label under the box, and its card stays shut.
    expect(within(screen.getByTestId('chat-bottom')).getByRole('group', { name: 'Next step', hidden: true }).hasAttribute('data-shown')).toBe(false)
    expect(screen.getByTestId('step-label').textContent).toBe('')
  })

  test('they are told whether the session works or has ended, whether its clean-up is going, the project and the request its record names', () => {
    render(withWork(view({ live: true, projectName: 'shop' })))
    expect([row().working, row().ended, row().project]).toEqual(['true', 'false', 'shop'])
    cleanup()
    render(withWork(view({ events: [...LIVE_EVENTS, { kind: 'end', ok: true }] as SessionEvent[], card: { status: 'done', saving: true, pr: { number: 4, url: 'https://x/pull/4' }, prState: 'open', prTitle: 'Add a page' } })))
    expect([row().working, row().ended, row().saving, row().pr]).toEqual(['false', 'true', 'true', '4 open Add a page'])
    cleanup()
    // A session not known yet to be going or ended is neither.
    render(withWork(view({ live: null, events: [] })))
    expect([row().working, row().ended]).toEqual(['false', 'false'])
  })

  test("a message sent to an ended agent tells them it works at once, before the agents poll says so; its end tells them it ended", () => {
    const ended = [{ kind: 'session', driver: 'claude-code', workspace: '/w' }, { kind: 'driver', event: { type: 'start', prompt: 'Add a page' } }, { kind: 'end', ok: true }] as SessionEvent[]
    const { rerender } = render(withWork(view({ events: ended })))
    expect(row().ended).toBe('true')
    // The feed shows the new turn; the poll still says ended.
    const again = [...ended, { kind: 'session', driver: 'claude-code', workspace: '/w' }, { kind: 'driver', event: { type: 'start', prompt: 'Add a footer' } }] as SessionEvent[]
    rerender(withWork(view({ events: again, live: false })))
    expect([row().working, row().ended]).toEqual(['true', 'false'])
    rerender(withWork(view({ events: [...again, { kind: 'end', ok: true }] as SessionEvent[], live: false })))
    expect([row().working, row().ended]).toEqual(['false', 'true'])
  })

  test("an ended session that kept its checkout has its menu open that folder", async () => {
    folder.mockResolvedValue('/w')
    render(view())
    await waitFor(() => expect(screen.getByTestId('bar-kept-checkout').textContent).toBe('true'))
    expect(folder).toHaveBeenCalledWith('p1', { sessionId: 'session-1' })
    cleanup()
    folder.mockResolvedValue(null)
    render(view({ sessionId: 'session-2' }))
    await waitFor(() => expect(folder).toHaveBeenCalledWith('p1', { sessionId: 'session-2' }))
    expect(screen.getByTestId('bar-kept-checkout').textContent).toBe('false')
  })
})

// The Resume offer (#1391) moved into the composer's submit slot (#1455): its when-offered rules
// are SessionComposer's now, tested there — SessionView only hands `outcome` down.

describe('the bar shows its facts together (run switch)', () => {
  test("an ended session's bar is ready once its log is read, not before", async () => {
    let answerLog: (v: unknown) => void = () => {}
    readLog.mockReturnValue(new Promise(resolve => (answerLog = resolve)))
    render(view())
    expect(screen.getByTestId('bar-ready').textContent).toBe('false')
    answerLog(ARCHIVED)
    await waitFor(() => expect(screen.getByTestId('bar-ready').textContent).toBe('true'))
  })

  test('a read that never answers holds the bar back one second, no longer', async () => {
    readLog.mockReturnValue(new Promise(() => {}))
    render(view())
    expect(screen.getByTestId('bar-ready').textContent).toBe('false')
    await waitFor(() => expect(screen.getByTestId('bar-ready').textContent).toBe('true'), { timeout: 3000 })
  })

  test("an ended session's state is said from the first frame, as its row says it, and stays while the page's reads are out", async () => {
    let answerLog: (v: unknown) => void = () => {}
    readLog.mockReturnValue(new Promise(resolve => (answerLog = resolve)))
    render(view({ card: { status: 'done', pr: { number: 14, url: 'https://github.com/o/r/pull/14' }, prState: 'merged' } }))
    expect(screen.getByTestId('bar-ready').textContent).toBe('false')
    expect(screen.getByTestId('bar-status').textContent).toBe('landed')
    // The log answers: still so, never another in between.
    answerLog(ARCHIVED)
    await waitFor(() => expect(screen.getByTestId('bar-ready').textContent).toBe('true'))
    expect(screen.getByTestId('bar-status').textContent).toBe('landed')
  })

  test("work still to push is said in the bar as in every list, not done; a new turn is working (#3161)", () => {
    readLog.mockReturnValue(new Promise(() => {}))
    const item = { kind: 'waiting' as const, scope: 'session' as const, projectId: 'p1', projectName: 'app', module: 'git-branches', session: 'session-1', words: 'Needs push', title: 't', mark: 'branch' as const }
    const waiting = { items: [], state: 'fresh' as const, all: { items: [item], whole: ['p1'] } }
    const { rerender } = render(<WaitingContext.Provider value={waiting}>{view({ card: { status: 'done' } })}</WaitingContext.Provider>)
    expect(screen.getByTestId('bar-status').textContent).toBe('unlanded')
    expect(screen.getByTestId('bar-word').textContent).toBe('Needs push')
    rerender(<WaitingContext.Provider value={waiting}>{view({ live: true, card: { status: 'running' } })}</WaitingContext.Provider>)
    expect(screen.getByTestId('bar-status').textContent).toBe('running')
  })

  test("an ended session with no merged request says how it ended from the first frame", () => {
    readLog.mockReturnValue(new Promise(() => {}))
    render(view({ card: { status: 'stopped' } }))
    expect(screen.getByTestId('bar-status').textContent).toBe('stopped')
  })

  test('a running session is ready at once: its channel is its log', () => {
    render(view({ live: true }))
    expect(screen.getByTestId('bar-ready').textContent).toBe('true')
  })
})

describe('the feed fills in one step (first visit)', () => {
  test("an ended session's feed shows nothing until its archive answers, then the archive", async () => {
    // The channel of an ended session whose checkout is gone is the project root's: shown first, it
    // was a step of someone else's events before this session's own.
    let answerLog: (v: unknown) => void = () => {}
    readLog.mockReturnValue(new Promise(resolve => (answerLog = resolve)))
    render(view({ events: [{ kind: 'log', message: 'a different session wrote this line' }] as SessionEvent[] }))
    expect(screen.queryByText(/a different session wrote this line/)).toBeNull()
    expect(screen.queryByText('Loading session…')).toBeNull()
    answerLog(ARCHIVED)
    await waitFor(() => expect(screen.getByText(/the archive delivered this line/)).toBeTruthy())
  })

  test('the feed waits for the plugins that draw its texts, then shows whole', async () => {
    readLog.mockResolvedValue(ARCHIVED)
    const { rerender } = render(<ModulesContext.Provider value={mountedOf({ loaded: false })}>{view()}</ModulesContext.Provider>)
    await waitFor(() => expect(readLog).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByText(/the archive delivered this line/)).toBeNull()
    rerender(<ModulesContext.Provider value={mountedOf({ loaded: true })}>{view()}</ModulesContext.Provider>)
    await waitFor(() => expect(screen.getByText(/the archive delivered this line/)).toBeTruthy())
  })

  test('an agent not known to run yet says nothing and shows nothing of its saved log', async () => {
    readLog.mockResolvedValue(ARCHIVED)
    render(view({ live: null, events: [] }))
    expect(screen.queryByText('Waiting for the session to start…')).toBeNull()
    expect(screen.queryByText('Loading session…')).toBeNull()
    expect(screen.getByTestId('bar-ready').textContent).toBe('false')
    await act(async () => {})
    expect(screen.queryByText(/the archive delivered this line/)).toBeNull()
  })

  test("an agent not known to run yet has its saved log read beside the list of sessions, and shown once that says it ended, read once", async () => {
    let answer!: (log: SessionEvent[]) => void
    readLog.mockReturnValue(new Promise<SessionEvent[]>(resolve => (answer = resolve)))
    const { rerender } = render(view({ live: null, events: [] }))
    expect(readLog).toHaveBeenCalledTimes(1)
    rerender(view({ live: false, events: [] }))
    await act(async () => answer(ARCHIVED))
    await waitFor(() => expect(screen.getByText(/the archive delivered this line/)).toBeTruthy())
    expect(readLog).toHaveBeenCalledTimes(1)
  })

  test('an archive that never answers holds the feed back one second, no longer', async () => {
    readLog.mockReturnValue(new Promise(() => {}))
    render(view({ events: [] }))
    expect(screen.queryByText('Loading session…')).toBeNull()
    await waitFor(() => expect(screen.getByText('Loading session…')).toBeTruthy(), { timeout: 3000 })
  })

  test('an agent that stops while watched keeps its events on screen while the archive is read', () => {
    readLog.mockReturnValue(new Promise(() => {}))
    const { rerender } = render(view({ live: true }))
    expect(screen.getByText(/the channel delivered this line/)).toBeTruthy()
    rerender(view({ live: false }))
    expect(screen.getByText(/the channel delivered this line/)).toBeTruthy()
  })
})

describe("an opened edit's \"Open diff\" in the chat", () => {
  const WS = '/repo/.branches/agent-1'
  const events = [
    { kind: 'driver', event: { type: 'start', prompt: 'go' } },
    { kind: 'driver', event: { type: 'action', label: 'Edit', detail: `${WS}/docs/A.md`, id: 'c1' } },
    { kind: 'driver', event: { type: 'output', id: 'c1', text: 'ok', changed: [{ path: `${WS}/docs/A.md`, added: 2, removed: 1 }] } },
    { kind: 'driver', event: { type: 'text', text: 'Done.' } },
    { kind: 'driver', event: { type: 'result', text: 'Done.' } },
    { kind: 'end', ok: true },
  ] as SessionEvent[]
  const withPanels = (ui: ReactNode, panes: MountedView<'chat.pane'>[]) => <ModulesContext.Provider value={mountedOf({ views: { 'chat.pane': panes } })}>{ui}</ModulesContext.Provider>
  const panel = (over: object) => ({ place: 'chat.pane' as const, id: 'changes', label: 'Changes', icon: () => null, View: () => null, package: '@openagt/ui-pane-changes', projects: ['p1'], ...over })
  const openEdit = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /^Worked/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Updated A.md' }))
  }

  test("with a pane that lists changes, it is there and asks this session's page for that file", async () => {
    const { useRevealedChange, forgetReveals } = await import('../lib/reveal.js')
    forgetReveals()
    const Asked = () => <span data-testid="asked">{useRevealedChange('p1/session-1')?.path ?? ''}</span>
    readLog.mockResolvedValue(events)
    render(withPanels(<>{view({ events, card: { status: 'done', workspace: WS } })}<Asked /></>, [panel({ changes: true as const })]))
    await openEdit()
    fireEvent.click(screen.getByRole('button', { name: 'Open diff' }))
    expect(screen.getByTestId('asked').textContent).toBe('docs/A.md')
  })

  test('with no such pane, or one of another project, there is none', async () => {
    readLog.mockResolvedValue(events)
    const { unmount } = render(withPanels(view({ events, card: { status: 'done', workspace: WS } }), [panel({})]))
    await openEdit()
    expect(screen.queryByRole('button', { name: 'Open diff' })).toBeNull()
    unmount()
    render(withPanels(view({ events, card: { status: 'done', workspace: WS } }), [panel({ changes: true as const, projects: ['p2'] })]))
    await openEdit()
    expect(screen.queryByRole('button', { name: 'Open diff' })).toBeNull()
  })
})

describe('the strip on a session its usage limit stopped', () => {
  test('is above the chat of one that ended there, and never of one at work', async () => {
    limitStop.mockResolvedValue({ window: 'five_hour', resetsAt: Date.now() + 3_600_000, agent: 'Claude' })
    render(view({ live: false, events: [] }))
    expect(await screen.findByText(/Stopped at Claude's five-hour usage limit/)).toBeTruthy()
    expect(limitStop).toHaveBeenCalledWith('p1', { sessionId: 'session-1' })
    cleanup()
    limitStop.mockClear()
    render(view({ live: true }))
    await act(async () => {})
    expect(limitStop).not.toHaveBeenCalled()
    limitStop.mockResolvedValue(null)
  })
})

describe('SessionView: what the top bar opens to', () => {
  test('an ended agent: the agent, model and spend strip, and no list of commits or files', async () => {
    readLog.mockResolvedValue(ARCHIVED)
    render(view())
    await screen.findByText(/the archive delivered this line/)
    expect(screen.queryByText('No spend reported yet')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'details' }))
    expect(screen.getByText('No spend reported yet')).toBeTruthy()
    expect(screen.queryByText('Commits')).toBeNull()
    expect(screen.queryByText('Changed files')).toBeNull()
    expect(screen.queryByLabelText('Agent handoff')).toBeNull()
  })
})

// The question an agent stopped on is asked in the chat, by the card of the module that asks (ask's, a stand-in here).
describe('a question the agent stopped on', () => {
  const asked = [
    { kind: 'driver', event: { type: 'start', prompt: 'Pick a database' } },
    { kind: 'driver', event: { type: 'text', text: 'Two would do.' } },
    { kind: 'choice', id: 'question', title: 'Which database?', options: [{ id: 'pg', label: 'Postgres' }, { id: 'lite', label: 'SQLite' }], recommended: 'pg' },
    { kind: 'end', ok: false, waiting: true },
  ] as SessionEvent[]
  const withAsk = (ui: ReactNode) => <ModulesContext.Provider value={questionCard().modules}>{ui}</ModulesContext.Provider>

  test('it is a card in the chat, the only place it is asked', async () => {
    readLog.mockResolvedValue(asked)
    render(withAsk(view({ events: asked })))
    const card = await screen.findByRole('region', { name: 'Which database?' })
    expect(screen.getByLabelText('Agent output').contains(card)).toBe(true)
    expect(screen.getAllByRole('region', { name: 'Which database?' })).toHaveLength(1)
    expect(within(card).getByRole('button', { name: /Postgres/ })).toBeTruthy()
  })

  test('an answer the card took shows in the chat at once, as the question and the answer, before the agent is going again, and the card goes', async () => {
    readLog.mockResolvedValue(asked)
    render(withAsk(view({ events: asked })))
    fireEvent.click(await screen.findByRole('button', { name: /SQLite/ }))
    await waitFor(() => expect(screen.getByRole('group', { name: 'Your answer' }).textContent).toBe('Which database?SQLite'))
    expect(screen.queryByRole('region', { name: 'Which database?' })).toBeNull()
    // The card's module said it to the session: the page sends no message of its own.
    expect(sendMessage).not.toHaveBeenCalled()
  })

  test('an answer the card took goes on with the session as a message does: the shell is told, so nothing waits on the session in its lists', async () => {
    readLog.mockResolvedValue(asked)
    const onContinued = vi.fn()
    render(withAsk(view({ events: asked, onContinued })))
    fireEvent.click(await screen.findByRole('button', { name: /SQLite/ }))
    await waitFor(() => expect(onContinued).toHaveBeenCalledWith(continuationPrompt('Which database?', 'SQLite')))
  })

  test('answered, the bar says the session works at once, not that it waits: its record says so seconds later', async () => {
    readLog.mockResolvedValue(asked)
    const { rerender } = render(withAsk(view({ events: asked })))
    await waitFor(() => expect(screen.getByTestId('bar-status').textContent).toBe('waiting'))
    fireEvent.click(await screen.findByRole('button', { name: /SQLite/ }))
    await waitFor(() => expect(screen.getByTestId('bar-status').textContent).toBe('running'))
    // Its next turn starts while the list of sessions still says it waits: it works.
    const goneOn = [...asked, { kind: 'driver', event: { type: 'start', prompt: continuationPrompt('Which database?', 'SQLite') } }] as SessionEvent[]
    rerender(withAsk(view({ events: goneOn, card: { status: 'waiting' } })))
    await new Promise(r => setTimeout(r, 50))
    expect(screen.getByTestId('bar-status').textContent).toBe('running')
  })

  test('once the agent has gone on, the card is gone', async () => {
    const on = [...asked, { kind: 'driver', event: { type: 'start', prompt: 'MySQL' } }] as SessionEvent[]
    readLog.mockResolvedValue(on)
    render(withAsk(view({ events: on, live: true })))
    await waitFor(() => expect(screen.getAllByLabelText('Your message')).toHaveLength(2))
    expect(screen.queryByRole('region', { name: 'Which database?' })).toBeNull()
  })
})

// What was a line above the message box is said by the chat.
describe('a message sent while the agent works', () => {
  const start = (prompt: string) => ({ kind: 'driver', event: { type: 'start', prompt } }) as SessionEvent
  const text = { kind: 'driver', event: { type: 'text', text: 'Hi.' } } as SessionEvent
  const queuedBoxes = () => screen.queryAllByLabelText('Your message, waiting')

  test('it shows in the chat as waiting, each one sent, until the agent\'s next prompt arrives: then it is a read message', () => {
    const { rerender } = render(view({ live: true, events: [start('go'), text] }))
    expect(queuedBoxes()).toHaveLength(0)
    fireEvent.click(screen.getByText('queue-one'))
    fireEvent.click(screen.getByText('queue-one'))
    expect(queuedBoxes().map(n => n.textContent)).toEqual(['and then this', 'and then this'])
    rerender(view({ live: true, events: [start('go'), text, start('and then this')] }))
    expect(queuedBoxes()).toHaveLength(0)
    expect(screen.getAllByLabelText('Your message')).toHaveLength(2)
  })

  test('read at the agent\'s next step, it is no longer waiting: its own line shows it where it landed', () => {
    const { rerender } = render(view({ live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-one'))
    const id = `m${queuedIds}`
    expect(queuedBoxes()).toHaveLength(1)
    rerender(view({ live: true, events: [start('go'), text, { kind: 'driver', event: { type: 'steered', text: 'and then this', id } } as SessionEvent] }))
    expect(queuedBoxes()).toHaveLength(0)
    expect(screen.getAllByLabelText('Your message').map(n => n.textContent)).toEqual(['go', 'and then this'])
  })

  test('Cancel and edit takes it back from the session and puts it in the box; Send now asks the session to read it now', () => {
    render(view({ live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-one'))
    const id = `m${queuedIds}`
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    expect(sendNow).toHaveBeenCalledWith('p1', { sessionId: 'session-1' })
    edited.length = 0
    fireEvent.click(screen.getByRole('button', { name: 'Cancel and edit message' }))
    expect(withdrawMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', id })
    expect(edited).toEqual(['and then this'])
    expect(queuedBoxes()).toHaveLength(0)
  })

  test("its line is under the box, at its right, as a sent message's time and copy are: when it is read, Send now, the copy, Cancel and edit", () => {
    render(view({ live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-one'))
    const box = queuedBoxes()[0]!
    const line = screen.getByRole('group', { name: 'Waiting message' })
    // After the box, never beside it: the box's own row holds the box alone.
    expect(box.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(box.parentElement!.contains(line) && box.parentElement === line.parentElement).toBe(true)
    expect(line.className).toContain('justify-end')
    expect(line.className).toContain('mt-1.5')
    expect(Array.from(line.querySelectorAll('span, button')).filter(el => el.children.length === 0 || el.tagName === 'BUTTON').map(el => el.getAttribute('aria-label') ?? el.textContent)).toEqual(["Read at the agent's next step", 'Send now', 'Copy this message', 'Cancel and edit message'])
  })

  test('one queued with ⌘Enter is not in the chat: the bar over the box says it, with its send now, edit and remove', async () => {
    sendNow.mockClear()
    withdrawMessage.mockClear()
    edited.length = 0
    render(view({ live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-later'))
    fireEvent.click(screen.getByText('queue-later'))
    const [first, second] = [`m${queuedIds - 1}`, `m${queuedIds}`]
    expect(queuedBoxes()).toHaveLength(0)
    const bar = screen.getByRole('region', { name: 'Queued messages' })
    expect(within(bar).getByText('2 messages queued')).toBeTruthy()
    expect(within(bar).getAllByRole('listitem').map(row => row.textContent)).toEqual(['after the turn', 'after the turn'])
    // Right on the box, under the session's row: after the line of the session's next step (the pull request's), before the box.
    const composer = screen.getByText('queue-one')
    expect(bar.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Send now: the session hands it to the agent at its next step, and it waits in the chat as the others do.
    fireEvent.click(within(within(bar).getAllByRole('listitem')[0]!).getByRole('button', { name: 'Send now' }))
    expect(sendNow).toHaveBeenCalledWith('p1', { sessionId: 'session-1', id: first })
    await waitFor(() => expect(queuedBoxes().map(box => box.textContent)).toEqual(['after the turn']))
    expect(within(screen.getByRole('region', { name: 'Queued messages' })).getByText('1 message queued')).toBeTruthy()
    // Edit takes it back into the box; remove takes it back, and that is all.
    fireEvent.click(within(screen.getByRole('region', { name: 'Queued messages' })).getByRole('button', { name: 'Edit' }))
    expect(withdrawMessage).toHaveBeenLastCalledWith('p1', { sessionId: 'session-1', id: second })
    expect(edited).toEqual(['after the turn'])
    expect(screen.queryByRole('region', { name: 'Queued messages' })).toBeNull()
    fireEvent.click(screen.getByText('queue-later'))
    fireEvent.click(within(screen.getByRole('region', { name: 'Queued messages' })).getByRole('button', { name: 'Remove' }))
    expect(withdrawMessage).toHaveBeenLastCalledWith('p1', { sessionId: 'session-1', id: `m${queuedIds}` })
    expect(edited).toEqual(['after the turn'])
    expect(screen.queryByRole('region', { name: 'Queued messages' })).toBeNull()
  })

  test('one the session could not be told to give back is still queued: it shows again, and why is said', async () => {
    withdrawMessage.mockResolvedValueOnce({ ok: false, error: 'could not reach the session' })
    const events = [start('go'), text, { kind: 'driver', event: { type: 'queued', id: 'g9', text: 'from the phone' } } as SessionEvent]
    render(view({ live: true, events }))
    const rows = () => within(screen.getByRole('region', { name: 'Queued messages' })).getAllByRole('listitem').map(row => row.textContent)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect((await screen.findByRole('alert')).textContent).toBe('could not reach the session')
    expect(rows()).toEqual(['from the phone'])
    // One this page queued, too.
    withdrawMessage.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(screen.getByText('queue-later'))
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]!)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('offline'))
    expect(rows()).toEqual(['from the phone', 'after the turn'])
  })

  test("one the session's log says it holds is in the bar on a page that never queued it, another device's or a check's, with its send now, edit and remove; not in the chat", async () => {
    sendNow.mockClear()
    withdrawMessage.mockClear()
    edited.length = 0
    const queued = (id: string, text: string) => ({ kind: 'driver', event: { type: 'queued', id, text } }) as SessionEvent
    const events = [start('go'), text, queued('g1', '@brillout on #3841, src/a.ts line 3: Why?'), queued('p1', 'from the phone'), queued('g1', "@brillout on #3841, src/a.ts line 3: Why?\n\n@brillout on #3841: Let's remove?")]
    const { rerender } = render(view({ live: true, events }))
    const bar = () => screen.getByRole('region', { name: 'Queued messages' })
    expect(within(bar()).getByText('2 messages queued')).toBeTruthy()
    expect(within(bar()).getAllByRole('listitem').map(row => row.textContent)).toEqual(["@brillout on #3841, src/a.ts line 3: Why? @brillout on #3841: Let's remove?", 'from the phone'])
    expect(queuedBoxes()).toHaveLength(0)
    expect(screen.getAllByLabelText('Your message').map(n => n.textContent)).toEqual(['go'])
    fireEvent.click(within(within(bar()).getAllByRole('listitem')[1]!).getByRole('button', { name: 'Send now' }))
    expect(sendNow).toHaveBeenCalledWith('p1', { sessionId: 'session-1', id: 'p1' })
    await waitFor(() => expect(within(bar()).getAllByRole('listitem')).toHaveLength(1))
    fireEvent.click(within(bar()).getByRole('button', { name: 'Edit' }))
    expect(withdrawMessage).toHaveBeenLastCalledWith('p1', { sessionId: 'session-1', id: 'g1' })
    expect(edited).toEqual(["@brillout on #3841, src/a.ts line 3: Why?\n\n@brillout on #3841: Let's remove?"])
    expect(screen.queryByRole('region', { name: 'Queued messages' })).toBeNull()
    // Removed on another device: the log says it is no longer queued.
    rerender(view({ live: true, events: [...events, queued('p2', 'one more')] }))
    expect(within(bar()).getAllByRole('listitem').map(row => row.textContent)).toEqual(['one more'])
    rerender(view({ live: true, events: [...events, queued('p2', 'one more'), { kind: 'driver', event: { type: 'unqueued', id: 'p2' } } as SessionEvent] }))
    expect(screen.queryByRole('region', { name: 'Queued messages' })).toBeNull()
  })

  test('a queued message the agent read is in the chat where it landed, and the bar has it no more', () => {
    const { rerender } = render(view({ live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-later'))
    expect(screen.getByRole('region', { name: 'Queued messages' })).toBeTruthy()
    rerender(view({ live: true, events: [start('go'), text, { kind: 'driver', event: { type: 'result', text: 'Hi.' } } as SessionEvent, start('after the turn')] }))
    expect(screen.queryByRole('region', { name: 'Queued messages' })).toBeNull()
    expect(screen.getAllByLabelText('Your message').map(n => n.textContent)).toEqual(['go', 'after the turn'])
  })

  test('Send now, which sends every waiting message, is under the last of them, says it is on its way and says why the session refused it', async () => {
    let answer: (outcome: unknown) => void = () => {}
    sendNow.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    render(view({ live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-one'))
    fireEvent.click(screen.getByText('queue-one'))
    // Each box with what is said under it: the whole message.
    const [first, last] = queuedBoxes().map(box => box.closest<HTMLElement>('.group\\/prompt')!)
    expect(within(first!).queryByRole('button', { name: 'Send now' })).toBeNull()
    expect(within(first!).getByText("Read at the agent's next step")).toBeTruthy()
    fireEvent.click(within(last!).getByRole('button', { name: 'Send now' }))
    expect((await within(last!).findByRole('button', { name: 'Sending…' })) as HTMLButtonElement).toHaveProperty('disabled', true)
    act(() => answer({ ok: false, error: 'could not reach the session' }))
    expect((await screen.findByRole('alert')).textContent).toBe('could not reach the session')
  })

  test('what Send now said is the session’s it was pressed in: another session picked shows its own, and an answer that comes back later shows in its session alone', async () => {
    sendNow.mockResolvedValueOnce({ ok: false, error: 'session A could not be reached' })
    const page = render(view({ live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-one'))
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    expect((await screen.findByRole('alert')).textContent).toBe('session A could not be reached')
    page.rerender(view({ sessionId: 'session-2', live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-one'))
    expect(screen.queryByRole('alert')).toBeNull()
    let answer: (outcome: unknown) => void = () => {}
    sendNow.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    page.rerender(view({ live: true, events: [start('go'), text] }))
    expect(screen.getByRole('button', { name: 'Send now' })).toBeTruthy()
    await act(async () => answer({ ok: false, error: 'session B refused it late' }))
    expect(screen.getByRole('alert').textContent).toBe('session A could not be reached')
    page.rerender(view({ sessionId: 'session-2', live: true, events: [start('go'), text] }))
    expect(screen.getByRole('alert').textContent).toBe('session B refused it late')
  })

  test('it is still waiting after the page is left or reloaded, with Send now and Cancel and edit, until the agent reads it', () => {
    const before = [start('go'), text]
    render(view({ live: true, events: before }))
    fireEvent.click(screen.getByText('queue-one'))
    const first = `m${queuedIds}`
    fireEvent.click(screen.getByText('queue-one'))
    const second = `m${queuedIds}`
    cleanup()
    const { rerender } = render(view({ live: true, events: before }))
    expect(queuedBoxes().map(n => n.textContent)).toEqual(['and then this', 'and then this'])
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    expect(sendNow).toHaveBeenCalledWith('p1', { sessionId: 'session-1' })
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel and edit message' })[0]!)
    expect(withdrawMessage).toHaveBeenCalledWith('p1', { sessionId: 'session-1', id: first })
    const read = [...before, { kind: 'driver', event: { type: 'steered', text: 'and then this', id: second } } as SessionEvent]
    rerender(view({ live: true, events: read }))
    expect(queuedBoxes()).toHaveLength(0)
    cleanup()
    render(view({ live: true, events: before }))
    expect(queuedBoxes()).toHaveLength(0)
  })

  test('two tabs open on the session each keep the message the other sent: both show both, and both are still waiting after a reload', () => {
    const before = [start('go'), text]
    const one = render(view({ live: true, events: before }))
    const two = render(view({ live: true, events: before }))
    // The browser tells every other tab of a write, never the one that wrote.
    const sendIn = (tab: typeof one) => {
      fireEvent.click(within(tab.container).getByText('queue-one'))
      act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'oa.waiting:session-1' })))
    }
    sendIn(one)
    sendIn(two)
    for (const tab of [one, two]) expect(within(tab.container).queryAllByLabelText('Your message, waiting')).toHaveLength(2)
    cleanup()
    render(view({ live: true, events: before }))
    expect(queuedBoxes()).toHaveLength(2)
  })

  test('queued before the agent\'s first event, it is the chat\'s only row, not hidden behind the waiting words', () => {
    render(view({ live: true, events: [] }))
    fireEvent.click(screen.getByText('queue-one'))
    expect(queuedBoxes().map(n => n.textContent)).toEqual(['and then this'])
  })

  test('it is another agent\'s no longer: a switch shows none', () => {
    const { rerender } = render(view({ live: true, events: [start('go'), text] }))
    fireEvent.click(screen.getByText('queue-one'))
    expect(queuedBoxes()).toHaveLength(1)
    rerender(view({ sessionId: 'session-2', live: true, events: [start('other'), text] }))
    expect(queuedBoxes()).toHaveLength(0)
  })

  test('a session whose record says it was stopped gives its words back to the box at once', async () => {
    vi.useFakeTimers()
    try {
      givenBack.length = 0
      const { rerender } = render(view({ live: true, events: [start('go'), text] }))
      fireEvent.click(screen.getByText('queue-one'))
      rerender(view({ live: false, card: { status: 'stopped' }, events: [start('go'), text, { kind: 'end', ok: false, stopped: true }] as SessionEvent[] }))
      await act(async () => {})
      act(() => void vi.advanceTimersByTime(0))
      expect(queuedBoxes()).toHaveLength(0)
      expect(givenBack).toEqual(['and then this'])
    } finally {
      vi.useRealTimers()
    }
  })

  test('one sent while the session was stopping waits five seconds before it goes back to the box, and does not when the session goes on with it', async () => {
    vi.useFakeTimers()
    try {
      givenBack.length = 0
      const before = [start('go'), text]
      const stopped = [...before, { kind: 'end', ok: false, stopped: true }] as SessionEvent[]
      /** Send one in `sessionId` as it stops, and wait `ms` once it has stopped. */
      const sendAsItStops = async (sessionId: string, ms: number) => {
        const { rerender } = render(view({ sessionId, live: true, events: before }))
        fireEvent.click(screen.getByText('queue-stopping'))
        rerender(view({ sessionId, live: false, card: { status: 'stopped' }, events: stopped }))
        await act(async () => {})
        act(() => void vi.advanceTimersByTime(ms))
        return rerender
      }
      const rerender = await sendAsItStops('session-1', 4_000)
      expect(queuedBoxes()).toHaveLength(1)
      // It came once the session had ended: the session goes on with it.
      rerender(view({ live: true, events: [...stopped, start('and then this')] }))
      await act(async () => {})
      act(() => void vi.advanceTimersByTime(10_000))
      expect(givenBack).toEqual([])
      cleanup()
      await sendAsItStops('session-2', 5_000)
      expect(givenBack).toEqual(['and then this'])
    } finally {
      vi.useRealTimers()
    }
  })

  test('a tab in the background leaves the words for the tab that is shown, and takes them once it is shown and they still wait', async () => {
    vi.useFakeTimers()
    const setShown = (shown: boolean) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (shown ? 'visible' : 'hidden') })
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
    }
    try {
      givenBack.length = 0
      const { rerender } = render(view({ live: true, events: [start('go'), text] }))
      fireEvent.click(screen.getByText('queue-one'))
      setShown(false)
      rerender(view({ live: false, card: { status: 'stopped' }, events: [start('go'), text, { kind: 'end', ok: false, stopped: true }] as SessionEvent[] }))
      await act(async () => {})
      act(() => void vi.advanceTimersByTime(10_000))
      expect(queuedBoxes()).toHaveLength(1)
      expect(givenBack).toEqual([])
      setShown(true)
      act(() => void vi.advanceTimersByTime(0))
      expect(queuedBoxes()).toHaveLength(0)
      expect(givenBack).toEqual(['and then this'])
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState
      vi.useRealTimers()
    }
  })

  test('a session whose feed shows its end is ended at once, its Stop gone with the end line, before the list of sessions says so', () => {
    const { rerender } = render(view({ live: true, events: [start('go'), text] }))
    expect(screen.getByTestId('composer-live').textContent).toBe('true')
    rerender(view({ live: true, events: [start('go'), text, { kind: 'end', ok: false, stopped: true, at: new Date().toISOString() }] as SessionEvent[] }))
    expect(screen.getByTestId('composer-live').textContent).toBe('false')
    expect(screen.getByTestId('bar-live').textContent).toBe('false')
  })

  test('a session continued by a message is live from the list of sessions on, its Stop in the box and the menu, before its new leg writes a line', () => {
    const before = [start('go'), text, { kind: 'end', ok: true, at: '2026-01-01T10:00:00.000Z' }] as SessionEvent[]
    const { rerender } = render(view({ live: false, events: before }))
    expect(screen.getByTestId('composer-live').textContent).toBe('false')
    rerender(view({ live: true, events: before }))
    expect(screen.getByTestId('composer-live').textContent).toBe('true')
    expect(screen.getByTestId('bar-live').textContent).toBe('true')
  })

  test('a session that ended on a question tells the box so: a message is the answer', async () => {
    const asking = [start('go'), { kind: 'end', ok: true, waiting: true }] as SessionEvent[]
    readLog.mockResolvedValue(asking)
    render(view({ live: false, events: asking }))
    await waitFor(() => expect(screen.getByTestId('composer-asked').textContent).toBe('true'))
  })

  test('a continued session opened afresh is live while its feed replays the leg before, and ends with its own end', () => {
    const before = [start('go'), text, { kind: 'end', ok: true, at: '2026-01-01T10:00:00.000Z' }] as SessionEvent[]
    const { rerender } = render(view({ live: true, events: [], replayed: false }))
    rerender(view({ live: true, events: before.slice(0, 2), replayed: false }))
    rerender(view({ live: true, events: before, replayed: false }))
    expect(screen.getByTestId('composer-live').textContent).toBe('true')
    rerender(view({ live: true, events: before }))
    expect(screen.getByTestId('composer-live').textContent).toBe('true')
    rerender(view({ live: true, events: [...before, { kind: 'end', ok: false, stopped: true, at: '2026-01-01T10:00:00.000Z' }] as SessionEvent[] }))
    expect(screen.getByTestId('composer-live').textContent).toBe('false')
  })

  // The browser may be another device, its clock its own: OpenAgent's times say nothing of this page's.
  describe.each([
    ['five minutes ahead of', 300_000],
    ['five minutes behind', -300_000],
    ['the same as', 0],
  ])('with this browser\'s clock %s OpenAgent\'s', (_, skew) => {
    const openagentNow = () => new Date(Date.now() - skew).toISOString()
    afterEach(() => vi.restoreAllMocks())

    test('a continued session is live from the list of sessions on, before its new leg writes a line', () => {
      const before = [start('go'), text, { kind: 'end', ok: true, at: new Date(Date.now() - 1000).toISOString() }] as SessionEvent[]
      const now = Date.now()
      vi.spyOn(Date, 'now').mockReturnValue(now + skew)
      const { rerender } = render(view({ live: false, events: before }))
      rerender(view({ live: true, events: before }))
      expect(screen.getByTestId('composer-live').textContent).toBe('true')
    })

    test('a continued session\'s own end ends it at once, its Stop gone with the end line', () => {
      const before = [start('go'), text, { kind: 'end', ok: true, at: new Date(Date.now() - 1000).toISOString() }] as SessionEvent[]
      const now = Date.now()
      vi.spyOn(Date, 'now').mockReturnValue(now + skew)
      const { rerender } = render(view({ live: false, events: before }))
      rerender(view({ live: true, events: before }))
      rerender(view({ live: true, events: [...before, start('more'), { kind: 'end', ok: false, stopped: true, at: openagentNow() }] as SessionEvent[] }))
      expect(screen.getByTestId('composer-live').textContent).toBe('false')
      expect(screen.getByTestId('bar-live').textContent).toBe('false')
    })
  })

  test('a session whose session is not known yet has no message box, which would say an ended session\'s words; it comes once the record or the feed says', () => {
    const { rerender } = render(view({ live: null, events: [] }))
    expect(screen.queryByTestId('composer-live')).toBeNull()
    // The feed says it works before any list has the session.
    rerender(view({ live: null, events: [start('go'), text] }))
    expect(screen.getByTestId('composer-live').textContent).toBe('true')
    cleanup()
    render(view({ live: false, events: [] }))
    expect(screen.getByTestId('composer-live').textContent).toBe('false')
  })

  test('a page slow to learn that the session still works keeps showing it waiting', () => {
    vi.useFakeTimers()
    try {
      render(view({ live: true, events: [start('go'), text] }))
      fireEvent.click(screen.getByText('queue-one'))
      cleanup()
      // Reloaded: the list of sessions is not read yet, and the session's feed has not come.
      const { rerender } = render(view({ live: null, events: [] }))
      act(() => void vi.advanceTimersByTime(10_000))
      rerender(view({ live: true, events: [start('go'), text] }))
      expect(queuedBoxes().map(n => n.textContent)).toEqual(['and then this'])
    } finally {
      vi.useRealTimers()
    }
  })

  test('a message the agent took and answered never goes back to the box as not sent, though its turn began on words the page does not match it by', async () => {
    vi.useFakeTimers()
    try {
      givenBack.length = 0
      const { rerender } = render(view({ live: true, events: [start('go'), text] }))
      fireEvent.click(screen.getByText('queue-one'))
      // The session took it as its next turn, the words as the session read them, and answered it; then it ended, done.
      const answered = [start('go'), text, { kind: 'end', ok: true }, start('and then this, with what was picked'), { kind: 'driver', event: { type: 'text', text: 'Done that too.' } }, { kind: 'end', ok: true }] as SessionEvent[]
      rerender(view({ live: false, events: answered }))
      await act(async () => {})
      act(() => void vi.advanceTimersByTime(10_000))
      expect(queuedBoxes()).toHaveLength(0)
      expect(givenBack).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  test('a turn that ended without reading it never hands it back: it waits shown, as the prompt the session goes on with, however long the session takes to go on, and is read there', async () => {
    vi.useFakeTimers()
    try {
      givenBack.length = 0
      const { rerender } = render(view({ live: true, events: [start('go'), text] }))
      fireEvent.click(screen.getByText('queue-one'))
      fireEvent.click(screen.getByText('queue-later'))
      // The turn ended as it was sent; the session's end, its record and its publishing, holds it a minute and more.
      const ended = [start('go'), text, { kind: 'end', ok: true }] as SessionEvent[]
      rerender(view({ live: false, events: ended }))
      await act(async () => {})
      act(() => void vi.advanceTimersByTime(90_000))
      expect(givenBack).toEqual([])
      expect(queuedBoxes().map(n => n.textContent)).toEqual(['and then this'])
      const row = within(screen.getByRole('group', { name: 'Waiting message' }))
      expect(row.getByText('Starts the next turn')).toBeTruthy()
      expect(row.queryByRole('button', { name: 'Send now' })).toBeNull()
      expect(screen.getByRole('region', { name: 'Queued messages' }).textContent).toContain('after the turn')
      // The session goes on with them, in the order they were sent.
      rerender(view({ live: true, events: [...ended, start('and then this'), start('after the turn')] }))
      act(() => void vi.advanceTimersByTime(10_000))
      expect(queuedBoxes()).toHaveLength(0)
      expect(givenBack).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  test('a session that went on and ended again without it, or could not go on, gives its words back five seconds on, and says why', async () => {
    vi.useFakeTimers()
    try {
      givenBack.length = 0
      givenWhy.length = 0
      const { rerender } = render(view({ live: true, events: [start('go'), text] }))
      fireEvent.click(screen.getByText('queue-one'))
      fireEvent.click(screen.getByText('queue-one'))
      const twice = [start('go'), text, { kind: 'end', ok: true }, { kind: 'end', ok: false }] as SessionEvent[]
      rerender(view({ live: false, events: twice }))
      await act(async () => {})
      act(() => void vi.advanceTimersByTime(4_000))
      expect(queuedBoxes()).toHaveLength(2)
      expect(givenBack).toEqual([])
      act(() => void vi.advanceTimersByTime(1_500))
      expect(queuedBoxes()).toHaveLength(0)
      expect(givenBack).toEqual(['and then this\n\nand then this'])
      expect(givenWhy).toEqual(['failed'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('where the agent runs', () => {
  test('a session of another computer is only read: in place of the message box, a line says where to continue it', () => {
    const { rerender } = render(view({ card: { status: 'done' as const, host: 'rom-thinkpad-x280', otherHost: true } }))
    expect(screen.getByRole('note').textContent).toBe('This session is on rom-thinkpad-x280. Continue it there.')
    expect(screen.queryByTestId('composer-live')).toBeNull()
    // This computer's own session keeps its box.
    rerender(view({ card: { status: 'done' as const, host: 'this-mac' } }))
    expect(screen.getByTestId('composer-live')).toBeTruthy()
    expect(screen.queryByRole('note')).toBeNull()
  })

})

describe('the page\'s two bars', () => {
  test('the top bar and its notices are the page\'s first row; the message box and what sits on it lie over the chat\'s end', () => {
    render(view({ live: true }))
    expect(within(screen.getByTestId('chat-top')).getByTestId('bar-frame')).toBeTruthy()
    expect(within(screen.getByTestId('chat-bottom')).getByTestId('composer-live')).toBeTruthy()
    expect(screen.getByTestId('chat-top').contains(screen.getByText(/the channel delivered this line/))).toBe(false)
  })

  test('a lost live stream is said under the top bar, whatever the chat shows', () => {
    const { rerender } = render(view({ live: true }))
    expect(screen.queryByText(/Reconnecting…/)).toBeNull()
    rerender(view({ live: true, lost: true }))
    expect(within(screen.getByTestId('chat-top')).getByRole('status').textContent).toMatch(/^Reconnecting…/)
    rerender(view({ live: true, lost: true, events: [] }))
    expect(within(screen.getByTestId('chat-top')).getByRole('status')).toBeTruthy()
  })

})

describe('a session the launcher just started, before its record is there', () => {
  const options: SessionOptions = { skills: { project: 'none' } }
  const picks = { publish: 'pr', effort: 'high', options }
  const row = (id: string, name: string) => screen.getByTestId(id).dataset[name]

  test('its page says what the launcher said at once; the record says it from then on', () => {
    const { rerender } = render(view({ live: true, events: [], picks }))
    expect(row('composer-project-skills', 'value')).toBe('none')
    expect(row('composer-auto', 'publish')).toBe('pr')
    rerender(view({ live: true, events: [], picks, card: { status: 'running' as const, base: 'other', publish: 'commit' } }))
    expect(row('composer-auto', 'publish')).toBe('commit')
    // The record says no pick: the launcher's does not come back.
    expect(row('composer-project-skills', 'value')).toBe('all')
  })

  test('a record with no level has none: a message took it away, and the launcher\'s does not come back', () => {
    render(view({ live: true, events: [], picks, card: { status: 'running' as const } }))
    expect(row('composer-auto', 'publish')).toBe('')
  })
})

describe('the row under the message box', () => {
  test("the box is handed the session's options as its card keeps them, the coding agent's with them, for its controls to say", () => {
    const { rerender } = render(view({ live: true, events: [] }))
    expect(screen.getByTestId('composer-options').textContent).toBe('null')
    const options = { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'medium' } }
    rerender(view({ live: true, events: [], card: { status: 'running', driver: 'claude-code', model: 'opus', options } }))
    expect(JSON.parse(screen.getByTestId('composer-options').textContent!)).toEqual(options)
  })

  test('how full the context is shows beside the model, empty until there is a reading, and only when the window is known', async () => {
    const { rerender } = render(view({ live: true, events: [], card: { status: 'running', driver: 'claude-code', model: 'opus', contextTokens: 50_000 } }))
    // Opus holds 200k, says the stubbed model list: a quarter of it is used.
    await waitFor(() => expect(screen.getByRole('img', { name: '50.0k of 200k used · 75% of the context left' })).toBeTruthy())
    // No reading yet: the ring is there and empty, as Claude Code's is from the first frame.
    rerender(view({ live: true, events: [], card: { status: 'running', driver: 'claude-code', model: 'opus' } }))
    expect(screen.getByRole('img', { name: '0 of 200k used · 100% of the context left' })).toBeTruthy()
    // A model nobody said a window of draws nothing: a fullness no one can measure is worse than none.
    rerender(view({ live: true, events: [], card: { status: 'running', driver: 'codex', model: 'gpt-5.6-luna', contextTokens: 50_000 } }))
    expect(screen.queryByRole('img', { name: /of the context left/ })).toBeNull()
  })

  test('a session that is not working has no ring under its box, which read as a spinner that never stopped: how full its context is stays in the Activity panel', async () => {
    const card = { status: 'done' as const, driver: 'claude-code', model: 'opus', contextTokens: 50_000 }
    const { rerender } = render(view({ live: true, events: [], card: { ...card, status: 'running' } }))
    await waitFor(() => expect(screen.getByRole('img', { name: '50.0k of 200k used · 75% of the context left' })).toBeTruthy())
    rerender(view({ live: false, events: [{ kind: 'end', ok: true }] as SessionEvent[], card }))
    await waitFor(() => expect(screen.queryByRole('img', { name: /of the context left/ })).toBeNull())
  })
})

// A session just started writes its prompt line seconds later: the page shows it at once, and says it is starting.
describe('a session just started', () => {
  test('its prompt shows before any event, with "Starting session" under it, until the agent has begun', () => {
    const { rerender } = render(view({ live: true, events: [], startedWith: 'Say hi' }))
    expect(screen.getByText('Say hi')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Starting session')
    const started = [{ kind: 'driver', event: { type: 'start', prompt: 'Say hi' } }, { kind: 'driver', event: { type: 'thought', text: 'hm' } }] as SessionEvent[]
    rerender(view({ live: true, events: started, startedWith: 'Say hi' }))
    expect(screen.getAllByText('Say hi')).toHaveLength(1)
    // The same row now says what the agent thinks.
    expect(screen.getByRole('status').textContent).toContain('hm')
    expect(screen.queryByText('Starting session')).toBeNull()
  })

  test('its prompt is the chat\'s first row from the first frame, and stays the same row as the session\'s lines land before and after its own line', () => {
    const rows = () => [...document.querySelectorAll('[data-message-id]')]
    const { rerender } = render(view({ live: true, events: [], startedWith: 'Say hi' }))
    const prompt = rows()[0]!
    expect(prompt.textContent).toContain('Say hi')
    const session = { kind: 'session', driver: 'claude-code', workspace: '/repo', fake: false } as SessionEvent
    rerender(view({ live: true, events: [session], startedWith: 'Say hi' }))
    expect(rows()[0]).toBe(prompt)
    rerender(view({ live: true, events: [session, { kind: 'driver', event: { type: 'start', prompt: 'Say hi' } }], startedWith: 'Say hi' }))
    expect(rows()[0]).toBe(prompt)
    expect(screen.getAllByText('Say hi')).toHaveLength(1)
  })

  test('a session stopped before its first turn keeps its prompt, has no moving row, and says it stopped', async () => {
    const stopped = [{ kind: 'end', ok: false, stopped: true }] as SessionEvent[]
    // Its archive is its one line: the stop.
    readLog.mockResolvedValue(stopped)
    const { rerender } = render(view({ live: true, events: [], startedWith: 'Say hi' }))
    expect(screen.getByRole('status').textContent).toContain('Starting session')
    rerender(view({ live: false, events: stopped, startedWith: 'Say hi', card: { status: 'stopped', intent: 'Say hi', branch: 'agent-x' } }))
    await waitFor(() => expect(screen.getByText('Stopped')).toBeTruthy())
    expect(screen.getAllByText('Say hi')).toHaveLength(1)
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('a session with no prompt line yet shows the prompt its card says, on a page that did not start it', () => {
    render(view({ live: true, events: [], card: { status: 'running', intent: 'Move the cart', branch: 'agent-x', startedAt: new Date().toISOString() } }))
    expect(screen.getByText('Move the cart')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Starting the coding agent')
  })

  test('a session long at work, switched to while its replay is out, never shows its prompt alone with the start line: its chat comes when its log does', () => {
    const card = { status: 'running' as const, intent: 'Move the cart', workspace: '/repo/.branches/agent-1', branch: 'agent-1', driver: 'claude-code', startedAt: new Date(Date.now() - 756_000).toISOString() }
    const { rerender } = render(view({ sessionId: 'session-2', live: true, events: [], replayed: false, card }))
    expect(screen.queryByText(/^Starting/)).toBeNull()
    expect(screen.queryByText('Move the cart')).toBeNull()
    expect(screen.queryByText('Waiting for the session to start…')).toBeNull()
    const log = [
      { kind: 'driver', event: { type: 'start', prompt: 'Move the cart' } },
      { kind: 'coding-agent-session' },
      { kind: 'driver', event: { type: 'text', text: 'The cart is moved.' } },
    ] as SessionEvent[]
    rerender(view({ sessionId: 'session-2', live: true, events: log, card }))
    expect(screen.getByText('Move the cart')).toBeTruthy()
    expect(screen.getByText('The cart is moved.')).toBeTruthy()
    expect(screen.queryByText(/^Starting/)).toBeNull()
  })

  test('a working session whose replay is slow says it is loading, once the page stops waiting, and never draws a turn of it before its log is in', async () => {
    const card = { status: 'running' as const, intent: 'Move the cart', workspace: '/repo/.branches/agent-1', branch: 'agent-1', driver: 'claude-code', startedAt: new Date(Date.now() - 1_286_000).toISOString() }
    const { rerender } = render(view({ sessionId: 'session-3', live: true, events: [], replayed: false, card }))
    expect(await screen.findByText('Loading session…', undefined, { timeout: 3000 })).toBeTruthy()
    expect(screen.queryByText('Move the cart')).toBeNull()
    const log = [
      { kind: 'driver', event: { type: 'start', prompt: 'Move the cart' } },
      { kind: 'driver', event: { type: 'text', text: 'The cart is moved.' } },
      { kind: 'driver', event: { type: 'start', prompt: 'Now the checkout' } },
    ] as SessionEvent[]
    rerender(view({ sessionId: 'session-3', live: true, events: log, card }))
    expect(screen.queryByText('Loading session…')).toBeNull()
    expect(screen.getByText('Now the checkout')).toBeTruthy()
  })

  test('once the agent began the chat has no line for its set-up, as T3 Code has none: its branch is in the Activity panel alone', () => {
    const events = [{ kind: 'driver', event: { type: 'start', prompt: 'Say hi' } }, { kind: 'driver', event: { type: 'text', text: 'Hi.' } }] as SessionEvent[]
    const { rerender } = render(view({ live: true, events }))
    expect(screen.queryByText('Initialized session')).toBeNull()
    expect(screen.queryByText(/^Starting/)).toBeNull()
    rerender(view({ live: true, events, card: { status: 'running', workspace: '/repo/.branches/agent-1', branch: 'agent-1', driver: 'codex' } }))
    expect(screen.queryByText('Initialized session')).toBeNull()
    expect(screen.queryByText(/^Starting/)).toBeNull()
    expect(screen.queryByText('/repo/.branches/agent-1')).toBeNull()
    expect(screen.getAllByText('agent-1')).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Environment' })).getByText('agent-1')).toBeTruthy()
  })

  test('what was opened in one agent\'s chat is not open in the next agent\'s: each chat is its own', () => {
    const events = [
      { kind: 'driver', event: { type: 'start', prompt: 'Say hi' } },
      { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'ls', id: 'b1' } },
      { kind: 'driver', event: { type: 'output', id: 'b1', text: 'README.md' } },
      { kind: 'driver', event: { type: 'text', text: 'Hi.' } },
    ] as SessionEvent[]
    const card = { status: 'running' as const, workspace: '/repo/.branches/agent-1', branch: 'agent-1', driver: 'codex' }
    const { rerender } = render(view({ live: true, events, card }))
    const scroller = document.querySelector('[data-slot="message-scroller"]')
    const step = () => screen.getByRole('button', { name: 'Bash ls' })
    fireEvent.click(step())
    expect(step().getAttribute('aria-expanded')).toBe('true')
    // The same agent, with more to show: its step stays open, in the same scroller.
    rerender(view({ live: true, events: [...events, { kind: 'driver', event: { type: 'text', text: 'More.' } }] as SessionEvent[], card }))
    expect(step().getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('[data-slot="message-scroller"]')).toBe(scroller)
    // Another agent: its step is folded, and its chat is a scroller of its own, at its own place.
    rerender(view({ sessionId: 'session-2', live: true, events, card: { ...card, workspace: '/repo/.branches/agent-2', branch: 'agent-2' } }))
    expect(step().getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-slot="message-scroller"]')).not.toBe(scroller)
  })

  test('the moving row stays under the answer being written, saying "Thinking", and goes once the session has ended', () => {
    const events = [{ kind: 'driver', event: { type: 'start', prompt: 'Say hi' } }] as SessionEvent[]
    const { rerender } = render(view({ live: true, events, writing: 'Hi th' }))
    // Still at it, naming no step: T3 Code keeps its row under the streaming reply.
    expect(screen.getByRole('status').textContent).toContain('Thinking')
    rerender(view({ live: false, events: [...events, { kind: 'end', ok: true }] as SessionEvent[] }))
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('SessionView: a message sent to continue an ended session', () => {
  const start = (prompt: string) => ({ kind: 'driver', event: { type: 'start', prompt } }) as SessionEvent
  const ended = [start('Add a page'), { kind: 'end', ok: true, at: '2026-01-01T10:00:00.000Z' }] as SessionEvent[]

  test('makes the box a working session\'s at once: a ⌘Enter straight after queues, before its feed or the list of sessions says it works', async () => {
    readLog.mockResolvedValue(ended)
    render(view({ events: ended }))
    await waitFor(() => expect(screen.getByTestId('composer-live').textContent).toBe('false'))
    fireEvent.click(screen.getByRole('button', { name: 'continue-it' }))
    expect(screen.getByTestId('composer-live').textContent).toBe('true')
  })

  test('is still shown after a reload, until the session writes it as its prompt', async () => {
    readLog.mockResolvedValue(ended)
    const first = render(view({ events: ended }))
    fireEvent.click(screen.getByRole('button', { name: 'continue-it' }))
    expect(await screen.findByText('add a logout button')).toBeTruthy()
    first.unmount()
    // Reloaded before the list of sessions has seen the session continued: its record still says the leg before ended.
    const { rerender } = render(view({ events: ended, card: { status: 'done', endedAt: '2026-01-01T10:00:00.000Z' } as never }))
    expect(await screen.findByText('add a logout button')).toBeTruthy()
    rerender(view({ live: true, events: ended }))
    expect(screen.getByText('add a logout button')).toBeTruthy()
    rerender(view({ live: true, events: [...ended, start('add a logout button')] }))
    await waitFor(() => expect(screen.getAllByText('add a logout button')).toHaveLength(1))
    cleanup()
    render(view({ live: true, events: [...ended, start('add a logout button')] }))
    expect(screen.getAllByText('add a logout button')).toHaveLength(1)
  })

  test('stays out of the box when the session began on it, its record ending before its feed shows the prompt line', async () => {
    readLog.mockResolvedValue(ended)
    givenBack.length = 0
    const { rerender } = render(view({ events: ended }))
    fireEvent.click(screen.getByRole('button', { name: 'continue-it' }))
    // The list of sessions says the new leg ended before this page read its lines.
    const over = { status: 'done', endedAt: new Date(Date.now() + 1000).toISOString() } as never
    rerender(view({ events: ended, card: over }))
    await new Promise(resolve => setTimeout(resolve, 50))
    rerender(view({ events: [...ended, start('add a logout button'), { kind: 'end', ok: true }] as SessionEvent[], card: over }))
    await waitFor(() => expect(screen.getAllByText('add a logout button')).toHaveLength(1))
    expect(givenBack).toEqual([])
  })

  test('stays out of the box when a turn began after it, the feed showing its words otherwise', async () => {
    readLog.mockResolvedValue(ended)
    givenBack.length = 0
    const first = render(view({ events: ended }))
    fireEvent.click(screen.getByRole('button', { name: 'continue-it' }))
    first.unmount()
    vi.useFakeTimers()
    try {
      const after = [...ended, start('add a logout button, please'), { kind: 'end', ok: true }] as SessionEvent[]
      render(view({ live: false, events: after, card: { status: 'done', endedAt: new Date(Date.now() + 1000).toISOString() } as never }))
      await act(async () => {})
      act(() => void vi.advanceTimersByTime(10_000))
      expect(givenBack).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  test('goes back to the box when the session ends after it without beginning on it, five seconds on', async () => {
    readLog.mockResolvedValue(ended)
    givenBack.length = 0
    const first = render(view({ events: ended }))
    fireEvent.click(screen.getByRole('button', { name: 'continue-it' }))
    first.unmount()
    vi.useFakeTimers()
    try {
      render(view({ live: false, events: ended, card: { status: 'failed', endedAt: new Date(Date.now() + 1000).toISOString() } as never }))
      // The ended session's feed is read.
      await act(async () => {})
      act(() => void vi.advanceTimersByTime(4_000))
      expect(givenBack).toEqual([])
      act(() => void vi.advanceTimersByTime(1_500))
      expect(givenBack).toEqual(['add a logout button'])
      expect(screen.queryByText('add a logout button')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  // The browser may be another device, its clock its own: OpenAgent's times say nothing of this page's.
  describe.each([
    ['five minutes ahead of', 300_000],
    ['five minutes behind', -300_000],
  ])('with this browser\'s clock %s OpenAgent\'s', (_, skew) => {
    const openagentAt = (ms: number) => new Date(Date.now() - skew + ms).toISOString()

    test('goes back to the box when the session ends again without beginning on it, five seconds on', async () => {
      const legBefore = { status: 'done', endedAt: openagentAt(-60_000) } as never
      const endedThen = [start('Add a page'), { kind: 'end', ok: true, at: openagentAt(-60_000) }] as SessionEvent[]
      readLog.mockResolvedValue(endedThen)
      givenBack.length = 0
      const first = render(view({ events: endedThen, card: legBefore }))
      fireEvent.click(screen.getByRole('button', { name: 'continue-it' }))
      first.unmount()
      vi.useFakeTimers()
      try {
        render(view({ live: false, events: endedThen, card: { status: 'failed', endedAt: openagentAt(1000) } as never }))
        await act(async () => {})
        act(() => void vi.advanceTimersByTime(5_500))
        expect(givenBack).toEqual(['add a logout button'])
      } finally {
        vi.useRealTimers()
      }
    })

    test('stays on screen while the record still says the leg before ended, the session not yet continued', async () => {
      const legBefore = { status: 'done', endedAt: openagentAt(-60_000) } as never
      const endedThen = [start('Add a page'), { kind: 'end', ok: true, at: openagentAt(-60_000) }] as SessionEvent[]
      readLog.mockResolvedValue(endedThen)
      givenBack.length = 0
      vi.useFakeTimers()
      try {
        render(view({ events: endedThen, card: legBefore }))
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'continue-it' }))
        // Its checkout is being made again: the record is written running only once it is there.
        act(() => void vi.advanceTimersByTime(10_000))
        expect(givenBack).toEqual([])
        expect(screen.getByText('add a logout button')).toBeTruthy()
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
