import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import type { ActiveAgent } from '../../src/index.js'
import { hiddenAtRest } from '@openagt/util-ui-elements/testing'

// The Overview's own layout: its cards on a grid, ordered, sized and hidden by the person's layout
// for the page (#overview layouts). The cards are tested on their own; here they are stand-ins, the
// agents at work are handed in as the shell reads them, and the preferences are a plain object a write changes.
vi.mock('../rpc/agents.js', () => ({ onNamesRuns: async () => true, onCodingAgents: async () => [] }))
vi.mock('./OnboardingChecklist.js', () => ({ OnboardingChecklist: () => <div>onboarding</div> }))
const modules = vi.hoisted(() => ({ gone: false }))
vi.mock('./ModuleCards.js', async () => {
  const { Section } = await import('@openagt/util-ui-elements')
  const { PartDescription } = await import('./PartDescription.js')
  // A package's card as packages draw them: a part with a link to its page at its heading's right, and the sentence that says what it is.
  const node = (
    <Section title="Hot" action={<a href="/tickets">Every ticket of the project</a>}>
      <PartDescription>The tickets to do first</PartDescription>
      <div>a package's card</div>
    </Section>
  )
  // The card of what needs the person, a package's as ui-card-waiting's is.
  const queue = (
    <Section title="Waiting on human">
      <div>what waits on you</div>
    </Section>
  )
  const waiting = { id: 'waiting-on-human', label: 'Waiting on human', order: 5, width: '2/3', minWidth: '1/2', needsYou: true, node: queue }
  // The coding agents' package's usage card, a half wide, after the agents at work.
  const usage = { id: '@x/usage', label: 'Usage', order: 9, width: '1/2', minWidth: '1/3', node: <div>usage</div> }
  // A package's card a third wide, beside the Overview's own.
  const notes = { id: '@x/notes/recent', label: 'Notes', order: 41, width: '1/3', minWidth: '1/4', node: <div>notes</div> }
  return { OverviewNotices: () => null, useModuleCards: () => [waiting, usage, notes, ...(modules.gone ? [] : [{ id: '@x/tickets/hot', label: 'Hot tickets', order: 50, width: '1/2', minWidth: '1/3', node }])] }
})
// The screen's size, as the page reads it: a desktop's unless a test says a phone's.
const screenSize = vi.hoisted(() => ({ phone: false }))
vi.mock('@openagt/util-ui-elements', async original => ({ ...(await original<typeof import('@openagt/util-ui-elements')>()), useIsMobile: () => screenSize.phone }))
const prefs = vi.hoisted(() => ({ value: { onboardingDismissed: true } as Record<string, unknown>, loaded: true, updatePreferences: vi.fn() }))
vi.mock('../lib/preferences.js', () => ({ usePreferences: () => prefs.value, usePreferencesLoaded: () => prefs.loaded, updatePreferences: prefs.updatePreferences }))

const { DashboardPage } = await import('./DashboardPage.js')
const { PhoneBarActions } = await import('./PhoneBar.js')
const { FADE_AFTER_MS } = await import('./FadeWhileStale.js')

const active = (agentId: string, projectId = 'p1'): ActiveAgent => ({ projectId, projectName: projectId, agentId, status: 'running', startedAt: '2026-07-25T09:00:00.000Z', updatedAt: '2026-07-25T10:00:00.000Z', intent: `working on ${agentId}` })
const projects = [{ id: 'p1', name: 'alpha' }, { id: 'p2', name: 'beta' }] as never[]
/** The agents at work, as the shell read them. */
let working: ActiveAgent[] = []
/** The modules' pages as the sidebar lists them: none known until a test says. */
const overview = (scope: string | null = null, kept = { waiting: false, active: false }, read = true) => (
  <DashboardPage onSelectAgent={() => {}} waitingState={!read ? 'unknown' : kept.waiting ? 'kept' : 'fresh'} active={{ active: working, state: !read ? 'unknown' : kept.active ? 'kept' : 'fresh' }} projects={projects} scope={scope} start={<p>the box</p>} />
)
const show = (...args: Parameters<typeof overview>) => render(overview(...args))
/** The cards drawn, in order, each with its grid classes. */
const drawn = () => [...document.querySelectorAll<HTMLElement>('[data-card]')].map(el => ({ id: el.dataset['card'], spans: el.className }))

/** Every card's id, in the cards' own order. */
const ALL = ['start', 'waiting-on-human', 'working', '@x/usage', '@x/notes/recent', '@x/tickets/hot']

beforeEach(() => {
  working = []
  screenSize.phone = false
  prefs.value = { onboardingDismissed: true }
  prefs.loaded = true
  prefs.updatePreferences.mockReset()
  modules.gone = false
})
afterEach(cleanup)

describe('the Overview', () => {
  test('with no layout picked, the cards stand in their own order and widths; the agents at work show even while none works', async () => {
    working = []
    show()
    await screen.findByText('Waiting on human')
    expect(drawn().map(card => card.id)).toEqual(ALL)
    expect(screen.getByText('No agent is at work.')).toBeTruthy()
    // Two columns once the page has the room: what needs the person two thirds wide, what is at work
    // and the usage a half each, side by side; in a middling column each is a half, in a narrow one the
    // whole row; a half is a half from a middling column on; a row's cards fill it.
    expect(drawn()[1]!.spans).toContain('@max-2xl:basis-full')
    expect(drawn()[1]!.spans).toContain('@2xl:basis-[calc(50%_-_1rem)]')
    expect(drawn()[1]!.spans).toContain('@4xl:basis-[calc(66.667%_-_0.667rem)]')
    expect(drawn()[2]!.spans).toContain('@2xl:basis-[calc(50%_-_1rem)]')
    expect(drawn()[2]!.spans).not.toContain('@4xl:')
    expect(drawn()[3]!.spans).toContain('@2xl:basis-[calc(50%_-_1rem)]')
    expect(drawn()[3]!.spans).not.toContain('@4xl:')
    expect(drawn()[5]!.spans).toContain('@2xl:basis-[calc(50%_-_1rem)]')
    expect(drawn()[5]!.spans).not.toContain('@4xl:')
    expect(drawn()[5]!.spans).toContain('grow-[6]')
    cleanup()
    working = [active('r1', 'p1')]
    show()
    expect(await screen.findByText('working on r1')).toBeTruthy()
    expect(drawn().map(card => card.id)).toEqual(ALL)
    cleanup()
    // With a project picked, only that project's agents count.
    show('p2')
    await screen.findByText('Waiting on human')
    expect(screen.queryByText('working on r1')).toBeNull()
    cleanup()
    // A session with no project counts in each project it has a copy of.
    working = [{ ...active('s1', 'session'), under: [{ id: 'p2', name: 'beta' }] }]
    show('p2')
    expect(await screen.findByText('working on s1')).toBeTruthy()
    cleanup()
    show('p1')
    await screen.findByText('Waiting on human')
    expect(screen.queryByText('working on s1')).toBeNull()
  })

  test('"Set up OpenAgent" is the first part of the page, above the box that starts a session, whatever the layout; its ✕ takes it off', async () => {
    working = []
    prefs.value = {}
    show()
    const discover = await screen.findByText('onboarding')
    expect(discover.previousElementSibling).toBeNull()
    expect(discover.compareDocumentPosition(screen.getByText('the box')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    cleanup()
    prefs.value = { overviewLayouts: { '*': ALL.map(id => ({ id, hidden: true })) } }
    show()
    expect((await screen.findByText('onboarding')).previousElementSibling).toBeNull()
    expect(screen.getByText(/Every card is off the Overview/)).toBeTruthy()
    cleanup()
    prefs.value = { onboardingDismissed: true }
    show()
    await screen.findByText('the box')
    expect(screen.queryByText('onboarding')).toBeNull()
  })

  test('a layout orders, sizes and hides the cards; one it does not name comes after, at its own width; a width narrower than a card fits is not kept', async () => {
    working = []
    prefs.value = {
      onboardingDismissed: true,
      overviewLayouts: { '*': [{ id: '@x/tickets/hot', width: '1/3' }, { id: '@x/usage', hidden: true }, { id: 'waiting-on-human', width: '1/4' }, { id: 'gone' }, { id: '@x/notes/recent', width: '1/4' }] },
    }
    show()
    await screen.findByText('Waiting on human')
    expect(drawn().map(card => card.id)).toEqual(['@x/tickets/hot', 'waiting-on-human', '@x/notes/recent', 'start', 'working'])
    expect(screen.queryByText('usage')).toBeNull()
    expect(drawn()[0]!.spans).toContain('@4xl:basis-[calc(33.333%_-_1.333rem)]')
    // What needs the person fits half at the narrowest: a quarter is passed over for its own width, two thirds.
    expect(drawn()[1]!.spans).toContain('@4xl:basis-[calc(66.667%_-_0.667rem)]')
    expect(drawn()[2]!.spans).toContain('@4xl:basis-[calc(25%_-_1.5rem)]')
  })

  test("a project's layout is its own; a project never arranged is laid out as all projects are", async () => {
    working = []
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: 'waiting-on-human' }], p1: [{ id: '@x/tickets/hot' }] } }
    show('p1')
    await screen.findByText('Waiting on human')
    expect(drawn()[0]!.id).toBe('@x/tickets/hot')
    cleanup()
    show('p2')
    await screen.findByText('Waiting on human')
    expect(drawn()[0]!.id).toBe('waiting-on-human')
  })

  test('the page has no header: its name is said to a screen reader only, and Customize is a press named by its label', async () => {
    show()
    expect((await screen.findByRole('heading', { level: 1 })).className).toBe('sr-only')
    expect(screen.getByRole('button', { name: 'Customize' }).textContent).toBe('')
  })

  test('the box that starts a session is a card: first until the person moves it, taken off and put back where it stood, full width at any place', async () => {
    working = []
    show()
    await screen.findByText('the box')
    expect(drawn().map(card => card.id)).toEqual(ALL)
    // The same box throughout: what was typed in it stays, and it does not take the keyboard as if it were new.
    const box = screen.getByText('the box')
    fireEvent.click(screen.getByRole('button', { name: 'Customize' }))
    expect(screen.getByText('the box')).toBe(box)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByText('the box')).toBe(box)
    fireEvent.click(screen.getByRole('button', { name: 'Customize' }))
    // Asleep while it is arranged, with no width to pick.
    expect(screen.getByText('the box').closest('[inert]')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Width of Prompt box' })).toBeNull()
    const saved = () => (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string; hidden?: true }[]> }).overviewLayouts['*']!
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Prompt box: arrow keys' }), { key: 'ArrowDown' })
    expect(saved().map(place => place.id).slice(0, 2)).toEqual(['waiting-on-human', 'start'])
    fireEvent.click(screen.getByRole('button', { name: 'Take Prompt box off the page' }))
    expect(saved()[0]).toEqual({ id: 'start', hidden: true })
    cleanup()
    // Off the page it is not drawn; + puts it back first, where it stood.
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': saved() } }
    show()
    await screen.findByText('Waiting on human')
    expect(screen.queryByText('the box')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Customize' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add Prompt box' }))
    expect(saved().map(place => place.id)).toEqual(ALL)
    expect(saved()[0]).toEqual({ id: 'start' })
  })

  test('the notices stand under what needs the person, and with that card off the page under the box', async () => {
    const place = (): string[] => [...document.querySelector('[data-card]')!.parentElement!.children].map(el => (el.hasAttribute('data-card') ? el.getAttribute('data-card')! : 'notices')).slice(0, 3)
    show()
    await screen.findByText('Waiting on human')
    expect(place()).toEqual(['start', 'waiting-on-human', 'notices'])
    cleanup()
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': ALL.map(id => ({ id, ...(id === 'waiting-on-human' ? { hidden: true } : {}) })) } }
    show()
    await screen.findByText('the box')
    expect(place()).toEqual(['start', 'notices', 'working'])
  })

  test('Customize arranges the page on its cards: a width, ✕ to the tray, + back from it, the arrow keys to move; each change is this page\'s layout at once', async () => {
    working = []
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/usage' }], p1: [{ id: '@x/usage' }, { id: '@x/notes/recent', hidden: true }] } }
    show('p1')
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    expect(screen.getByRole('status').textContent).toMatch(/Arranging the layout for alpha/)
    // Every shown card has its bar; the agents at work, though none works, are there to be placed.
    expect(screen.getAllByRole('toolbar').map(bar => bar.getAttribute('aria-label'))).toEqual(['Usage', 'Prompt box', 'Waiting on human', 'At work', 'Hot tickets'])
    // The card hidden waits in the tray.
    const tray = within(screen.getByRole('region', { name: 'Cards not on the page' }))
    expect(tray.getAllByRole('listitem').map(item => item.getAttribute('aria-label'))).toEqual(['Notes'])
    const saved = () => (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string; hidden?: true; width?: string }[]> }).overviewLayouts
    // A width: only the ones it fits are offered, and they show without the pointer on the card (#2986).
    const widths = within(screen.getByRole('group', { name: 'Width of Hot tickets' }))
    expect(widths.getAllByRole('button').map(button => button.textContent)).toEqual(['⅓', '½', '⅔', '¾', 'Full'])
    expect(hiddenAtRest(screen.getByRole('toolbar', { name: 'Hot tickets' }))).not.toContain(screen.getByRole('group', { name: 'Width of Hot tickets' }))
    fireEvent.click(widths.getByRole('button', { name: 'Full' }))
    expect(saved()['p1']!.find(place => place.id === '@x/tickets/hot')).toEqual({ id: '@x/tickets/hot', width: '1' })
    // ✕ takes a card off the page.
    fireEvent.click(screen.getByRole('button', { name: 'Take Waiting on human off the page' }))
    expect(saved()['p1']!.find(place => place.id === 'waiting-on-human')).toEqual({ id: 'waiting-on-human', hidden: true })
    // + brings one back, where it stood.
    fireEvent.click(tray.getByRole('button', { name: 'Add Notes' }))
    expect(saved()['p1']![1]).toEqual({ id: '@x/notes/recent' })
    // The arrow keys on a card's handle move it among the cards on the page: Usage passes the box.
    // (Each press here is read against the layout the page started with: the stand-in preferences do not change.)
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Usage: arrow keys' }), { key: 'ArrowRight' })
    expect(saved()['p1']!.map(place => place.id)).toEqual(['@x/notes/recent', 'start', '@x/usage', 'waiting-on-human', 'working', '@x/tickets/hot'])
    // Back to the all-projects layout: the project's own is forgotten, and the other layouts stay.
    fireEvent.click(screen.getByRole('button', { name: 'Use the all-projects layout' }))
    expect(saved()).toEqual({ '*': [{ id: '@x/usage' }] })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  test("while the page is arranged, a card's own buttons are asleep: no focus, no press", async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    // The press that took Customize away hands the keyboard to Done, not to the page.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' }))
    const asleep = screen.getByText("a package's card").closest<HTMLElement>('[inert]')!
    // Its heading's link is not drawn, however long its words.
    const link = screen.getByRole('link', { name: 'Every ticket of the project' }).parentElement!
    expect([...asleep.querySelectorAll('section>div:first-child>h2~*')]).toEqual([link])
    expect(asleep.className.split(' ')).toContain('[&_section>div:first-child>h2~*]:invisible')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByText("a package's card").closest('[inert]')).toBeNull()
  })

  test("while the page is arranged, a card's bar stands above the card, on its frame: it covers none of the card, however narrow, and moves none of it", async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    const bar = screen.getByRole('toolbar', { name: 'Hot tickets' })
    const card = screen.getByText("a package's card").closest<HTMLElement>('[inert]')!
    // Beside the card, not in it, and laid out of the flow: the card's heading and rows stand where they stood.
    expect(bar.parentElement).toBe(card.parentElement)
    expect(card.contains(bar)).toBe(false)
    expect(bar.className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'bottom-full', 'right-0']))
  })

  test("while the page is arranged, a part's sentence is still for a screen reader alone, so arranging moves nothing", async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    const sentence = screen.getByText('The tickets to do first')
    expect(sentence.className).toBe('sr-only')
    expect(sentence.closest('[inert]')!.className).not.toMatch(/sr-only/)
  })

  test("the press that gives up the page's own layout stands in the tray at the page's foot, under its words; on a phone Done stands alone in the phone's bar", async () => {
    screenSize.phone = true
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/notes/recent', hidden: true }] } }
    const bar = document.body.appendChild(document.createElement('span'))
    render(<PhoneBarActions.Provider value={bar}>{overview()}</PhoneBarActions.Provider>)
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    const tray = screen.getByRole('region', { name: 'Cards not on the page' })
    const reset = within(tray).getByRole('button', { name: 'Reset to the default layout' })
    // Under the tray's two sentences, in its full words.
    const [, words] = tray.querySelectorAll('p')
    expect(words!.compareDocumentPosition(reset) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(bar.textContent).toBe('Done')
    expect(screen.getAllByRole('button', { name: 'Reset to the default layout' })).toEqual([reset])
    fireEvent.click(reset)
    expect(prefs.updatePreferences).toHaveBeenCalledWith({ overviewLayouts: {} })
    bar.remove()
  })

  test('Esc leaves Customize as Done does, and the keyboard is back on Customize', async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/usage' }] } }
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    expect(screen.getAllByRole('toolbar').length).toBeGreaterThan(0)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Customize' }))
  })

  test('a card dragged from the tray shows where it lands, a bar beside the card under the pointer or at the end, and lands there', async () => {
    working = []
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/notes/recent', hidden: true }] } }
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    const chip = within(screen.getByRole('region', { name: 'Cards not on the page' })).getByRole('listitem', { name: 'Notes' })
    const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
    fireEvent.dragStart(chip, transfer)
    expect(document.querySelector('[data-drop]')).toBeNull()
    // Over a card's first half: the bar stands at its start, and nothing on the page moves.
    const ids = drawn().map(card => card.id)
    const usage = document.querySelector('[data-card="@x/usage"]')!
    fireEvent.dragOver(usage, { ...transfer, clientX: 0 })
    expect(usage.querySelector('[data-drop="before"]')).toBeTruthy()
    expect(document.querySelectorAll('[data-drop]')).toHaveLength(1)
    expect(drawn().map(card => card.id)).toEqual(ids)
    fireEvent.drop(usage, transfer)
    const saved = (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string }[]> }).overviewLayouts
    const order = saved['*']!.map(place => place.id)
    expect(order.indexOf('@x/notes/recent')).toBe(order.indexOf('@x/usage') - 1)
    expect(saved['*']!.find(place => place.id === '@x/notes/recent')).toEqual({ id: '@x/notes/recent' })
    expect(document.querySelector('[data-drop]')).toBeNull()
    // Over the page's empty room: at the end, the bar after the last card.
    fireEvent.dragStart(chip, transfer)
    fireEvent.dragOver(usage.parentElement!, transfer)
    expect(document.querySelector('[data-card]:last-child [data-drop="after"]')).toBeTruthy()
  })

  test('a card that leaves the page while it is dragged (its package removed) is dropped on nothing: no layout is written', async () => {
    working = []
    const { rerender } = show()
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
    fireEvent.dragStart(document.querySelector('[data-card="@x/tickets/hot"]')!, transfer)
    modules.gone = true
    rerender(overview())
    const usage = document.querySelector('[data-card="@x/usage"]')!
    // What a press's handler throws reaches the window, not the test.
    const thrown: unknown[] = []
    const caught = (event: ErrorEvent): void => {
      thrown.push(event.error)
      event.preventDefault()
    }
    window.addEventListener('error', caught)
    fireEvent.dragOver(usage, { ...transfer, clientX: 0 })
    fireEvent.drop(usage, transfer)
    window.removeEventListener('error', caught)
    expect(thrown).toEqual([])
    expect(prefs.updatePreferences).not.toHaveBeenCalled()
    expect(drawn().map(card => card.id)).toEqual(['start', 'waiting-on-human', 'working', '@x/usage', '@x/notes/recent'])
  })

  test('a card dragged on the page leaves the page still, shows where it lands, and moves only when dropped', async () => {
    working = []
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
    const before = drawn().map(card => card.id)
    fireEvent.dragStart(document.querySelector('[data-card="@x/notes/recent"]')!, transfer)
    fireEvent.dragOver(document.querySelector('[data-card="waiting-on-human"]')!, { ...transfer, clientX: 0 })
    // Nothing has moved; the bar says where it goes.
    expect(drawn().map(card => card.id)).toEqual(before)
    expect(document.querySelector('[data-card="waiting-on-human"] [data-drop="before"]')).toBeTruthy()
    expect(prefs.updatePreferences).not.toHaveBeenCalled()
    fireEvent.drop(document.querySelector('[data-card="waiting-on-human"]')!, transfer)
    const order = (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string }[]> }).overviewLayouts['*']!.map(place => place.id)
    expect(order).toEqual(['start', '@x/notes/recent', 'waiting-on-human', 'working', '@x/usage', '@x/tickets/hot'])
  })

  test('the cards slide to their places after a drag, never after a key or a press, nor under reduced motion', async () => {
    working = []
    const slide = vi.fn((update: () => void) => update())
    document.startViewTransition = slide as never
    const reduced = window.matchMedia
    try {
      window.matchMedia = ((query: string) => ({ ...reduced(query), matches: false })) as typeof window.matchMedia
      show()
      fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
      fireEvent.keyDown(screen.getByRole('button', { name: 'Move Usage: arrow keys' }), { key: 'ArrowRight' })
      fireEvent.click(screen.getByRole('button', { name: 'Take Notes off the page' }))
      expect(slide).not.toHaveBeenCalled()
      const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
      fireEvent.dragStart(document.querySelector('[data-card="@x/notes/recent"]')!, transfer)
      fireEvent.dragOver(document.querySelector('[data-card="waiting-on-human"]')!, { ...transfer, clientX: 0 })
      fireEvent.drop(document.querySelector('[data-card="waiting-on-human"]')!, transfer)
      expect(slide).toHaveBeenCalledTimes(1)
      // Under reduced motion a drag moves the cards with no slide.
      window.matchMedia = reduced
      fireEvent.dragStart(document.querySelector('[data-card="@x/notes/recent"]')!, transfer)
      fireEvent.dragOver(document.querySelector('[data-card="waiting-on-human"]')!, { ...transfer, clientX: 0 })
      fireEvent.drop(document.querySelector('[data-card="waiting-on-human"]')!, transfer)
      expect(slide).toHaveBeenCalledTimes(1)
      expect(prefs.updatePreferences).toHaveBeenCalledTimes(4)
    } finally {
      window.matchMedia = reduced
      delete (document as { startViewTransition?: unknown }).startViewTransition
    }
  })

  test('with every card off the page, the page says so beside the press that brings them back, which gives a room to drop the first one into', async () => {
    working = []
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': ALL.map(id => ({ id, hidden: true })) } }
    show()
    const said = await screen.findByText(/Every card is off the Overview/)
    fireEvent.click(within(said.parentElement!).getByRole('button', { name: 'Customize' }))
    const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
    fireEvent.dragStart(within(screen.getByRole('region', { name: 'Cards not on the page' })).getByRole('listitem', { name: 'Usage' }), transfer)
    const room = document.querySelector('[data-empty]')!
    fireEvent.dragOver(room, transfer)
    fireEvent.drop(room, transfer)
    const saved = (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string; hidden?: true }[]> }).overviewLayouts['*']!
    expect(saved.find(place => place.id === '@x/usage')).toEqual({ id: '@x/usage' })
  })

  test('a card showing only what an earlier visit read is faded once its fresh read has been out for a second, until it is read again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      working = [active('r1', 'p1')]
      show(null, { waiting: false, active: true })
      await screen.findByText('working on r1')
      const faded = () => [...document.querySelectorAll<HTMLElement>('[data-stale]')].map(el => el.dataset['card'])
      // A read that answers within the second never fades its card: no flicker on every load.
      expect(faded()).toEqual([])
      act(() => vi.advanceTimersByTime(FADE_AFTER_MS))
      expect(faded()).toEqual(['working'])
      expect(document.querySelector('[data-card="working"]')!.className).toContain('opacity-60')
      cleanup()
      // What waits on the person only an earlier visit read: its card, a package's, fades itself.
      show(null, { waiting: true, active: false })
      await screen.findByText('working on r1')
      act(() => vi.advanceTimersByTime(FADE_AFTER_MS))
      expect(faded()).toEqual([])
      cleanup()
      show()
      await screen.findByText('working on r1')
      act(() => vi.advanceTimersByTime(FADE_AFTER_MS))
      expect(faded()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  test('on a first visit nothing is drawn under Waiting on human until it has answered, so nothing is pushed when it does', async () => {
    const { rerender } = show(null, { waiting: false, active: false }, false)
    await screen.findByText('Waiting on human')
    expect(drawn().map(card => card.id)).toEqual(['start', 'waiting-on-human'])
    rerender(overview())
    await waitFor(() => expect(drawn().map(card => card.id)).toEqual(ALL))
  })

  test('no card is drawn before the layout is read: a card taken off never reads anything', async () => {
    prefs.loaded = false
    show()
    await screen.findByText('Overview')
    expect(drawn()).toEqual([])
  })
})
