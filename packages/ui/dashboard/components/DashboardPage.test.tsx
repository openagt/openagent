import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { useContext, useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { hiddenAtRest } from '../test-controls.js'

// The Overview's own layout: its cards on a grid, ordered, sized and hidden by the person's layout
// for the page (#overview layouts). The cards are tested on their own; here they are stand-ins, and the
// preferences are a plain object a write changes.
vi.mock('./OnboardingChecklist.js', () => ({ OnboardingChecklist: () => <div>onboarding</div> }))
const modules = vi.hoisted(() => ({ gone: false, stale: false }))
vi.mock('./ModuleCards.js', async () => {
  const { Section } = await import('./ui/section.js')
  const { PartDescription } = await import('./PartDescription.js')
  const { StaleReads } = await import('../lib/use-async.js')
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
  // The sessions' package's card of the agents at work, a half wide, whose read may have only an earlier visit's answer.
  function AtWork() {
    const tell = useContext(StaleReads)
    useEffect(() => {
      const reader = {}
      tell?.(reader, modules.stale)
      return () => tell?.(reader, false)
    }, [tell])
    return <div>what is at work</div>
  }
  const working = { id: '@x/working', label: 'At work', order: 6, width: '1/2', minWidth: '1/2', node: <AtWork /> }
  // The same package's usage card, a half wide, after it.
  const usage = { id: '@x/usage', label: 'Usage', order: 9, width: '1/2', minWidth: '1/3', node: <div>usage</div> }
  // A package's card a third wide, beside the Overview's own.
  const notes = { id: '@x/notes/recent', label: 'Notes', order: 41, width: '1/3', minWidth: '1/4', node: <div>notes</div> }
  return { OverviewNotices: () => null, useModuleCards: () => [waiting, working, usage, notes, ...(modules.gone ? [] : [{ id: '@x/tickets/hot', label: 'Hot tickets', order: 50, width: '1/2', minWidth: '1/3', node }])] }
})
// The screen, as the page reads it: a desktop's with a mouse, unless a test says a phone's, or a touch tablet's.
const screenSize = vi.hoisted(() => ({ phone: false, touch: false }))
vi.mock('../lib/use-mobile.js', async original => ({ ...(await original<typeof import('../lib/use-mobile.js')>()), useIsMobile: () => screenSize.phone, useHovers: () => !screenSize.phone && !screenSize.touch }))
const prefs = vi.hoisted(() => ({ value: { onboardingDismissed: true } as Record<string, unknown>, loaded: true, updatePreferences: vi.fn() }))
vi.mock('../lib/preferences.js', () => ({ usePreferences: () => prefs.value, usePreferencesLoaded: () => prefs.loaded, updatePreferences: prefs.updatePreferences }))

const { DashboardPage } = await import('./DashboardPage.js')
const { PhoneBarActions } = await import('./PhoneBar.js')
const { FADE_AFTER_MS } = await import('./FadeWhileStale.js')

const projects = [{ id: 'p1', name: 'alpha' }, { id: 'p2', name: 'beta' }] as never[]
/** The modules' pages as the sidebar lists them: none known until a test says. */
const overview = (scope: string | null = null, waitingState: 'unknown' | 'kept' | 'fresh' = 'fresh', cardsRead = true) => (
  <DashboardPage waitingState={waitingState} cardsRead={cardsRead} projects={projects} scope={scope} start={<p>the box</p>} />
)
const show = (...args: Parameters<typeof overview>) => render(overview(...args))
/** The cards drawn, in order, each with its grid classes. */
const drawn = () => [...document.querySelectorAll<HTMLElement>('[data-card]')].map(el => ({ id: el.dataset['card'], spans: el.className }))

/** The first card's press of this name: Customize, or Done while the page is arranged. Each card has one. */
const press = (name: 'Customize' | 'Done') => screen.getAllByRole('button', { name })[0]!
/** The press of the card `id`. */
const pressOf = (id: string, name: 'Customize' | 'Done') => within(document.querySelector<HTMLElement>(`[data-card="${id}"]`)!).getByRole('button', { name })

/** The two presses under the cards. */
const addCards = () => screen.getByRole('button', { name: 'Add cards' })
const reset = () => screen.getByRole('button', { name: 'Reset to default' })
/** The presses of the cards previewed in the dialog of Add cards. */
const previewed = () => within(screen.getByRole('dialog', { name: 'Add cards' })).getAllByRole('button', { name: /^Add / })
const names = (presses: HTMLElement[]) => presses.map(one => one.getAttribute('aria-label'))
/** Open Add cards, and give its presses. */
const offered = async () => {
  fireEvent.click(addCards())
  await screen.findByRole('dialog')
  return previewed()
}
/** The layouts last written. */
const written = () => (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string; hidden?: true; width?: string }[]> }).overviewLayouts

/** Every card's id, in the cards' own order. */
const ALL = ['start', 'waiting-on-human', '@x/working', '@x/usage', '@x/notes/recent', '@x/tickets/hot']

beforeEach(() => {
  screenSize.phone = false
  screenSize.touch = false
  prefs.value = { onboardingDismissed: true }
  prefs.loaded = true
  prefs.updatePreferences.mockReset().mockResolvedValue({ ok: true })
  modules.gone = false
  modules.stale = false
})
afterEach(cleanup)

describe('the Overview', () => {
  test('with no layout picked, the cards stand in their own order and widths', async () => {
    show()
    await screen.findByText('Waiting on human')
    expect(drawn().map(card => card.id)).toEqual(ALL)
    // Each responsive, its row's cards filling it. Two columns once the page has the room: what needs the person two thirds wide, what is at work
    // and the usage a half each, side by side; in a middling column each is a half, in a narrow one the
    // whole row; a half is a half from a middling column on.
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
  })

  test('"Set up OpenAgent" is the first part of the page, above the box that starts a session, whatever the layout; its ✕ takes it off', async () => {
    prefs.value = {}
    show()
    const discover = await screen.findByText('onboarding')
    expect(discover.previousElementSibling).toBeNull()
    expect(discover.compareDocumentPosition(screen.getByText('the box')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    cleanup()
    prefs.value = { overviewLayouts: { '*': ALL.map(id => ({ id, hidden: true })) } }
    show()
    expect((await screen.findByText('onboarding')).previousElementSibling).toBeNull()
    expect(screen.getByText(/You removed every card from the Overview/)).toBeTruthy()
    cleanup()
    prefs.value = { onboardingDismissed: true }
    show()
    await screen.findByText('the box')
    expect(screen.queryByText('onboarding')).toBeNull()
  })

  test('a card at a width picked for it takes none of what its row has left, a responsive one does', async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/notes/recent', width: '1/3' }, { id: '@x/usage', width: '1/2' }, { id: '@x/tickets/hot' }] } }
    show()
    await screen.findByText('Waiting on human')
    const [notes, usage, hot] = drawn()
    expect(notes!.spans).toContain('@4xl:basis-[calc(33.333%_-_1.333rem)]')
    // Its own width, picked: exact as any other.
    expect(usage!.spans).toContain('@2xl:basis-[calc(50%_-_1rem)]')
    for (const { spans } of [notes!, usage!]) expect(spans).not.toMatch(/(^| )grow/)
    expect(hot!.spans).toContain('grow-[6]')
  })

  test('a layout orders, sizes and hides the cards; one it does not name comes after, at its own width; a width narrower than a card fits is not kept', async () => {
    prefs.value = {
      onboardingDismissed: true,
      overviewLayouts: { '*': [{ id: '@x/tickets/hot', width: '1/3' }, { id: '@x/usage', hidden: true }, { id: 'waiting-on-human', width: '1/4' }, { id: 'gone' }, { id: '@x/notes/recent', width: '1/4' }] },
    }
    show()
    await screen.findByText('Waiting on human')
    expect(drawn().map(card => card.id)).toEqual(['@x/tickets/hot', 'waiting-on-human', '@x/notes/recent', 'start', '@x/working'])
    expect(screen.queryByText('usage')).toBeNull()
    expect(drawn()[0]!.spans).toContain('@4xl:basis-[calc(33.333%_-_1.333rem)]')
    // What needs the person fits half at the narrowest: a quarter is passed over for its own width, two thirds.
    expect(drawn()[1]!.spans).toContain('@4xl:basis-[calc(66.667%_-_0.667rem)]')
    expect(drawn()[2]!.spans).toContain('@4xl:basis-[calc(25%_-_1.5rem)]')
  })

  test("a project's layout is its own; a project never arranged is laid out as all projects are", async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: 'waiting-on-human' }], p1: [{ id: '@x/tickets/hot' }] } }
    show('p1')
    await screen.findByText('Waiting on human')
    expect(drawn()[0]!.id).toBe('@x/tickets/hot')
    cleanup()
    show('p2')
    await screen.findByText('Waiting on human')
    expect(drawn()[0]!.id).toBe('waiting-on-human')
  })

  test('the page has no header: its name is said to a screen reader only, and Customize is a press on every card, named by its label', async () => {
    show()
    expect((await screen.findByRole('heading', { level: 1 })).className).toBe('sr-only')
    expect(screen.getAllByRole('button', { name: 'Customize' }).map(one => one.closest<HTMLElement>('[data-card]')?.dataset['card'])).toEqual(ALL)
    expect(press('Customize').textContent).toBe('')
  })

  test("a card's Customize and what its heading has at its right wait for the pointer on the card; the prompt box, with no heading, has its Customize above it", async () => {
    show()
    await screen.findByText('Waiting on human')
    const hot = pressOf('@x/tickets/hot', 'Customize')
    expect(hiddenAtRest(hot.parentElement!)).toEqual([hot])
    expect(hot.className.split(' ')).toEqual(expect.arrayContaining(['group-hover/overview-card:opacity-100', 'focus-visible:opacity-100', 'top-0']))
    const card = document.querySelector<HTMLElement>('[data-card="@x/tickets/hot"]')!
    const waits = card.className.split(' ').find(name => name.endsWith(':opacity-0'))!
    // The heading's link is what the class names, and nothing else in the card is.
    const link = screen.getByRole('link', { name: 'Every ticket of the project' }).parentElement!
    expect(waits).toContain('section>div:first-child>h2~')
    expect([...card.querySelectorAll('section>div:first-child>h2~*')]).toEqual([link])
    const room = '[&_section>div:first-child:has(>h2)]:pr-7.5'
    expect(card.className.split(' ')).toContain(room)
    expect(pressOf('start', 'Customize').className.split(' ')).toContain('bottom-full')
    // Arranged, the presses show at once, each a Done, which is wider and has its own room.
    fireEvent.click(hot)
    expect(pressOf('@x/tickets/hot', 'Done')).toBe(hot)
    expect(hot.textContent).toBe('Done')
    expect(hiddenAtRest(hot.parentElement!)).not.toContain(hot)
    expect(card.className.split(' ')).toContain('[&_section>div:first-child:has(>h2)]:pr-17')
  })

  test('a card taken off gives the keyboard to the bin of the card that took its place, the last one to that of the one before', async () => {
    const view = show('p1')
    prefs.updatePreferences.mockImplementation(async change => {
      prefs.value = { ...prefs.value, ...change }
      view.rerender(overview('p1'))
      return { ok: true }
    })
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    const cards = () => screen.getAllByRole('toolbar').map(bar => bar.getAttribute('aria-label'))
    for (const at of [1, -1]) {
      const before = cards()
      fireEvent.click(screen.getByRole('button', { name: `Remove ${before.at(at)} from the Overview` }))
      expect(cards()).toHaveLength(before.length - 1)
      expect(document.activeElement?.getAttribute('aria-label')).toBe(`Remove ${at === 1 ? before[2] : before.at(-2)} from the Overview`)
    }
  })

  test('Done on any card ends arranging', async () => {
    show()
    await screen.findByText('Waiting on human')
    fireEvent.click(pressOf('@x/usage', 'Customize'))
    expect(screen.getAllByRole('button', { name: 'Done' })).toHaveLength(ALL.length)
    fireEvent.click(pressOf('@x/tickets/hot', 'Done'))
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(document.activeElement).toBe(pressOf('@x/tickets/hot', 'Customize'))
  })

  test('Add cards and Reset to default always stand under the cards, arranged or not, and are never dimmed (#3351, #3355)', async () => {
    const stand = () => {
      for (const one of [addCards(), reset()] as HTMLButtonElement[]) {
        expect([...document.querySelectorAll('[data-card]')].every(card => card.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
        expect([one.disabled, one.getAttribute('aria-disabled')]).toEqual([false, null])
      }
    }
    show()
    await screen.findByText('Waiting on human')
    stand()
    fireEvent.click(press('Customize'))
    stand()
    cleanup()
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/usage', hidden: true }] } }
    show()
    await screen.findByText('Waiting on human')
    stand()
  })

  test('with every card on the page, Add cards says so', async () => {
    show()
    await screen.findByText('Waiting on human')
    fireEvent.click(addCards())
    const dialog = await screen.findByRole('dialog', { name: 'Add cards' })
    expect(within(dialog).getByText('Every card is on the Overview.')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /^Add / })).toBeNull()
  })

  test('Add cards previews the cards off the page and puts each back where it stood, without Customize; it stays open until the last is back', async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': ALL.map(id => ({ id, ...(id === 'start' || id === '@x/usage' ? { hidden: true } : {}) })) } }
    const view = show()
    await screen.findByText('Waiting on human')
    const presses = await offered()
    expect(names(presses)).toEqual(['Add Prompt box', 'Add Usage'])
    await waitFor(() => expect(document.activeElement).toBe(presses[0]))
    fireEvent.click(presses[0]!)
    expect(prefs.updatePreferences).toHaveBeenCalledOnce()
    expect(written()['*']).toEqual(ALL.map(id => ({ id, ...(id === '@x/usage' ? { hidden: true } : {}) })))
    prefs.value = { onboardingDismissed: true, overviewLayouts: written() }
    view.rerender(overview())
    expect(names(previewed())).toEqual(['Add Usage'])
    // Anywhere on the card is its press.
    fireEvent.click(within(screen.getByRole('dialog')).getByText('usage'))
    expect(written()['*']).toEqual(ALL.map(id => ({ id })))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  test("a card is previewed as it would stand on the page: what it shows, its presses asleep, at its own width, under its name", async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/tickets/hot', hidden: true, width: '2/3' }] } }
    show()
    await screen.findByText('Waiting on human')
    const [hot] = await offered()
    const card = screen.getByText("a package's card")
    expect(card.closest('[inert]')).not.toBeNull()
    expect(hot!.closest('[inert]')).toBeNull()
    // The dialog has the room of the page's column, so a width is the same share of it.
    expect(screen.getByRole('dialog').className.split(' ')).toContain('md:w-[min(61rem,calc(100vw-2rem))]')
    const preview = hot!.closest('[class*="basis-full"]')!
    expect(preview.contains(card)).toBe(true)
    expect(preview.className.split(' ')).toContain('@4xl:basis-[calc(66.667%_-_0.667rem)]')
    // Its own heading gives way to the name over it.
    expect(within(preview as HTMLElement).getByRole('heading', { name: 'Hot tickets' }).closest('[inert]')).toBeNull()
    expect(card.closest('[inert]')!.className).toContain('[&_section:not(section_section)>div:first-child:has(>h3)]:hidden')
  })

  test("Reset to default gives up this page's own layout, and only it, and says it is saved beside it: a project's page then stands as the all-projects one", async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/usage' }], p1: [{ id: '@x/tickets/hot' }] } }
    show('p1')
    await screen.findByText('Waiting on human')
    expect(screen.queryByText('Saved')).toBeNull()
    fireEvent.click(reset())
    expect(written()).toEqual({ '*': [{ id: '@x/usage' }] })
    expect((await screen.findByText('Saved')).previousElementSibling).toBe(reset())
    cleanup()
    show()
    await screen.findByText('Waiting on human')
    fireEvent.click(reset())
    expect(written()).toEqual({ p1: [{ id: '@x/tickets/hot' }] })
    cleanup()
    // Never arranged on its own: the others' layouts stay, and it says so all the same.
    show('p2')
    await screen.findByText('Waiting on human')
    fireEvent.click(reset())
    expect(written()).toEqual({ '*': [{ id: '@x/usage' }], p1: [{ id: '@x/tickets/hot' }] })
    await screen.findByText('Saved')
  })

  test('a reset that is not stored does not say it is saved', async () => {
    prefs.updatePreferences.mockResolvedValue({ ok: false })
    show()
    await screen.findByText('Waiting on human')
    fireEvent.click(reset())
    await act(async () => {})
    expect(screen.queryByText('Saved')).toBeNull()
  })

  test('nothing stands under the cards before every card is in: it would be pushed down, and forget the cards still to come', async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': ALL.map(id => ({ id, hidden: true })) } }
    const under = () => [screen.queryByRole('button', { name: 'Add cards' }), screen.queryByText(/You removed every card/)].map(one => one !== null)
    const view = show(null, 'fresh', false)
    expect(under()).toEqual([false, false])
    view.rerender(overview())
    expect(under()).toEqual([true, true])
    // Nor while what needs the person is still read, the cards after it waiting.
    prefs.value = { onboardingDismissed: true }
    view.rerender(overview(null, 'unknown'))
    expect(under()).toEqual([false, false])
  })

  test('with its card taken off while arranging, Esc gives the keyboard to the first Customize there is', async () => {
    const view = show()
    await screen.findByText('Waiting on human')
    fireEvent.click(pressOf('start', 'Customize'))
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: 'start', hidden: true }] } }
    view.rerender(overview())
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(document.activeElement).toBe(pressOf('waiting-on-human', 'Customize'))
  })

  test("where nothing hovers, a touch tablet, the page's corner has the one Customize, then Done, and the headings show all they have", async () => {
    screenSize.touch = true
    show()
    await screen.findByText('Waiting on human')
    const one = screen.getByRole('button', { name: 'Customize' })
    expect(one.closest('[data-card]')).toBeNull()
    for (const { spans } of drawn()) expect(spans).not.toContain('opacity-0')
    fireEvent.click(one)
    expect(screen.getByRole('button', { name: 'Done' }).closest('[data-card]')).toBeNull()
  })

  test('the box that starts a session is a card: first until the person moves it, taken off and put back where it stood, full width at any place', async () => {
    show()
    await screen.findByText('the box')
    expect(drawn().map(card => card.id)).toEqual(ALL)
    // The same box throughout: what was typed in it stays, and it does not take the keyboard as if it were new.
    const box = screen.getByText('the box')
    fireEvent.click(press('Customize'))
    expect(screen.getByText('the box')).toBe(box)
    fireEvent.click(press('Done'))
    expect(screen.getByText('the box')).toBe(box)
    fireEvent.click(press('Customize'))
    // Asleep while it is arranged, with no width to pick.
    expect(screen.getByText('the box').closest('[inert]')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Width of Prompt box' })).toBeNull()
    const saved = () => (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string; hidden?: true }[]> }).overviewLayouts['*']!
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Prompt box with the arrow keys' }), { key: 'ArrowDown' })
    expect(saved().map(place => place.id).slice(0, 2)).toEqual(['waiting-on-human', 'start'])
    fireEvent.click(screen.getByRole('button', { name: 'Remove Prompt box from the Overview' }))
    expect(saved()[0]).toEqual({ id: 'start', hidden: true })
    cleanup()
    // Off the page it is not drawn; + puts it back first, where it stood.
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': saved() } }
    show()
    await screen.findByText('Waiting on human')
    expect(screen.queryByText('the box')).toBeNull()
    fireEvent.click((await offered())[0]!)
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
    expect(place()).toEqual(['start', 'notices', '@x/working'])
  })

  test('Customize arranges the page on its cards: a width, a bin to take one off, Add cards to put one back, the arrow keys to move; each change is this page\'s layout at once', async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/usage' }], p1: [{ id: '@x/usage' }, { id: '@x/notes/recent', hidden: true }] } }
    show('p1')
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    // Every shown card has its bar.
    expect(screen.getAllByRole('toolbar').map(bar => bar.getAttribute('aria-label'))).toEqual(['Usage', 'Prompt box', 'Waiting on human', 'At work', 'Hot tickets'])
    // A width: only the ones it fits are offered, and they show without the pointer on the card (#2986).
    const widths = within(screen.getByRole('group', { name: 'Width of Hot tickets' }))
    expect(widths.getAllByRole('button').map(button => button.textContent)).toEqual(['⅓', '½', '⅔', '¾', 'Full', ''])
    // Until one is picked, the card is responsive.
    const picked = () => widths.getAllByRole('button', { pressed: true })
    expect(picked()).toEqual([widths.getByRole('button', { name: 'Responsive' })])
    expect(hiddenAtRest(screen.getByRole('toolbar', { name: 'Hot tickets' }))).not.toContain(screen.getByRole('group', { name: 'Width of Hot tickets' }))
    fireEvent.click(widths.getByRole('button', { name: 'Full' }))
    expect(written()['p1']!.find(place => place.id === '@x/tickets/hot')).toEqual({ id: '@x/tickets/hot', width: '1' })
    // Its own width is a pick too: the card then keeps it.
    fireEvent.click(widths.getByRole('button', { name: '½' }))
    expect(written()['p1']!.find(place => place.id === '@x/tickets/hot')).toEqual({ id: '@x/tickets/hot', width: '1/2' })
    // Responsive is how it is on its own: nothing to keep.
    fireEvent.click(widths.getByRole('button', { name: 'Responsive' }))
    expect(written()['p1']!.find(place => place.id === '@x/tickets/hot')).toEqual({ id: '@x/tickets/hot' })
    // The bin takes a card off the page.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Waiting on human from the Overview' }))
    expect(written()['p1']!.find(place => place.id === 'waiting-on-human')).toEqual({ id: 'waiting-on-human', hidden: true })
    // Add cards brings one back, where it stood.
    const presses = await offered()
    expect(names(presses)).toEqual(['Add Notes'])
    fireEvent.click(presses[0]!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(written()['p1']![1]).toEqual({ id: '@x/notes/recent' })
    // The arrow keys on a card's handle move it among the cards on the page: Usage passes the box.
    // (Each press here is read against the layout the page started with: the stand-in preferences do not change.)
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Usage with the arrow keys' }), { key: 'ArrowRight' })
    expect(written()['p1']!.map(place => place.id)).toEqual(['@x/notes/recent', 'start', '@x/usage', 'waiting-on-human', '@x/working', '@x/tickets/hot'])
    fireEvent.click(press('Done'))
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  test("while the page is arranged, a card's own buttons are asleep: no focus, no press", async () => {
    show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    const asleep = screen.getByText("a package's card").closest<HTMLElement>('[inert]')!
    // Its heading's link is not drawn, however long its words.
    const link = screen.getByRole('link', { name: 'Every ticket of the project' }).parentElement!
    expect([...asleep.querySelectorAll('section>div:first-child>h2~*')]).toEqual([link])
    expect(asleep.className.split(' ')).toContain('[&_section>div:first-child>h2~*]:invisible')
    fireEvent.click(press('Done'))
    expect(screen.getByText("a package's card").closest('[inert]')).toBeNull()
  })

  test("while the page is arranged, a card's bar stands above the card, on its frame: it covers none of the card, however narrow, and moves none of it", async () => {
    show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    const bar = screen.getByRole('toolbar', { name: 'Hot tickets' })
    const card = screen.getByText("a package's card").closest<HTMLElement>('[inert]')!
    // Beside the card, not in it, and laid out of the flow: the card's heading and rows stand where they stood.
    expect(bar.parentElement).toBe(card.parentElement)
    expect(card.contains(bar)).toBe(false)
    expect(bar.className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'bottom-full', 'right-0']))
  })

  test("while the page is arranged, a part's sentence is still for a screen reader alone, so arranging moves nothing", async () => {
    show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    const sentence = screen.getByText('The tickets to do first')
    expect(sentence.className).toBe('sr-only')
    expect(sentence.closest('[inert]')!.className).not.toMatch(/sr-only/)
  })

  test("on a phone Done stands alone in the phone's bar, and the presses under the cards are a finger's height", async () => {
    screenSize.phone = true
    const bar = document.body.appendChild(document.createElement('span'))
    render(<PhoneBarActions.Provider value={bar}>{overview()}</PhoneBarActions.Provider>)
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }))
    expect(bar.textContent).toBe('Done')
    for (const one of [addCards(), reset()]) expect(one.className.split(' ')).toContain('max-md:h-11')
    bar.remove()
  })

  test('Esc leaves Customize as Done does, and the keyboard is back on Customize', async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': [{ id: '@x/usage' }] } }
    show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    expect(screen.getAllByRole('toolbar').length).toBeGreaterThan(0)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(document.activeElement).toBe(press('Customize'))
  })

  // jsdom has no DragEvent, and what stands in for it says no pointer position.
  beforeAll(() => vi.stubGlobal('DragEvent', class extends MouseEvent {}))

  /** Stand the page's cards one under the other, each 100 tall and 200 wide from (300, 100), 20 apart: jsdom lays nothing out. */
  const standCards = (): void => {
    for (const [at, card] of document.querySelectorAll<HTMLElement>('[data-card]').entries()) card.getBoundingClientRect = () => new DOMRect(300, 100 + at * 120, 200, 100)
  }
  /** The pointer over the first half of the card `id`. */
  const over = (id: string): { clientX: number; clientY: number } => {
    const box = document.querySelector(`[data-card="${id}"]`)!.getBoundingClientRect()
    return { clientX: box.left + 10, clientY: box.top + 50 }
  }

  test('a card dragged below every card lands at the end, the bar after the last card', async () => {
    show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    standCards()
    const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
    const below = { ...transfer, clientX: 310, clientY: 5000 }
    fireEvent.dragStart(document.querySelector('[data-card="@x/usage"]')!, transfer)
    expect(document.querySelector('[data-drop]')).toBeNull()
    // Over the presses under the cards too.
    expect(fireEvent.dragOver(addCards(), below)).toBe(false)
    expect(document.querySelector('[data-card]:last-child [data-drop="after"]')).toBeTruthy()
    expect(document.querySelectorAll('[data-drop]')).toHaveLength(1)
    fireEvent.drop(addCards(), below)
    expect(written()['*']!.map(place => place.id)).toEqual([...ALL.filter(id => id !== '@x/usage'), '@x/usage'])
    expect(document.querySelector('[data-drop]')).toBeNull()
  })

  test('a card dragged is dropped wherever the pointer is, off the cards too: it lands beside the nearest one', async () => {
    show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    standCards()
    const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
    fireEvent.dragStart(document.querySelector('[data-card="@x/notes/recent"]')!, transfer)
    // Right of the cards, outside what holds them.
    const beside = { ...transfer, clientX: 2000, clientY: over('waiting-on-human').clientY }
    // Not canceled is refused by the browser.
    expect(fireEvent.dragOver(document.body, beside)).toBe(false)
    expect(document.querySelector('[data-card="waiting-on-human"] [data-drop="after"]')).toBeTruthy()
    // Above and left of them all: before the first.
    fireEvent.dragOver(document.body, { ...transfer, clientX: 0, clientY: 0 })
    expect(document.querySelector('[data-card="start"] [data-drop="before"]')).toBeTruthy()
    expect(document.querySelectorAll('[data-drop]')).toHaveLength(1)
    fireEvent.dragOver(document.body, beside)
    fireEvent.drop(document.body, beside)
    const order = (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string }[]> }).overviewLayouts['*']!.map(place => place.id)
    expect(order).toEqual(['start', 'waiting-on-human', '@x/notes/recent', '@x/working', '@x/usage', '@x/tickets/hot'])
    // Once dropped, nothing on the page is a drop place any more.
    expect(fireEvent.dragOver(document.body, beside)).toBe(true)
  })

  test('a card that leaves the page while it is dragged (its package removed) is dropped on nothing: no layout is written', async () => {
    const { rerender } = show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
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
    standCards()
    fireEvent.dragOver(usage, { ...transfer, ...over('@x/usage') })
    fireEvent.drop(usage, transfer)
    window.removeEventListener('error', caught)
    expect(thrown).toEqual([])
    expect(prefs.updatePreferences).not.toHaveBeenCalled()
    expect(drawn().map(card => card.id)).toEqual(['start', 'waiting-on-human', '@x/working', '@x/usage', '@x/notes/recent'])
  })

  test('a card dragged on the page leaves the page still, shows where it lands, and moves only when dropped', async () => {
    show()
    fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
    const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
    const before = drawn().map(card => card.id)
    standCards()
    fireEvent.dragStart(document.querySelector('[data-card="@x/notes/recent"]')!, transfer)
    fireEvent.dragOver(document.querySelector('[data-card="waiting-on-human"]')!, { ...transfer, ...over('waiting-on-human') })
    // Nothing has moved; the bar says where it goes.
    expect(drawn().map(card => card.id)).toEqual(before)
    expect(document.querySelector('[data-card="waiting-on-human"] [data-drop="before"]')).toBeTruthy()
    expect(prefs.updatePreferences).not.toHaveBeenCalled()
    fireEvent.drop(document.querySelector('[data-card="waiting-on-human"]')!, transfer)
    const order = (prefs.updatePreferences.mock.lastCall![0] as { overviewLayouts: Record<string, { id: string }[]> }).overviewLayouts['*']!.map(place => place.id)
    expect(order).toEqual(['start', '@x/notes/recent', 'waiting-on-human', '@x/working', '@x/usage', '@x/tickets/hot'])
  })

  test('the cards slide to their places after a drag, never after a key or a press, nor under reduced motion', async () => {
    const slide = vi.fn((update: () => void) => update())
    document.startViewTransition = slide as never
    const reduced = window.matchMedia
    try {
      window.matchMedia = ((query: string) => ({ ...reduced(query), matches: false })) as typeof window.matchMedia
      show()
      fireEvent.click((await screen.findAllByRole('button', { name: 'Customize' }))[0]!)
      fireEvent.keyDown(screen.getByRole('button', { name: 'Move Usage with the arrow keys' }), { key: 'ArrowRight' })
      fireEvent.click(screen.getByRole('button', { name: 'Remove Notes from the Overview' }))
      expect(slide).not.toHaveBeenCalled()
      standCards()
      const transfer = { dataTransfer: { effectAllowed: '', setData: () => {} } }
      fireEvent.dragStart(document.querySelector('[data-card="@x/notes/recent"]')!, transfer)
      fireEvent.dragOver(document.querySelector('[data-card="waiting-on-human"]')!, { ...transfer, ...over('waiting-on-human') })
      fireEvent.drop(document.querySelector('[data-card="waiting-on-human"]')!, transfer)
      expect(slide).toHaveBeenCalledTimes(1)
      // Under reduced motion a drag moves the cards with no slide.
      window.matchMedia = reduced
      fireEvent.dragStart(document.querySelector('[data-card="@x/notes/recent"]')!, transfer)
      fireEvent.dragOver(document.querySelector('[data-card="waiting-on-human"]')!, { ...transfer, ...over('waiting-on-human') })
      fireEvent.drop(document.querySelector('[data-card="waiting-on-human"]')!, transfer)
      expect(slide).toHaveBeenCalledTimes(1)
      expect(prefs.updatePreferences).toHaveBeenCalledTimes(4)
    } finally {
      window.matchMedia = reduced
      delete (document as { startViewTransition?: unknown }).startViewTransition
    }
  })

  test('with every card off the page, the page says so above the press that brings them back', async () => {
    prefs.value = { onboardingDismissed: true, overviewLayouts: { '*': ALL.map(id => ({ id, hidden: true })) } }
    show()
    const said = await screen.findByText('You removed every card from the Overview.')
    expect(said.compareDocumentPosition(addCards()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Customize' })).toBeNull()
    const presses = await offered()
    expect(presses).toHaveLength(ALL.length)
    fireEvent.click(presses.find(one => one.getAttribute('aria-label') === 'Add Usage')!)
    expect(written()['*']!.find(place => place.id === '@x/usage')).toEqual({ id: '@x/usage' })
  })

  test('a card showing only what an earlier visit read is faded once its fresh read has been out for a second, until it is read again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      modules.stale = true
      show()
      await screen.findByText('what is at work')
      const faded = () => [...document.querySelectorAll<HTMLElement>('[data-stale]')].map(el => el.dataset['card'])
      // A read that answers within the second never fades its card: no flicker on every load.
      expect(faded()).toEqual([])
      act(() => vi.advanceTimersByTime(FADE_AFTER_MS))
      expect(faded()).toEqual(['@x/working'])
      expect(document.querySelector('[data-card="@x/working"]')!.className).toContain('opacity-60')
      cleanup()
      modules.stale = false
      show()
      await screen.findByText('what is at work')
      act(() => vi.advanceTimersByTime(FADE_AFTER_MS))
      expect(faded()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  test('on a first visit nothing is drawn under Waiting on human until it has answered, so nothing is pushed when it does', async () => {
    const { rerender } = show(null, 'unknown')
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
