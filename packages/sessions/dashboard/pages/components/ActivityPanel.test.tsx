import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ModulesContext, mountedOf } from '@openagt/ui/module/testing'
import { WorkRow, type UiChatPartProps } from '@openagt/sessions/parts'
import { openMenu } from '../../../../ui/dashboard/module/testing.js'
import { COMPACTS_NEXT } from './ContextCaps.js'

const stopTask = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ ok: true })))
vi.mock('../../parts/server.js', () => ({ projectSessions: { stopTask } }))

const { ActivityPanel } = await import('./ActivityPanel.js')

afterEach(cleanup)

const session: UiChatPartProps = { projectId: 'p1', sessionId: 'r1', working: false, ended: true, saving: false }
const base = { runsOn: 'This computer', background: [], subagents: [], session }
const part = (name: string) => screen.getByRole('region', { name })
const rows = (name: string) => [...part(name).querySelectorAll('.truncate:not(.truncate .truncate)')].map(row => row.textContent)

describe("a session's Activity panel", () => {
  test('its Environment, as Claude Code\'s: where it runs, the project as its repository names it, the copied repos the modules list, then the branch', () => {
    const Copies = () => <p>suleimansh/oa-newuser</p>
    render(
      <ModulesContext.Provider value={mountedOf({ views: { 'chat.part': [{ place: 'chat.part', at: 'environment', id: 'copies', View: Copies, package: '@openagt/git-branches', projects: ['p1'] }] } })}>
        <ActivityPanel {...base} project={{ name: 'test-project', address: 'github.com/suleimansh/test-project' }} branch="agent-2026-11-24T15-37-40-716Z" />
      </ModulesContext.Provider>,
    )
    expect(part('Environment').textContent).toBe('EnvironmentThis computersuleimansh/test-projectsuleimansh/oa-newuseragent-2026-11-24T15-37-40-716Z')
  })

  test('its Background tasks say how many finished beside the ones that session, also once none runs', () => {
    render(<ActivityPanel {...base} background={[{ id: 'b1', description: 'Start the dev server', since: new Date().toISOString() }]} finished={1} />)
    expect(within(part('Background tasks')).getByText('Start the dev server')).toBeTruthy()
    expect(within(part('Background tasks')).getByText('1 finished')).toBeTruthy()
    cleanup()
    render(<ActivityPanel {...base} finished={2} />)
    expect(within(part('Background tasks')).getByText('2 finished')).toBeTruthy()
  })

  test('a project with no remote is named by its name; a session with no project has no project row', () => {
    render(<ActivityPanel {...base} project={{ name: 'notes' }} />)
    expect(rows('Environment')).toEqual(['This computer', 'notes'])
    cleanup()
    render(<ActivityPanel {...base} />)
    expect(rows('Environment')).toEqual(['This computer'])
  })

  test('how full its context is, with a bar, as its last turn left it; none when nobody can measure it', () => {
    render(<ActivityPanel {...base} context={{ used: 62_000, size: 200_000 }} />)
    expect(part('Context').textContent).toBe('Context31% used62.0k / 200kAs of the last turn.')
    expect(within(part('Context')).getByRole('img', { name: '31% of the context used' })).toBeTruthy()
    cleanup()
    render(<ActivityPanel {...base} />)
    expect(screen.queryByRole('region', { name: 'Context' })).toBeNull()
  })

  test('while the agent works, its context fills up as it goes: each new reading shows without waiting for the turn to end', () => {
    const working = { ...session, working: true, ended: false }
    const { rerender } = render(<ActivityPanel {...base} session={working} context={{ used: 0, size: 1_000_000 }} />)
    expect(part('Context').textContent).toBe('Context0% used0 / 1.0MUpdates as the agent works.')
    rerender(<ActivityPanel {...base} session={working} context={{ used: 310_000, size: 1_000_000 }} />)
    expect(part('Context').textContent).toBe('Context31% used310k / 1.0MUpdates as the agent works.')
    expect(within(part('Context')).getByRole('img', { name: '31% of the context used' })).toBeTruthy()
  })

  test("its size is the press that changes it where the session takes a message (#2598): the caps under the model's window and its full window, the one in force ticked, a pick shown as the next message's", async () => {
    const onPick = vi.fn()
    const choice = { pick: 500_000, window: 1_000_000, onPick }
    const { rerender } = render(<ActivityPanel {...base} context={{ used: 310_000, size: 500_000 }} contextChoice={choice} />)
    const size = within(part('Context')).getByRole('button', { name: 'Context size: 500k' })
    expect(part('Context').textContent).toBe('Context62% used310k / 500kAs of the last turn.')
    await openMenu(size)
    const items = screen.getAllByRole('menuitem')
    expect(items.map(item => [item.textContent, item.querySelector('svg') !== null])).toEqual([['200k', false], ['500kDefault', true], ['Full window1M', false]])
    // Under what the session holds now: offered, its hover saying what it does.
    expect(items[0]!.getAttribute('title')).toBe(COMPACTS_NEXT)
    fireEvent.click(screen.getByRole('menuitem', { name: /Full window/ }))
    expect(onPick).toHaveBeenCalledWith('full')
    rerender(<ActivityPanel {...base} context={{ used: 310_000, size: 500_000 }} contextChoice={{ ...choice, pending: 'full' }} />)
    expect(part('Context').textContent).toBe('Context62% used310k / 500kAs of the last turn.Full window from your next message')
    cleanup()
    // Where the session takes no message from here (another computer's), the size is only read.
    render(<ActivityPanel {...base} context={{ used: 310_000, size: 500_000 }} />)
    expect(within(part('Context')).queryByRole('button')).toBeNull()
  })

  test('never more than all of it, and nearly full it says what happens next: the agent summarizes and carries on', () => {
    render(<ActivityPanel {...base} context={{ used: 224_000, size: 200_000 }} />)
    expect(part('Context').textContent).toBe('Context100% used200k / 200kNearly full: the agent will summarize the older part of the conversation and carry on.')
    cleanup()
    render(<ActivityPanel {...base} context={{ used: 224_000, size: 1_000_000 }} />)
    expect(part('Context').textContent).toBe('Context22% used224k / 1.0MAs of the last turn.')
  })

  test('what runs in the background, while anything does: its subagents, which open, then its background commands', () => {
    const open = vi.fn()
    render(<ActivityPanel {...base} subagents={[{ key: 'call:a', name: 'Count README lines' }]} background={[{ id: 't1', description: 'pnpm test', since: new Date().toISOString() }]} onOpenSubagent={open} />)
    expect(rows('Background tasks')).toEqual(['Count README lines', 'pnpm test'])
    fireEvent.click(within(part('Background tasks')).getByText('Count README lines'))
    expect(open).toHaveBeenCalledWith('call:a')
    cleanup()
    render(<ActivityPanel {...base} />)
    expect(screen.queryByRole('region', { name: 'Background tasks' })).toBeNull()
  })

  test("each has its ■, which stops that one alone: a subagent by the task its agent provider named, none for one it named none", () => {
    render(<ActivityPanel {...base} subagents={[{ key: 'call:a', name: 'Count README lines', task: 'aac4' }, { key: 'call:b', name: 'Codex reviewer' }]} background={[{ id: 't1', description: 'pnpm test', since: new Date().toISOString() }]} />)
    expect(within(part('Background tasks')).getAllByRole('button', { name: /^Stop / }).map(button => button.getAttribute('aria-label'))).toEqual(['Stop Count README lines', 'Stop pnpm test'])
    fireEvent.click(within(part('Background tasks')).getByRole('button', { name: 'Stop Count README lines' }))
    fireEvent.click(within(part('Background tasks')).getByRole('button', { name: 'Stop pnpm test' }))
    expect(stopTask.mock.calls).toEqual([['p1', { sessionId: 'r1', task: 'aac4' }], ['p1', { sessionId: 'r1', task: 't1' }]])
  })

  test("its Changes hold the modules' rows, told the session's work", () => {
    const Row = (props: UiChatPartProps) => <div data-work-row>{`${props.projectId} ${props.sessionId} ${props.ended}`}</div>
    render(
      <ModulesContext.Provider value={mountedOf({ views: { 'chat.part': [{ place: 'chat.part', at: 'work', id: 'project', View: Row, package: '@openagt/git-branches', projects: ['p1'] }] } })}>
        <ActivityPanel {...base} />
      </ModulesContext.Provider>,
    )
    expect(within(part('Changes')).getByText('p1 r1 true')).toBeTruthy()
  })

  /** The project's row, as git-branches draws it: its request merged, and files left uncommitted since. */
  const Project = ({ pr }: UiChatPartProps) => (pr ? <WorkRow project name="shop" pr={pr} actions={<button type="button" data-next-step>Commit</button>} /> : null)
  const changes = (states: readonly ('open' | 'merged' | 'closed')[], last?: 'merged') => (
    <ModulesContext.Provider value={mountedOf({ views: { 'chat.part': [{ place: 'chat.part', at: 'work', id: 'project', View: Project, package: '@openagt/git-branches', projects: ['p1'] }] } })}>
      <ActivityPanel {...base} session={{ ...session, projectName: 'shop', ...(last ? { pr: { number: 9, url: 'https://x/pull/9', state: last } } : {}), earlierPrs: states.map((state, at) => ({ number: at + 1, url: `https://x/pull/${at + 1}`, state, title: `Title ${at + 1}`, diff: { additions: 4, deletions: 1 } })) }} />
    </ModulesContext.Provider>
  )

  test('with more than three pull requests, each row says its title in place of the project and its count, and the merged and closed ones are counted on one line that unfolds them; a merged one with a step still waiting is not among them', async () => {
    const { rerender } = render(changes(['merged', 'open', 'closed'], 'merged'))
    // #9 is merged too, and has a step.
    const fold = within(part('Changes')).getByRole('button', { name: '1 merged, 1 closed' })
    expect(fold.getAttribute('aria-expanded')).toBe('false')
    expect(within(part('Changes')).getByRole('group', { name: 'shop #2: its work' }).textContent).toBe('#2Title 2')
    fireEvent.click(fold)
    expect(fold.getAttribute('aria-expanded')).toBe('true')
    // #2 merges: it is counted with them.
    rerender(changes(['merged', 'merged', 'closed'], 'merged'))
    await waitFor(() => expect(within(part('Changes')).getByRole('button', { name: '2 merged, 1 closed' })).toBeTruthy())
  })

  test('with three or fewer, every row is there as it is, and nothing folds', () => {
    render(changes(['merged', 'open', 'closed']))
    expect(within(part('Changes')).queryByRole('button', { name: /merged/ })).toBeNull()
    expect(within(part('Changes')).getByRole('group', { name: 'shop #1: its work' }).textContent).toBe('shop#1+4 −14 lines added, 1 removedMerged')
  })
})

describe("a session's usage limit in its Activity panel", () => {
  test('the figure as the newest reading says it, and when it resets: the chat says it only as it changes', () => {
    render(<ActivityPanel {...base} usageLimit={{ window: 'seven_day', status: 'allowed_warning', percentUsed: 61, resetsAt: Date.UTC(2026, 11, 8, 17) }} />)
    expect(part('Usage limit').textContent).toMatch(/^Usage limitThe weekly limit is almost reached: 39% left\.Resets /)
    cleanup()
    render(<ActivityPanel {...base} />)
    expect(screen.queryByRole('region', { name: 'Usage limit' })).toBeNull()
  })
})
