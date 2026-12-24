import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { HeadlessPage, Page } from './Page.js'
import { PhoneBarActions, PhoneBarCount } from './PhoneBar.js'

const screenSize = vi.hoisted(() => ({ phone: false }))
vi.mock('@openagt/util-ui-elements', async original => ({ ...(await original<typeof import('@openagt/util-ui-elements')>()), useIsMobile: () => screenSize.phone }))

// A page that is no chat: its header (name, count, line, buttons, a bar of its own) over what it
// shows, in the one column every such page has. On a wide screen the name shows; on a phone the
// phone's bar names the page, and the heading is said to a screen reader only.

afterEach(() => {
  cleanup()
  screenSize.phone = false
})

test('the name, its count, the line under it and the page\'s buttons in a header, and a bar under them, over what the page shows, in one centered column', () => {
  render(
    <Page title="Tickets" count="3/5" description="Every project's backlog" actions={<button type="button">Add to queue</button>} bar={<p>filters</p>}>
      <p>the list</p>
    </Page>,
  )
  const heading = screen.getByRole('heading', { level: 1 })
  expect(heading.textContent).toBe('Tickets 3/5')
  // The name is hidden on a phone only, where its bar says it.
  expect(screen.getByText('Tickets').className).toContain('max-md:sr-only')
  const header = heading.closest('header')!
  expect(header.textContent).toContain("Every project's backlog")
  expect(header.textContent).toContain('Add to queue')
  expect(header.textContent).toContain('filters')
  // What the page shows comes after its header, in the same column: 960 at most, on every page.
  const column = header.parentElement!
  expect(column.className.split(' ')).toEqual(expect.arrayContaining(['mx-auto', 'max-w-240']))
  expect(column.lastElementChild!.textContent).toBe('the list')
  // Drawn alone, with no sidebar around it, it offers none to show.
  expect(screen.queryByRole('button', { name: 'Show the sidebar' })).toBeNull()
})

test("the buttons stand in the name's row, at its right, and the line under that row: however long it is, it moves no button", () => {
  render(
    <Page title="Queue" count={3} description={'What agents will work on next. '.repeat(10)} actions={<button type="button">Start 3 agents</button>}>
      <p>the list</p>
    </Page>,
  )
  const heading = screen.getByRole('heading', { level: 1 })
  const buttons = screen.getByRole('button', { name: 'Start 3 agents' }).parentElement!
  const row = buttons.parentElement!
  expect(row.contains(heading)).toBe(true)
  expect(row.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'justify-between']))
  expect(row.className).not.toMatch(/flex-wrap/)
  expect(row.textContent).not.toContain('What agents will work on next.')
  // Said to a screen reader only on a phone, where the bar names the page.
  expect(screen.getByText(/What agents will work on next\./).className).toContain('max-md:sr-only')
  // The buttons give up width: they go under each other, from the right, when the row is narrower than them.
  expect(buttons.className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'flex-wrap', 'justify-end']))
  expect(buttons.className).not.toMatch(/shrink-0/)
  // The name and its count never do: the count stays beside the name.
  expect(heading.parentElement!.className.split(' ')).toContain('shrink-0')
  // Buttons that take two rows leave the name beside the first, as high as it: not in the middle of both.
  expect(row.className.split(' ')).toContain('md:items-start')
  expect(heading.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['items-center', 'md:min-h-8']))
})

test("a page's line stands where its description does from a tablet up, and on a phone first in the buttons' row, wrapping as text beside them", () => {
  render(
    <Page title="No such session" line={<span>It may have been removed.</span>} actions={<button type="button">Go to the Overview</button>}>
      <p>the parts</p>
    </Page>,
  )
  const line = screen.getByText('It may have been removed.').parentElement!
  const row = screen.getByRole('button', { name: 'Go to the Overview' }).parentElement!.parentElement!
  expect(line.parentElement).toBe(row)
  // From a tablet up the row wraps to put the line under it; on a phone the buttons never go to another row.
  expect(row.className.split(' ')).toEqual(expect.arrayContaining(['md:flex-wrap']))
  expect(row.className.split(' ')).not.toContain('flex-wrap')
  expect(line.className.split(' ')).toEqual(expect.arrayContaining(['max-md:order-first', 'max-md:flex-1', 'md:order-last', 'md:basis-full']))
  expect(line.className).not.toContain('sr-only')
  expect(row.parentElement!.className).not.toContain('sr-only')
})

test('on a phone, a page with no count and no buttons draws no empty row under the bar', () => {
  render(
    <Page title="Logs" description="Every run">
      <p>the list</p>
    </Page>,
  )
  expect(screen.getByRole('heading', { level: 1 }).closest('header')!.firstElementChild!.className).toContain('max-md:sr-only')
})

test("on a phone the count stands beside the name in the phone's bar, and a page with no buttons then draws no row under the bar", () => {
  const slot = document.createElement('span')
  document.body.append(slot)
  render(
    <PhoneBarCount.Provider value={slot}>
      <Page title="Tickets" count="2/40" description="Every project's backlog">
        <p>the list</p>
      </Page>
    </PhoneBarCount.Provider>,
  )
  expect(slot.textContent).toBe('2/40')
  const heading = screen.getByRole('heading', { level: 1 })
  expect(heading.textContent).toBe('Tickets')
  expect(heading.closest('header')!.firstElementChild!.className).toContain('max-md:sr-only')
  slot.remove()
})

test("a page with no header says its name to a screen reader only, its presses in a row as high as a top bar, over what it shows", () => {
  render(
    <HeadlessPage title="Overview" actions={<button type="button">Customize</button>}>
      <p>the cards</p>
    </HeadlessPage>,
  )
  expect(screen.getByRole('heading', { level: 1, name: 'Overview' }).className).toBe('sr-only')
  const row = screen.getByRole('button', { name: 'Customize' }).parentElement!.parentElement!
  expect(row.className.split(' ')).toContain('h-11')
  const column = screen.getByText('the cards').parentElement!
  expect(column.className.split(' ')).toEqual(expect.arrayContaining(['mx-auto', 'max-w-240']))
  expect(row.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test("on a phone a page with no header has its presses at the end of the phone's bar, and no row of its own", () => {
  screenSize.phone = true
  const slot = document.createElement('span')
  document.body.append(slot)
  const { container } = render(
    <PhoneBarActions.Provider value={slot}>
      <HeadlessPage title="Overview" actions={<button type="button">Customize</button>}>
        <p>the cards</p>
      </HeadlessPage>
    </PhoneBarActions.Provider>,
  )
  expect(slot.textContent).toBe('Customize')
  expect(container.textContent).toBe('Overviewthe cards')
  slot.remove()
})
