import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ModulesContext, mountedOf, type MountedAction, type MountedView } from '../lib/use-modules.js'
import { HandoffOffers } from './Places.js'
import type { UiWorkProps } from '../module/index.js'
import { WorkRow } from './WorkRow.js'

const { NextStepLine } = await import('./NextStepLine.js')

// The line above the message box: the first repo with a step waiting, with that step's press.

const work: UiWorkProps = { projectId: 'p1', agentId: 'r1', working: false, ended: true, saving: false }

/** The repos' rows as the modules draw them: each with its next step's press, or with none. */
let steps: Record<string, string | undefined> = {}
/** The repos whose work the person discarded: their steps are still offered. */
let aside = new Set<string>()
const Rows = () => (
  <>
    {Object.entries(steps).map(([name, step]) => (
      <WorkRow key={name} name={name} branch="b" actions={step ? <button type="button" data-next-step>{step}</button> : undefined} setAside={aside.has(name)} />
    ))}
  </>
)
const rows: MountedView<'chat.work'> = { place: 'chat.work', id: 'rows', View: Rows, package: '@openagt/git-branches', projects: ['p1'] }
const draw = (props: UiWorkProps = work) => (
  <ModulesContext.Provider value={mountedOf({ views: { 'chat.work': [rows] } })}>
    <NextStepLine work={props} />
  </ModulesContext.Provider>
)

const line = () => screen.getByRole('group', { name: 'Next step', hidden: true }).parentElement!
const shownRows = () => [...line().querySelectorAll<HTMLElement>('[data-work-row]')].filter(row => !row.hidden).map(row => row.getAttribute('aria-label'))

beforeEach(() => {
  localStorage.clear()
  aside = new Set()
})
afterEach(cleanup)

describe('the line above the message box', () => {
  test('shows the first repo with a step waiting, and that step alone; "N more" says how many others wait', () => {
    steps = { 'test-project': undefined, 'oa-newuser': 'Commit', 'recipe-box': 'Open PR' }
    render(draw())
    expect(line().hidden).toBe(false)
    expect(shownRows()).toEqual(['oa-newuser: its work'])
    expect(screen.getByRole('button', { name: '1 more' })).toBeTruthy()
  })

  test('with no step waiting there is no line', () => {
    steps = { 'test-project': undefined }
    render(draw())
    expect(line().hidden).toBe(true)
  })

  test('its ✕ hides it, and this browser keeps that for the session; the next step waiting brings it back', () => {
    steps = { 'oa-newuser': 'Commit' }
    render(draw())
    fireEvent.click(screen.getByRole('button', { name: 'Hide until the next step' }))
    expect(line().hidden).toBe(true)
    // Back on the session later: still hidden.
    cleanup()
    render(draw())
    expect(line().hidden).toBe(true)
    // Another session's line is its own.
    cleanup()
    render(draw({ ...work, agentId: 'r2' }))
    expect(line().hidden).toBe(false)
    cleanup()
    // The commit made, the next step is another: the line is back.
    steps = { 'oa-newuser': 'Open PR' }
    render(draw())
    expect(line().hidden).toBe(false)
  })

  test('a step that goes is read and drawn in one go: no moment between, where a press would land on a line standing empty', async () => {
    steps = { 'oa-newuser': 'Commit' }
    render(draw())
    expect(line().hidden).toBe(false)
    // The step taken away as a module's row takes it, outside React's own turn; then the observer's turn, and no other.
    screen.getByRole('button', { name: 'Commit' }).removeAttribute('data-next-step')
    await Promise.resolve()
    expect(line().hidden).toBe(true)
  })

  test('work the person discarded waits on nobody: the line leaves its repo out, though its steps are still offered, and takes it back once it waits again', async () => {
    steps = { 'oa-newuser': 'Open PR', 'recipe-box': 'Open PR' }
    aside = new Set(['oa-newuser'])
    const { rerender } = render(draw())
    expect(shownRows()).toEqual(['recipe-box: its work'])
    expect(screen.queryByRole('button', { name: '1 more' })).toBeNull()
    // Discarded as the line stands: it goes at once, and with nothing else waiting the line goes too.
    steps = { 'oa-newuser': 'Open PR' }
    aside = new Set()
    await act(async () => rerender(draw({ ...work, saving: true })))
    expect(line().hidden).toBe(false)
    aside = new Set(['oa-newuser'])
    await act(async () => rerender(draw()))
    expect(line().hidden).toBe(true)
    // New work on it: it waits again.
    aside = new Set()
    await act(async () => rerender(draw({ ...work, saving: true })))
    expect(line().hidden).toBe(false)
  })

  test('a step that comes after the line was drawn is read as it comes', async () => {
    steps = { 'oa-newuser': undefined }
    const { rerender } = render(draw())
    expect(line().hidden).toBe(true)
    steps = { 'oa-newuser': 'Commit' }
    await act(async () => rerender(draw({ ...work, saving: true })))
    expect(line().hidden).toBe(false)
  })
})

describe('the line after a press', () => {
  /** A run whose next step is one press, `label`, which says `said` and leaves nothing to press after it. */
  function pressing(label: string, said: string) {
    let merged = false
    const run = vi.fn(async () => {
      merged = true
      return { ok: true as const, said }
    })
    const merge: MountedAction<'chat.handoff'> = { place: 'chat.handoff', id: 'merge', label, run, offer: () => (merged ? undefined : {}), package: '@openagt/git-branches', module: 'git-branches', projects: ['p1'] }
    const Row = (props: UiWorkProps) => <WorkRow name="ticket-platform" branch="agent-x" actions={<HandoffOffers projectId={props.projectId} agentId={props.agentId} />} />
    const row: MountedView<'chat.work'> = { place: 'chat.work', id: 'row', View: Row, package: '@openagt/git-branches', projects: ['p1'] }
    const modules = mountedOf({ views: { 'chat.work': [row] }, actions: { 'chat.handoff': [merge] } })
    return (props: UiWorkProps = work) => (
      <ModulesContext.Provider value={modules}>
        <NextStepLine work={props} />
      </ModulesContext.Provider>
    )
  }

  test('a press that leaves nothing to press says what it did where the bar was, until its ✕', async () => {
    const page = pressing('Merge', 'Merged into main.')
    render(page())
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull())
    expect(line().hidden).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('Merged into main.')
    fireEvent.click(screen.getByRole('button', { name: 'Hide until the next step' }))
    expect(line().hidden).toBe(true)
  })

  test('what is now waiting is said too, until the run\'s pull request moves on', async () => {
    const page = pressing('Merge PR', 'PR #4 merges when its checks pass.')
    const open = { ...work, agentId: 'r5', pr: { number: 4, url: 'u4', state: 'open' as const } }
    const { rerender } = render(page(open))
    fireEvent.click(await screen.findByRole('button', { name: 'Merge PR' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('PR #4 merges when its checks pass.'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Merge PR' })).toBeNull())
    expect(line().hidden).toBe(false)
    // Its checks passed and it merged: the line has nothing to say any more.
    rerender(page({ ...open, pr: { ...open.pr, state: 'merged' as const } }))
    await waitFor(() => expect(line().hidden).toBe(true))
  })
})

describe('the line after a refused press', () => {
  test("why it was refused is said whole under the line, and stays as the step is read again, until it is dismissed or the press says otherwise", async () => {
    const reason = 'Could not push the branch: GitHub refused it: the branch changes the workflow file .github/workflows/ci.yml, and the GitHub login OpenAgent pushes with may not change workflows. Give that login the workflow permission (`gh auth refresh -s workflow` in a terminal) and press again, or take the change to .github/workflows/ci.yml out of the branch.'
    let answer: { ok: true } | { ok: false; error: string } = { ok: false, error: reason }
    const run = vi.fn(async () => answer)
    let reads = 0
    const open: MountedAction<'chat.handoff'> = { place: 'chat.handoff', id: 'open-pr', label: 'Open PR', run, offer: () => (reads++, {}), package: '@openagt/github', module: 'github', projects: ['p1'] }
    const Row = (props: UiWorkProps) => <WorkRow name="ticket-platform" branch="agent-x" actions={<HandoffOffers projectId={props.projectId} agentId={props.agentId} again={props.saving} />} />
    const row: MountedView<'chat.work'> = { place: 'chat.work', id: 'row', View: Row, package: '@openagt/git-branches', projects: ['p1'] }
    const modules = mountedOf({ views: { 'chat.work': [row] }, actions: { 'chat.handoff': [open] } })
    const page = (props: UiWorkProps) => (
      <ModulesContext.Provider value={modules}>
        <NextStepLine work={props} />
      </ModulesContext.Provider>
    )
    const session = { ...work, agentId: 'r9' }
    const { rerender } = render(page(session))
    fireEvent.click(await screen.findByRole('button', { name: 'Open PR' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(reason)
    expect(alert.querySelector('p')!.className).not.toContain('truncate')
    // The step is read again (the branch moved): the reason stays, said once, the press beside it.
    const before = reads
    rerender(page({ ...session, saving: true }))
    await waitFor(() => expect(reads).toBeGreaterThan(before))
    expect(screen.getAllByRole('alert').map(each => each.textContent)).toEqual([reason])
    expect(screen.getByRole('button', { name: 'Open PR' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()
    // Refused again, then pressed once more and done: what it says now takes the reason's place.
    fireEvent.click(screen.getByRole('button', { name: 'Open PR' }))
    await screen.findByRole('alert')
    answer = { ok: true }
    fireEvent.click(screen.getByRole('button', { name: 'Open PR' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})
