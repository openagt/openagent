import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { SessionEvent } from '../../../src/log/session-event.js'

// The menu reads OpenAgent and has tests of its own: here it is a stand-in that says what it was
// handed, so what the bar lays out, and what it leaves out, is checked on what is really on screen.
const menus = vi.hoisted(() => [] as Record<string, unknown>[])
vi.mock('./SessionActionsMenu.js', () => ({
  SessionActionsMenu: (props: { projectId: string; sessionId: string; label?: string; size?: string; details?: { open: boolean; onToggle: () => void } }) => {
    menus.push(props)
    return (
      <button type="button" onClick={props.details?.onToggle}>
        {`[${props.label ?? 'no name'} ⌄]`}
      </button>
    )
  },
}))

const { SessionActionBar } = await import('./SessionActionBar.js')

afterEach(cleanup)

const session = { kind: 'session', driver: 'claude-code', workspace: '/w' }
const said = { kind: 'driver', event: { type: 'text', text: 'working' } }
const reason = "codex exited (1): You've hit your usage limit."
const AGENTS = {
  running: [session, said],
  finished: [session, said, { kind: 'end', ok: true }],
  failed: [session, said, { kind: 'end', ok: false, detail: reason }],
  stopped: [session, said, { kind: 'end', ok: false, stopped: true }],
  'waiting for an answer': [session, said, { kind: 'end', ok: false, waiting: true }],
} as unknown as Record<string, SessionEvent[]>

const lastSession = () => menus.at(-1)!

describe('SessionActionBar', () => {
  test.each(Object.keys(AGENTS))('a %s agent: the name as its menu, and no other menu (the project\'s is in the sidebar); no status word, no clean or dirty, no branch, no project or place', kind => {
    const { container } = render(<SessionActionBar projectId="p1" sessionId="session-1" events={AGENTS[kind]!} label="Dark mode" />)
    // All the bar says, word for word: nothing of the agent's state, of its tree, of its branch.
    expect(container.textContent).toBe('[Dark mode ⌄]')
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  test('the session\'s state stands after its name, in the session table\'s word on its soft fill', () => {
    const { container } = render(<SessionActionBar projectId="p1" sessionId="session-1" events={AGENTS.running!} label="Dark mode" stands={{ state: 'running', word: 'working' }} />)
    expect(container.textContent).toBe('[Dark mode ⌄]Working')
    // Told to a screen reader as it changes.
    expect(screen.getByRole('status', { name: 'State' }).textContent).toBe('Working')
    // The mark is drawn in the pill's own colour, the state's.
    expect(container.querySelector('svg')!.getAttribute('class')).toContain('text-current')
    expect(container.querySelector('svg')!.parentElement!.className).toContain('text-info')
  })

  test('a session in the background says so, with how long it has waited there, counted on as it waits', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-14T18:29:00.000Z'), toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      const { container } = render(<SessionActionBar projectId="p1" sessionId="session-1" events={AGENTS.running!} label="Dark mode" stands={{ state: 'background', word: 'in background' }} since="2026-12-14T18:10:00.000Z" />)
      expect(container.textContent).toBe('[Dark mode ⌄]In background · 19m')
      act(() => void vi.advanceTimersByTime(60_000))
      expect(container.textContent).toBe('[Dark mode ⌄]In background · 20m')
      // Not told again with each minute.
      expect(screen.getByText(/20m/).closest('[aria-live="off"]')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  test('past the spacer, the count of errors and then the panes\' icons, where the "New agent session" page has them; no menu of the project\'s', () => {
    const error = { kind: 'error', message: 'The push was rejected' }
    const { container } = render(<SessionActionBar projectId="p1" sessionId="session-1" events={[...AGENTS.running!, error] as SessionEvent[]} label="Dark mode" />)
    expect(menus.every(menu => menu['sessionId'] === 'session-1')).toBe(true)
    const [name, ...rest] = [...container.firstElementChild!.firstElementChild!.children]
    expect(name!.textContent).toBe('[Dark mode ⌄]')
    expect(rest.map(child => child.textContent)).toEqual(['', '1 error', ''])
    expect(rest[0]!.className).toContain('grow')
  })

  test('the count of errors is still said, for a running agent and for one that ended, at the bar\'s end', () => {
    const error = { kind: 'error', message: 'The push was rejected' }
    for (const kind of ['running', 'finished', 'stopped']) {
      const { container } = render(<SessionActionBar projectId="p1" sessionId="session-1" events={[...AGENTS[kind]!.slice(0, 2), error, ...AGENTS[kind]!.slice(2)] as SessionEvent[]} label="Dark mode" />)
      expect(screen.getByRole('alert').textContent).toBe('1 error')
      expect(container.textContent).toBe('[Dark mode ⌄]1 error')
      cleanup()
    }
  })

  test('the bar starts 16 in on every screen, the sidebar opening from the bar of pages on a phone; its end is its own, for the panes\' icons', () => {
    const { container } = render(<SessionActionBar projectId="p1" sessionId="session-1" events={AGENTS.finished!} label="Dark mode" />)
    const row = container.firstElementChild!.firstElementChild!.className.split(' ')
    for (const cls of ['pr-2', 'pl-4']) expect(row).toContain(cls)
    expect(row).not.toContain('pr-12')
    // As tall as the "New agent session" page's row and an open pane's header, so the three stand level;
    // unlike a pane's header, a line under it only while the chat is scrolled under it.
    expect(row).toContain('h-11')
    expect(row.join(' ')).not.toMatch(/border/)
    expect(container.firstElementChild!.className).toBe('shadow-[inset_0_-1px_0_var(--color-border)]')
    // The menu is the agent's own: it is handed the agent.
    expect(lastSession()['sessionId']).toBe('session-1')
  })

  test('a name not known yet is still the session\'s menu, handed no name', () => {
    render(<SessionActionBar projectId="p1" sessionId="session-1" events={[]} />)
    expect(screen.getByRole('button', { name: '[no name ⌄]' })).toBeTruthy()
  })

  test('the session\'s menu shows and hides the detail under the bar, when the page has one', () => {
    const onToggle = vi.fn()
    const { rerender } = render(<SessionActionBar projectId="p1" sessionId="session-1" events={AGENTS.finished!} label="Dark mode" onToggle={onToggle} />)
    expect(lastSession()['details']).toMatchObject({ open: false })
    screen.getByRole('button', { name: '[Dark mode ⌄]' }).click()
    expect(onToggle).toHaveBeenCalledTimes(1)
    rerender(<SessionActionBar projectId="p1" sessionId="session-1" events={AGENTS.finished!} label="Dark mode" onToggle={onToggle} expanded />)
    expect(lastSession()['details']).toMatchObject({ open: true })
    rerender(<SessionActionBar projectId="p1" sessionId="session-1" events={AGENTS.finished!} label="Dark mode" />)
    expect(lastSession()['details']).toBeUndefined()
  })
})
