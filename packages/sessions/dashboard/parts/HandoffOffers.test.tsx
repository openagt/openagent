import { afterEach, describe, expect, test } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { UiOffer } from '@openagt/ui/module'
import { ModulesContext, mountedOf, type MountedAction } from '@openagt/ui/module/testing'

const { HandoffOffers } = await import('./HandoffOffers.js')
const { StepsInMenu, WorkRowPlace } = await import('./WorkRow.js')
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
const draw = (sessionId: string) =>
  render(
    <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [openPr] } })}>
      <HandoffOffers projectId="p1" sessionId={sessionId} repo="oa-newuser" />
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
        <HandoffOffers projectId="p1" sessionId="r3" />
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
        <HandoffOffers projectId="p1" sessionId="r-conflict" />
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
            <HandoffOffers projectId="p1" sessionId={`r-${place}`} />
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

  test("on a row whose steps are its menu (a pull request's, in the panel): no press, its chevron alone, whose menu lists the next step first, what is said with no press at its top; on the line above the box, the press", async () => {
    let ran = ''
    const action = (id: string, label: string, offer: UiOffer): MountedAction<'chat.handoff'> => ({ place: 'chat.handoff', id, label, icon: GitMerge, offer: () => offer, run: async () => ((ran = id), { ok: true }), package: '@openagt/github', module: 'github', projects: ['p1'] })
    const steps = [
      action('close-pr', 'Close PR', { danger: true, rank: 70 }),
      action('merge-pr', 'Merge PR', { disabled: true, title: "Can't merge: conflicts with main", note: 'merges as @octo', rank: 20 }),
      action('fix-pr', 'Fix conflict', { rank: 10 }),
      action('armed', 'Armed', { noteOnly: true, note: 'PR #7 merges when its checks pass.' }),
    ]
    const draw = (place: 'line' | 'activity') =>
      render(
        <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': steps } })}>
          <WorkRowPlace.Provider value={place}>
            <StepsInMenu.Provider value>
              <HandoffOffers projectId="p1" sessionId={`r-menu-${place}`} />
            </StepsInMenu.Provider>
          </WorkRowPlace.Provider>
        </ModulesContext.Provider>,
      )
    draw('activity')
    const chevron = await screen.findByRole('button', { name: 'Next steps: Fix conflict' })
    expect(chevron.getAttribute('title')).toBe('Fix conflict, and more')
    expect(screen.queryByRole('button', { name: 'Fix conflict' })).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(chevron)
    const menu = await screen.findByRole('menu')
    expect(menu.querySelector('p')?.textContent).toBe('PR #7 merges when its checks pass.')
    expect([...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map(one => (one.getAttribute('role') === 'separator' ? '—' : one.textContent))).toEqual(['Fix conflict', 'Merge PRmerges as @octo', '—', 'Close PR'])
    expect(screen.getByRole('menuitem', { name: /Merge PR/ }).hasAttribute('data-disabled')).toBe(true)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fix conflict' }))
    await waitFor(() => expect(ran).toBe('fix-pr'))
    cleanup()
    draw('line')
    expect((await screen.findByRole('button', { name: 'Fix conflict' })).textContent).toBe('Fix conflict')
    expect(screen.getByText('PR #7 merges when its checks pass.')).toBeTruthy()
  })

  test('a press in one place asks again every place showing the same step: the line above the box after the panel row', async () => {
    let opened = false
    const open: MountedAction<'chat.handoff'> = { ...openPr, id: 'open-pr', offer: () => (opened ? { label: 'Merge PR' } : {}), run: async () => ((opened = true), { ok: true }) }
    render(
      <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [open] } })}>
        <div data-testid="panel"><HandoffOffers projectId="p1" sessionId="r-both" repo="oa-newuser" /></div>
        <div data-testid="line"><HandoffOffers projectId="p1" sessionId="r-both" repo="oa-newuser" /></div>
      </ModulesContext.Provider>,
    )
    const [inPanel] = await screen.findAllByRole('button', { name: 'Open PR' })
    fireEvent.click(inPanel!)
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Merge PR' })).toHaveLength(2))
  })

  test("a question, a step going on and what it said are the session's they were pressed in: another session shown has none of them, and a yes there runs nothing", async () => {
    const ran: string[] = []
    let done = () => {}
    const discard: MountedAction<'chat.handoff'> = { ...openPr, id: 'discard', label: 'Discard changes', offer: () => ({ rank: 1, confirm: { title: 'Discard?', confirmLabel: 'Discard' } }), run: async (_host, on) => (ran.push(`discard ${on.sessionId}`), { ok: true }) }
    const publish: MountedAction<'chat.handoff'> = { ...openPr, id: 'publish', label: 'Publish', busyLabel: 'Publishing…', offer: () => ({ rank: 0 }), run: (_host, on) => new Promise(resolve => (done = () => resolve({ ok: true, said: `Published ${on.sessionId}.` }))) }
    const page = (sessionId: string, action: MountedAction<'chat.handoff'>) => (
      <ModulesContext.Provider value={mountedOf({ actions: { 'chat.handoff': [action] } })}>
        <HandoffOffers projectId="p1" sessionId={sessionId} />
      </ModulesContext.Provider>
    )
    const asked = render(page('r-a', discard))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await screen.findByText('Discard?')
    asked.rerender(page('r-b', discard))
    await waitFor(() => expect(screen.queryByText('Discard?')).toBeNull())
    expect(ran).toEqual([])
    cleanup()

    const pressed = render(page('r-c', publish))
    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }))
    await screen.findByRole('button', { name: 'Publishing…' })
    pressed.rerender(page('r-d', publish))
    expect((await screen.findByRole('button', { name: 'Publish' })).getAttribute('aria-disabled')).toBeNull()
    await act(async () => done())
    expect(screen.queryByText('Published r-c.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Publish' }).getAttribute('aria-disabled')).toBeNull()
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
        <HandoffOffers projectId="p1" sessionId="r-settle" />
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
