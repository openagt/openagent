import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ModulesContext, mountedOf, type MountedAction, type MountedView } from '@openagt/ui/module/testing'
import { HandoffOffers, WorkRow, type UiChatPartProps, type UiPrChecksProps } from '@openagt/sessions/parts'

const { useNextStep } = await import('./NextStep.js')

// A session's next step at its message box: its label under the box, its card on it.

const work: UiChatPartProps = { projectId: 'p1', sessionId: 'r1', working: false, ended: true, saving: false }
type Prs = NonNullable<UiChatPartProps['earlierPrs']>

/** The three places a session's page gives the step: above the box, on it, and at the right of the row under it. */
function Step(props: UiChatPartProps) {
  const step = useNextStep(props)
  return (
    <>
      <div data-testid="above">{step.refused}</div>
      <div data-testid="box">{step.card}</div>
      <div data-testid="row">{step.label}</div>
    </>
  )
}

/** The repos' rows as the modules draw them: each with its next step's press, or with none. */
let steps: Record<string, string | undefined> = {}
/** The repos whose work the person discarded: their steps are still offered. */
let aside = new Set<string>()
/** The rows' pull requests, by the repo. */
let rowPrs: Record<string, { number: number; url: string; state?: string; checks?: { name: string; state: 'failed' }[] }> = {}
const Rows = () => (
  <>
    {Object.entries(steps).map(([name, step]) => (
      <WorkRow key={name} name={name} branch="b" pr={rowPrs[name]} actions={step ? <button type="button" data-next-step>{step}</button> : undefined} setAside={aside.has(name)} />
    ))}
  </>
)
const rows: MountedView<'chat.part'> = { place: 'chat.part', at: 'work', id: 'rows', View: Rows, package: '@openagt/git-branches', projects: ['p1'] }
/** What the git host's module does while the page shows (`chat.part` at `labels`): it reads the session's requests. */
const Reads = () => <span>reading the requests</span>
const reads: MountedView<'chat.part'> = { place: 'chat.part', at: 'labels', id: 'prs', View: Reads, package: '@openagt/github', projects: ['p1'] }
/** Each request's checks as the git host's module marks them, after its number: a link of their own. */
const Checks = ({ sessionId, pr }: UiPrChecksProps) => (pr.checks?.length ? <a href={`${pr.url}/checks`} data-checks-mark="">{`checks of ${sessionId}'s #${pr.number}`}</a> : null)
const checksMarks: MountedView<'pr.checks'> = { place: 'pr.checks', id: 'checks', View: Checks, package: '@openagt/github', projects: ['p1'] }
const draw = (props: UiChatPartProps = work, prs: Prs = []) => (
  <ModulesContext.Provider value={mountedOf({ views: { 'chat.part': [rows, reads], 'pr.checks': [checksMarks] } })}>
    {/* Copies' requests: their rows are the modules', where the page draws the earlier ones' itself. */}
    <Step {...props} copyPrs={prs.map(pr => ({ ...pr, repo: 'copy' }))} />
  </ModulesContext.Provider>
)

/** A pull request's label under the box, by its number. */
const prLabel = (name: string) => screen.getByRole('link', { name: new RegExp(`^PR ${name}\\b`) })
const card = () => screen.getByRole('group', { name: 'Next step', hidden: true })
const shown = () => card().hasAttribute('data-shown')
const label = () => screen.getByTestId('row').firstElementChild as HTMLElement
const shownRows = () => [...card().querySelectorAll<HTMLElement>('[data-work-row]')].filter(row => !row.hidden).map(row => row.getAttribute('aria-label'))
/** Long enough for a card left by the pointer to have closed. */
const leftAWhile = () => act(() => vi.advanceTimersByTime(1000))

beforeEach(() => {
  aside = new Set()
  rowPrs = {}
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

describe("the next step's label, under the message box", () => {
  test('with no pull request it says the step that waits, by its press\'s words; with nothing waiting there is none', () => {
    steps = { 'test-project': undefined, 'oa-newuser': 'Commit', 'recipe-box': 'Open PR' }
    render(draw())
    expect(screen.getByRole('button', { name: 'Next step: Commit' }).textContent).toBe('Commit')
    cleanup()
    steps = { 'test-project': undefined }
    render(draw())
    expect(label().childElementCount).toBe(0)
  })

  test("while the session works with no pull request yet, the git host's labels are drawn all the same, to read its requests and find one it opens", () => {
    steps = { 'oa-newuser': 'Commit' }
    render(draw({ ...work, working: true, ended: false }))
    expect(screen.getByText('reading the requests')).toBeTruthy()
    cleanup()
    render(draw())
    expect(screen.queryByText('reading the requests')).toBeNull()
  })

  test("with pull requests it is their labels, as the git host's module draws them, and no step's words", () => {
    steps = { 'oa-newuser': 'Merge PR' }
    render(draw(work, [{ number: 7, url: 'https://github.com/o/r/pull/7', state: 'open' }]))
    expect(prLabel('#7')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Next step/ })).toBeNull()
  })

  test('with many pull requests and none open, none has a label: a step that still waits (files left uncommitted after the last merge) is the label, as with no request', () => {
    steps = { shop: 'Commit' }
    render(draw(work, [1, 2, 3, 4].map(number => ({ number, url: `https://github.com/o/r/pull/${number}`, state: 'merged' as const }))))
    expect(screen.getByRole('button', { name: 'Next step: Commit' }).textContent).toBe('Commit')
  })
})

describe("the next step's card, on the message box", () => {
  test('is closed until the pointer is on the label; it shows the first repo with a step waiting, and that step alone; "N more" says how many others wait', () => {
    steps = { 'test-project': undefined, 'oa-newuser': 'Commit', 'recipe-box': 'Open PR' }
    render(draw())
    expect(shown()).toBe(false)
    expect(card().className).toContain('invisible')
    fireEvent.pointerEnter(label())
    expect(shown()).toBe(true)
    expect(card().className).not.toContain('invisible')
    expect(shownRows()).toEqual(['oa-newuser: its work'])
    expect(screen.getByRole('button', { name: '1 more' })).toBeTruthy()
  })

  test('it lies on the box: at its right and bottom edges, over its border, as tall as a box of one line', () => {
    steps = { 'oa-newuser': 'Commit' }
    render(draw())
    expect(card().className.split(' ')).toEqual(expect.arrayContaining(['absolute', '-right-px', '-bottom-px', 'min-h-[min(calc(100%+2px),3rem)]', 'rounded-box']))
  })

  test('the pointer leaving the label closes it after a moment; crossing to the card keeps it, and leaving the card closes it', () => {
    vi.useFakeTimers()
    steps = { 'oa-newuser': 'Commit' }
    render(draw())
    fireEvent.pointerEnter(label())
    fireEvent.pointerLeave(label())
    expect(shown()).toBe(true)
    fireEvent.pointerEnter(card())
    leftAWhile()
    expect(shown()).toBe(true)
    fireEvent.pointerLeave(card())
    leftAWhile()
    expect(shown()).toBe(false)
  })

  test('it stays while a menu its press opened is open', () => {
    vi.useFakeTimers()
    steps = { 'oa-newuser': 'Commit' }
    render(draw())
    fireEvent.pointerEnter(label())
    const press = screen.getByRole('button', { name: 'Commit' })
    press.setAttribute('aria-expanded', 'true')
    fireEvent.pointerLeave(card())
    leftAWhile()
    expect(shown()).toBe(true)
    press.setAttribute('aria-expanded', 'false')
    leftAWhile()
    expect(shown()).toBe(false)
  })

  test('the keyboard on the label opens it, and Escape closes it', () => {
    steps = { 'oa-newuser': 'Commit' }
    render(draw())
    fireEvent.focus(screen.getByRole('button', { name: 'Next step: Commit' }))
    expect(shown()).toBe(true)
    fireEvent.keyDown(screen.getByRole('button', { name: 'Next step: Commit' }), { key: 'Escape' })
    expect(shown()).toBe(false)
  })

  test("on a touch screen a pull request's label opens the card at its first tap, and is its link at the next; a tap anywhere else closes the card", () => {
    steps = { 'oa-newuser': 'Merge PR' }
    rowPrs = { 'oa-newuser': { number: 7, url: 'https://github.com/o/r/pull/7', state: 'open' } }
    render(draw(work, [{ number: 7, url: 'https://github.com/o/r/pull/7', state: 'open' }]))
    const link = prLabel('#7')
    fireEvent.pointerDown(link, { pointerType: 'touch' })
    expect(fireEvent.click(link)).toBe(false)
    expect(shown()).toBe(true)
    fireEvent.pointerDown(link, { pointerType: 'touch' })
    expect(fireEvent.click(link)).toBe(true)
    fireEvent.pointerDown(document.body, { pointerType: 'touch' })
    expect(shown()).toBe(false)
  })

  test('with a pointer, a pull request\'s label is its link at the first press', () => {
    steps = { 'oa-newuser': 'Merge PR' }
    render(draw(work, [{ number: 7, url: 'https://github.com/o/r/pull/7', state: 'open' }]))
    const link = prLabel('#7')
    fireEvent.pointerEnter(label(), { pointerType: 'mouse' })
    fireEvent.pointerDown(link, { pointerType: 'mouse' })
    expect(fireEvent.click(link)).toBe(true)
  })

  test("each pull request's label opens its own request's row: an open one's with its press, a merged one's saying so, with none", () => {
    const merged = { number: 2623, url: 'https://github.com/o/r/pull/2623', state: 'merged' }
    const open = { number: 2633, url: 'https://github.com/o/r/pull/2633', state: 'open' }
    steps = { 'oa-newuser #2623': undefined, 'oa-newuser': 'Merge PR' }
    rowPrs = { 'oa-newuser #2623': merged, 'oa-newuser': open }
    render(draw(work, [merged, open] as Prs))
    fireEvent.pointerOver(prLabel('#2623'))
    fireEvent.pointerEnter(label())
    expect(shown()).toBe(true)
    expect(shownRows()).toEqual(['oa-newuser #2623 #2623: its work'])
    const row = () => card().querySelector<HTMLElement>('[data-work-row]:not([hidden])')!
    expect(row().textContent).toContain('Merged')
    expect(row().querySelector('button')).toBeNull()
    // The open one waits, and its own label leads to it: no "1 more".
    expect(screen.queryByRole('button', { name: '1 more' })).toBeNull()
    fireEvent.pointerOver(prLabel('#2633'))
    expect(shownRows()).toEqual(['oa-newuser #2633: its work'])
    expect(screen.getByRole('button', { name: 'Merge PR' })).toBeTruthy()
    // The keyboard on a label opens its own too.
    fireEvent.focus(prLabel('#2623'))
    expect(shownRows()).toEqual(['oa-newuser #2623 #2623: its work'])
  })

  test('with labels on several lines, the pointer crossing those above on its way up to the card keeps the card it opened; one it stays on takes it', () => {
    vi.useFakeTimers()
    const [above, below] = [2623, 2633].map(number => ({ number, url: `https://github.com/o/r/pull/${number}`, state: 'open' }))
    steps = { above: 'Merge PR', below: 'Merge PR' }
    rowPrs = { above: above!, below: below! }
    render(draw(work, [above, below] as Prs))
    const [first, second] = ['#2623', '#2633'].map(number => prLabel(number).closest('[data-pr-url]'))
    first!.getBoundingClientRect = () => new DOMRect(0, 0, 60, 24)
    second!.getBoundingClientRect = () => new DOMRect(0, 32, 60, 24)
    fireEvent.pointerOver(second!)
    expect(shownRows()).toEqual(['below #2633: its work'])
    fireEvent.pointerOver(first!)
    act(() => vi.advanceTimersByTime(60))
    fireEvent.pointerLeave(label())
    fireEvent.pointerEnter(card())
    leftAWhile()
    expect([shown(), shownRows()]).toEqual([true, ['below #2633: its work']])
    // Stayed on, it is the one asked for.
    fireEvent.pointerOver(second!)
    fireEvent.pointerOver(first!)
    leftAWhile()
    expect(shownRows()).toEqual(['above #2623: its work'])
    // Down to a line below, no card is on the way: it takes the card at once.
    fireEvent.pointerOver(second!)
    expect(shownRows()).toEqual(['below #2633: its work'])
  })

  test("a request's row draws its checks after its number, as the session's; the pointer on a label's checks opens their own card, not this one", () => {
    vi.useFakeTimers()
    const open = { number: 2633, url: 'https://github.com/o/r/pull/2633', state: 'open', checks: [{ name: 'test', state: 'failed' as const }] }
    steps = { 'oa-newuser': 'Merge PR' }
    rowPrs = { 'oa-newuser': open }
    render(draw(work, [open] as Prs))
    // The row's mark, after its number, the session's.
    const mark = card().querySelector('[data-work-row] [data-checks-mark]')
    expect(mark?.textContent).toBe("checks of r1's #2633")
    // First of its checks and its count, right after the request's link: on the card the count stays beside the number.
    expect(mark?.parentElement?.firstElementChild).toBe(mark)
    expect(mark?.parentElement?.previousElementSibling?.textContent).toContain('#2633')
    // The label's own: the pointer on it leaves this card shut.
    const labelMark = document.createElement('a')
    labelMark.setAttribute('data-checks-mark', '')
    label().appendChild(labelMark)
    fireEvent.pointerEnter(labelMark, { pointerType: 'mouse' })
    fireEvent.pointerOver(labelMark, { pointerType: 'mouse' })
    leftAWhile()
    expect(shown()).toBe(false)
    fireEvent.pointerOver(prLabel('#2633'), { pointerType: 'mouse' })
    expect(shown()).toBe(true)
    fireEvent.pointerOver(labelMark, { pointerType: 'mouse' })
    leftAWhile()
    expect(shown()).toBe(false)
  })

  test("with no row of its own a pull request's label opens nothing", () => {
    steps = { 'oa-newuser': 'Commit' }
    render(draw(work, [{ number: 7, url: 'https://github.com/o/r/pull/7', state: 'merged' }]))
    fireEvent.pointerOver(prLabel('#7'))
    fireEvent.pointerEnter(label())
    expect(shown()).toBe(false)
  })

  test("the label of a pull request the session opened before its last opens that request's row, which the page draws itself", () => {
    steps = {}
    render(
      <ModulesContext.Provider value={mountedOf({ views: { 'chat.part': [rows, reads] } })}>
        <Step {...work} projectName="shop" earlierPrs={[{ number: 1, url: 'u1', state: 'merged' }, { number: 2, url: 'u2', state: 'closed' }]} />
      </ModulesContext.Provider>,
    )
    fireEvent.pointerOver(prLabel('#2'))
    expect(shownRows()).toEqual(['shop #2: its work'])
  })

  test("on a touch screen, with the card of one label open, another's first tap opens its own", () => {
    const one = { number: 1, url: 'u1', state: 'merged' }
    const two = { number: 2, url: 'u2', state: 'open' }
    steps = { a: undefined, b: 'Merge PR' }
    rowPrs = { a: one, b: two }
    render(draw(work, [one, two] as Prs))
    const first = prLabel('#1')
    const second = prLabel('#2')
    fireEvent.pointerDown(first, { pointerType: 'touch' })
    expect(fireEvent.click(first)).toBe(false)
    expect(shownRows()).toEqual(['a #1: its work'])
    fireEvent.pointerDown(second, { pointerType: 'touch' })
    expect(fireEvent.click(second)).toBe(false)
    expect(shownRows()).toEqual(['b #2: its work'])
    fireEvent.pointerDown(second, { pointerType: 'touch' })
    expect(fireEvent.click(second)).toBe(true)
  })

  test('a step that goes is read and drawn in one go: no moment between, where a press would land on a card standing empty', async () => {
    steps = { 'oa-newuser': 'Commit' }
    render(draw())
    fireEvent.pointerEnter(label())
    expect(shown()).toBe(true)
    // The step taken away as a module's row takes it, outside React's own turn; then the observer's turn, and no other.
    screen.getByRole('button', { name: 'Commit' }).removeAttribute('data-next-step')
    await Promise.resolve()
    expect(shown()).toBe(false)
    expect(label().childElementCount).toBe(0)
  })

  test('work the person discarded waits on nobody: the card leaves its repo out, though its steps are still offered, and takes it back once it waits again', async () => {
    steps = { 'oa-newuser': 'Open PR', 'recipe-box': 'Open PR' }
    aside = new Set(['oa-newuser'])
    const { rerender } = render(draw())
    expect(shownRows()).toEqual(['recipe-box: its work'])
    expect(screen.queryByRole('button', { name: '1 more' })).toBeNull()
    // Discarded: with nothing else waiting the label goes.
    steps = { 'oa-newuser': 'Open PR' }
    aside = new Set()
    await act(async () => rerender(draw({ ...work, saving: true })))
    expect(screen.getByRole('button', { name: 'Next step: Open PR' })).toBeTruthy()
    aside = new Set(['oa-newuser'])
    await act(async () => rerender(draw()))
    expect(screen.queryByRole('button', { name: /^Next step/ })).toBeNull()
    // New work on it: it waits again.
    aside = new Set()
    await act(async () => rerender(draw({ ...work, saving: true })))
    expect(screen.getByRole('button', { name: 'Next step: Open PR' })).toBeTruthy()
  })

  test('a step that comes after the page was drawn is read as it comes', async () => {
    steps = { 'oa-newuser': undefined }
    const { rerender } = render(draw())
    expect(screen.queryByRole('button', { name: /^Next step/ })).toBeNull()
    steps = { 'oa-newuser': 'Commit' }
    await act(async () => rerender(draw({ ...work, saving: true })))
    expect(screen.getByRole('button', { name: 'Next step: Commit' })).toBeTruthy()
  })
})

describe('the card after a press', () => {
  /** A session whose next step is one press, `pressed`, which says `said` and leaves nothing to press after it; and that press's run. */
  function pressing(pressed: string, said: string) {
    let merged = false
    const run = vi.fn(async () => {
      merged = true
      return { ok: true as const, said }
    })
    const merge: MountedAction<'chat.handoff'> = { place: 'chat.handoff', id: 'merge', label: pressed, run, offer: () => (merged ? undefined : {}), package: '@openagt/git-branches', module: 'git-branches', projects: ['p1'] }
    const Row = (props: UiChatPartProps) => <WorkRow name="ticket-platform" branch="agent-x" pr={props.pr} actions={<HandoffOffers projectId={props.projectId} sessionId={props.sessionId} again={props.pr?.state} />} />
    const row: MountedView<'chat.part'> = { place: 'chat.part', at: 'work', id: 'row', View: Row, package: '@openagt/git-branches', projects: ['p1'] }
    const modules = mountedOf({ views: { 'chat.part': [row, reads] }, actions: { 'chat.handoff': [merge] } })
    const page = (props: UiChatPartProps = work) => (
      <ModulesContext.Provider value={modules}>
        <Step {...props} />
      </ModulesContext.Provider>
    )
    return { page, run }
  }

  test('with one repo waiting, its words are its press: one click opens the pull request, with no card to press it on again', async () => {
    const { page, run } = pressing('Open PR', 'Opened PR #3.')
    render(page())
    fireEvent.click(await screen.findByRole('button', { name: 'Next step: Open PR' }))
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Open PR/ })).toBeNull())
  })

  test('with more repos waiting, the words open the card, whose rows say which repo each press is for', async () => {
    steps = { 'oa-newuser': 'Open PR', 'recipe-box': 'Open PR' }
    const pressed = vi.fn()
    const Rows = () => Object.entries(steps).map(([name, step]) => <WorkRow key={name} name={name} branch="b" actions={<button type="button" data-next-step onClick={pressed}>{step}</button>} />)
    render(
      <ModulesContext.Provider value={mountedOf({ views: { 'chat.part': [{ ...rows, View: Rows }] } })}>
        <Step {...work} />
      </ModulesContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Next step: Open PR' }))
    expect(pressed).not.toHaveBeenCalled()
    expect(shown()).toBe(true)
    expect(shownRows()).toEqual(['oa-newuser: its work'])
  })

  test('a press that leaves nothing to press says what it did where its row was, the card still open under the pointer', async () => {
    const { page } = pressing('Merge', 'Merged into main.')
    render(page())
    fireEvent.pointerEnter(await screen.findByRole('button', { name: 'Next step: Merge' }))
    fireEvent.pointerEnter(card())
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull())
    expect(shown()).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('Merged into main.')
  })

  test("what is now waiting is said on its request's row, until the request moves on: merged, the row says so", async () => {
    const { page } = pressing('Merge PR', 'PR #4 merges when its checks pass.')
    const open = { ...work, sessionId: 'r5', pr: { number: 4, url: 'u4', state: 'open' as const } }
    const { rerender } = render(page(open))
    fireEvent.pointerOver(prLabel('#4'))
    fireEvent.pointerEnter(label())
    await screen.findByRole('button', { name: 'Merge PR' })
    fireEvent.click(screen.getByRole('button', { name: 'Merge PR' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('PR #4 merges when its checks pass.'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Merge PR' })).toBeNull())
    expect(shown()).toBe(true)
    // Its checks passed and it merged: its row says so, and nothing else.
    rerender(page({ ...open, pr: { ...open.pr, state: 'merged' as const } }))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(shown()).toBe(true)
    expect(card().querySelector('[data-work-row]')!.textContent).toBe('ticket-platform#4Merged')
  })
})

describe('after a refused press', () => {
  test('why it was refused is said whole above the box, the card open or not, and stays as the step is read again, until it is dismissed or the press says otherwise', async () => {
    const reason = 'Could not push the branch: GitHub refused it: the branch changes the workflow file .github/workflows/ci.yml, and the GitHub login OpenAgent pushes with may not change workflows. Give that login the workflow permission (`gh auth refresh -s workflow` in a terminal) and press again, or take the change to .github/workflows/ci.yml out of the branch.'
    let answer: { ok: true } | { ok: false; error: string } = { ok: false, error: reason }
    const run = vi.fn(async () => answer)
    let reads = 0
    const open: MountedAction<'chat.handoff'> = { place: 'chat.handoff', id: 'open-pr', label: 'Open PR', run, offer: () => (reads++, {}), package: '@openagt/github', module: 'github', projects: ['p1'] }
    const Row = (props: UiChatPartProps) => <WorkRow name="ticket-platform" branch="agent-x" actions={<HandoffOffers projectId={props.projectId} sessionId={props.sessionId} again={props.saving} />} />
    const row: MountedView<'chat.part'> = { place: 'chat.part', at: 'work', id: 'row', View: Row, package: '@openagt/git-branches', projects: ['p1'] }
    const modules = mountedOf({ views: { 'chat.part': [row] }, actions: { 'chat.handoff': [open] } })
    const page = (props: UiChatPartProps) => (
      <ModulesContext.Provider value={modules}>
        <Step {...props} />
      </ModulesContext.Provider>
    )
    const session = { ...work, sessionId: 'r9' }
    const { rerender } = render(page(session))
    fireEvent.click(await screen.findByRole('button', { name: 'Open PR' }))
    const alert = await screen.findByRole('alert')
    expect(screen.getByTestId('above').contains(alert)).toBe(true)
    // What to type is drawn as code, without its backticks.
    const said = reason.replaceAll('`', '')
    expect(alert.textContent).toBe(said)
    expect(alert.querySelector('p')!.className).not.toContain('truncate')
    // The step is read again (the branch moved): the reason stays, said once, the press still on the card.
    const before = reads
    rerender(page({ ...session, saving: true }))
    await waitFor(() => expect(reads).toBeGreaterThan(before))
    expect(screen.getAllByRole('alert').map(each => each.textContent)).toEqual([said])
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
