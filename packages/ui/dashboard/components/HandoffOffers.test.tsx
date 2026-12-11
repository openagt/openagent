import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { UiOffer } from '../module/index.js'
import { ModulesContext, mountedOf, type MountedAction } from '../lib/use-modules.js'

const { HandoffOffers } = await import('./Places.js')
const { StepAsIcon, WorkRowPlace } = await import('./WorkRow.js')
const { GitMerge } = await import('lucide-react')

// A session's next step, as its row draws it: back on a session, the step it last offered.

afterEach(cleanup)

/** The modules' answer to "what do you offer?", as each test sets it: `null` never answers. */
let answer: UiOffer | null = {}
const openPr: MountedAction<'chat.handoff'> = {
  place: 'chat.handoff',
  id: 'open-pr',
  label: 'Open PR',
  offer: () => (answer === null ? new Promise<UiOffer>(() => {}) : answer),
  package: '@openagt/github',
  module: 'github',
  projects: ['p1'],
}
const draw = (agentId: string) =>
  render(
    <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [openPr] } })}>
      <HandoffOffers projectId="p1" agentId={agentId} repo="oa-newuser" />
    </ModulesContext.Provider>,
  )

describe('the next step of a session', () => {
  test('back on a session, the step it last offered is drawn at once, while the modules are asked again; another session waits for its own', async () => {
    answer = {}
    draw('r1')
    expect(await screen.findByRole('button', { name: 'Open PR' })).toBeTruthy()
    cleanup()
    // The modules slow to answer now: the step known for r1 stands meanwhile.
    answer = null
    draw('r1')
    expect(screen.getByRole('button', { name: 'Open PR' })).toBeTruthy()
    cleanup()
    draw('r2')
    expect(screen.queryByRole('button', { name: 'Open PR' })).toBeNull()
  })

  test("its arrow lists every choice, the press too, as Claude Code's Create PR does, a line above the first that loses something", async () => {
    const action = (id: string, label: string, rank: number, offer: UiOffer = {}): MountedAction<'chat.handoff'> => ({ place: 'chat.handoff', id, label, offer: () => ({ rank, ...offer }), package: '@openagt/github', module: 'github', projects: ['p1'] })
    render(
      <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [action('close-pr', 'Close PR', 70, { danger: true }), action('merge-pr', 'Merge PR', 20), action('pr-page', 'Open on GitHub', 60)] } })}>
        <HandoffOffers projectId="p1" agentId="r3" />
      </ModulesContext.Provider>,
    )
    expect(await screen.findByRole('button', { name: 'Merge PR' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Other choices' }))
    const menu = await screen.findByRole('menu')
    expect([...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map(one => (one.getAttribute('role') === 'separator' ? '—' : one.textContent))).toEqual(['Merge PR', 'Open on GitHub', '—', 'Close PR'])
    expect(screen.getByRole('menuitem', { name: 'Close PR' }).className).toContain('text-danger')
  })

  test("one that cannot be pressed now (Merge PR while its request conflicts): greyed, its hover says why, a press does nothing", async () => {
    let ran = 0
    const merge: MountedAction<'chat.handoff'> = { place: 'chat.handoff', id: 'merge-pr', label: 'Merge PR', offer: () => ({ disabled: true, title: "Can't merge: conflicts with main", rank: 20 }), run: async () => (ran++, { ok: true }), package: '@openagt/github', module: 'github', projects: ['p1'] }
    render(
      <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [merge] } })}>
        <HandoffOffers projectId="p1" agentId="r-conflict" />
      </ModulesContext.Provider>,
    )
    const press = await screen.findByRole('button', { name: 'Merge PR' })
    expect(press.getAttribute('aria-disabled')).toBe('true')
    expect(press.getAttribute('title')).toBe("Can't merge: conflicts with main")
    fireEvent.click(press)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(ran).toBe(0)
  })

  test("what it says beside its press: drawn on the line above the box; in the Activity panel's one-line row, the press's hover", async () => {
    answer = { note: 'Nothing committed — README.md left uncommitted.', title: 'Commits README.md' }
    const draw = (place: 'line' | 'activity') =>
      render(
        <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [openPr] } })}>
          <WorkRowPlace.Provider value={place}>
            <HandoffOffers projectId="p1" agentId={`r-${place}`} />
          </WorkRowPlace.Provider>
        </ModulesContext.Provider>,
      )
    draw('line')
    expect(await screen.findByText('Nothing committed — README.md left uncommitted.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open PR' }).getAttribute('title')).toBe('Commits README.md')
    cleanup()
    draw('activity')
    const press = await screen.findByRole('button', { name: 'Open PR' })
    expect(screen.queryByText('Nothing committed — README.md left uncommitted.')).toBeNull()
    expect(press.getAttribute('title')).toBe('Commits README.md\nNothing committed — README.md left uncommitted.')
  })

  test("on a row whose step is its icon (a pull request's, in the panel): the icon, named by its words, which its tooltip says with its hover; on the line above the box, words", async () => {
    const merge: MountedAction<'chat.handoff'> = { place: 'chat.handoff', id: 'merge-pr', label: 'Merge PR', icon: GitMerge, offer: () => ({ title: 'Merges PR #7 now, or once its checks pass', rank: 20 }), package: '@openagt/github', module: 'github', projects: ['p1'] }
    const draw = (place: 'line' | 'activity', actions = [merge]) =>
      render(
        <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': actions } })}>
          <WorkRowPlace.Provider value={place}>
            <StepAsIcon.Provider value>
              <HandoffOffers projectId="p1" agentId={`r-icon-${place}-${actions.length}`} />
            </StepAsIcon.Provider>
          </WorkRowPlace.Provider>
        </ModulesContext.Provider>,
      )
    draw('activity')
    const press = await screen.findByRole('button', { name: 'Merge PR' })
    expect(press.textContent).toBe('')
    expect(press.querySelector('svg')).toBeTruthy()
    expect(press.getAttribute('title')).toBeNull()
    fireEvent.mouseEnter(press)
    fireEvent.pointerMove(press)
    fireEvent.focus(press)
    expect((await screen.findByRole('tooltip')).textContent).toBe('Merge PR\nMerges PR #7 now, or once its checks pass')
    cleanup()
    draw('line')
    expect((await screen.findByRole('button', { name: 'Merge PR' })).textContent).toBe('Merge PR')
    cleanup()
    // A press with no icon keeps its words.
    draw('activity', [openPr])
    expect((await screen.findByRole('button', { name: 'Open PR' })).textContent).toBe('Open PR')
  })

  test('a press in one place asks again every place showing the same step: the line above the box after the panel row', async () => {
    let opened = false
    const open: MountedAction<'chat.handoff'> = { ...openPr, id: 'open-pr', offer: () => (opened ? { label: 'Merge PR' } : {}), run: async () => ((opened = true), { ok: true }) }
    render(
      <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [open] } })}>
        <div data-testid="panel"><HandoffOffers projectId="p1" agentId="r-both" repo="oa-newuser" /></div>
        <div data-testid="line"><HandoffOffers projectId="p1" agentId="r-both" repo="oa-newuser" /></div>
      </ModulesContext.Provider>,
    )
    const [inPanel] = await screen.findAllByRole('button', { name: 'Open PR' })
    fireEvent.click(inPanel!)
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Merge PR' })).toHaveLength(2))
  })

  test("a press done stays busy until the step after it is known: it never says its old words again meanwhile", async () => {
    let merged = false
    let answer: (offer: UiOffer) => void = () => {}
    const merge: MountedAction<'chat.handoff'> = {
      ...openPr,
      id: 'merge-pr',
      label: 'Merge PR',
      busyLabel: 'Merging…',
      // After the merge, the next answer is slow to come.
      offer: () => (merged ? new Promise<UiOffer>(resolve => (answer = resolve)) : {}),
      run: async () => ((merged = true), { ok: true }),
    }
    render(
      <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [merge] } })}>
        <HandoffOffers projectId="p1" agentId="r-settle" />
      </ModulesContext.Provider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Merge PR' }))
    // Done, and the step after it not known yet: still busy.
    await waitFor(() => expect(merged).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.queryByRole('button', { name: 'Merge PR' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Merging…' })).toBeTruthy()
    // Known: what it offers now.
    answer({ noteOnly: true, note: 'Merged.' })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Merging…' })).toBeNull())
    expect(screen.queryByRole('button', { name: 'Merge PR' })).toBeNull()
  })
})
