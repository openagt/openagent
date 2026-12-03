import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Laptop } from 'lucide-react'
import { ModulesContext, mountedOf } from '../lib/use-modules.js'
import type { UiWorkProps } from '../module/index.js'

const stopTask = vi.fn(async (..._args: unknown[]) => ({ ok: true }))
vi.mock('../rpc/control.js', () => ({ stopTask }))

const { ActivityPanel } = await import('./ActivityPanel.js')

afterEach(cleanup)

const work: UiWorkProps = { projectId: 'p1', agentId: 'r1', working: false, ended: true, saving: false }
const base = { runsOn: 'This machine', runsOnIcon: Laptop, background: [], subagents: [], work }
const part = (name: string) => screen.getByRole('region', { name })
const rows = (name: string) => [...part(name).querySelectorAll('.truncate:not(.truncate .truncate)')].map(row => row.textContent)

describe("a session's Activity panel", () => {
  test('its Environment, as Claude Code\'s: where it runs, the project as its repository names it, the copied repos the modules list, then the branch', () => {
    const Copies = () => <p>suleimansh/oa-newuser</p>
    render(
      <ModulesContext.Provider value={mountedOf({ views: { 'chat.environment': [{ place: 'chat.environment', id: 'copies', View: Copies, package: '@openagt/git-branches', projects: ['p1'] }] } })}>
        <ActivityPanel {...base} project={{ name: 'test-project', address: 'github.com/suleimansh/test-project' }} branch="agent-2026-11-24T15-37-40-716Z" />
      </ModulesContext.Provider>,
    )
    expect(part('Environment').textContent).toBe('EnvironmentThis machinesuleimansh/test-projectsuleimansh/oa-newuseragent-2026-11-24T15-37-40-716Z')
  })

  test('its Background tasks say how many finished beside the ones that run, also once none runs', () => {
    render(<ActivityPanel {...base} background={[{ id: 'b1', description: 'Start the dev server', since: new Date().toISOString() }]} finished={1} />)
    expect(within(part('Background tasks')).getByText('Start the dev server')).toBeTruthy()
    expect(within(part('Background tasks')).getByText('1 finished')).toBeTruthy()
    cleanup()
    render(<ActivityPanel {...base} finished={2} />)
    expect(within(part('Background tasks')).getByText('2 finished')).toBeTruthy()
  })

  test('a project with no remote is named by its name; a session with no project has no project row', () => {
    render(<ActivityPanel {...base} project={{ name: 'notes' }} />)
    expect(rows('Environment')).toEqual(['This machine', 'notes'])
    cleanup()
    render(<ActivityPanel {...base} />)
    expect(rows('Environment')).toEqual(['This machine'])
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
    const working = { ...work, working: true, ended: false }
    const { rerender } = render(<ActivityPanel {...base} work={working} context={{ used: 0, size: 1_000_000 }} />)
    expect(part('Context').textContent).toBe('Context0% used0 / 1.0MUpdates as the agent works.')
    rerender(<ActivityPanel {...base} work={working} context={{ used: 310_000, size: 1_000_000 }} />)
    expect(part('Context').textContent).toBe('Context31% used310k / 1.0MUpdates as the agent works.')
    expect(within(part('Context')).getByRole('img', { name: '31% of the context used' })).toBeTruthy()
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

  test("each has its ■, which stops that one alone: a subagent by the task its coding agent named, none for one it named none", () => {
    render(<ActivityPanel {...base} subagents={[{ key: 'call:a', name: 'Count README lines', task: 'aac4' }, { key: 'call:b', name: 'Codex reviewer' }]} background={[{ id: 't1', description: 'pnpm test', since: new Date().toISOString() }]} />)
    expect(within(part('Background tasks')).getAllByRole('button', { name: /^Stop / }).map(button => button.getAttribute('aria-label'))).toEqual(['Stop Count README lines', 'Stop pnpm test'])
    fireEvent.click(within(part('Background tasks')).getByRole('button', { name: 'Stop Count README lines' }))
    fireEvent.click(within(part('Background tasks')).getByRole('button', { name: 'Stop pnpm test' }))
    expect(stopTask.mock.calls).toEqual([['p1', 'r1', 'aac4'], ['p1', 'r1', 't1']])
  })

  test("its Changes hold the modules' rows, told the session's work", () => {
    const Row = (props: UiWorkProps) => <div data-work-row>{`${props.projectId} ${props.agentId} ${props.ended}`}</div>
    render(
      <ModulesContext.Provider value={mountedOf({ views: { 'chat.work': [{ place: 'chat.work', id: 'project', View: Row, package: '@openagt/git-branches', projects: ['p1'] }] } })}>
        <ActivityPanel {...base} />
      </ModulesContext.Provider>,
    )
    expect(within(part('Changes')).getByText('p1 r1 true')).toBeTruthy()
  })
})

describe("a session's quota in its Activity panel", () => {
  test('the figure as the newest reading says it, and when it resets: the chat says it only as it changes', () => {
    render(<ActivityPanel {...base} quota={{ window: 'seven_day', status: 'allowed_warning', percentUsed: 61, resetsAt: Date.UTC(2026, 11, 8, 17) }} />)
    expect(part('Quota').textContent).toMatch(/^QuotaThe seven-day quota is running low: 61% used\.Resets /)
    cleanup()
    render(<ActivityPanel {...base} />)
    expect(screen.queryByRole('region', { name: 'Quota' })).toBeNull()
  })
})
