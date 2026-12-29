import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const { StepsInMenu, WorkRow, WorkRowPlace } = await import('./WorkRow.js')
const { useContext } = await import('react')

afterEach(cleanup)

describe("a repo's row in the session's changes", () => {
  test('one line: the repo, its pull request\'s number, what it holds, and at its end its next step', () => {
    render(
      <>
        <WorkRow project name="test-project" branch="agent-fix-footer" summary={<span>+42 −7</span>} pr={{ number: 45, url: 'https://github.com/o/r/pull/45', state: 'OPEN', title: 'Fix the footer' }} actions={<button type="button">Merge PR</button>} />
        <WorkRow name="oa-newuser" branch="agent-fix-footer" summary={<span>+15 −3</span>} actions={<button type="button">Open PR</button>} error="Could not open the pull request." />
      </>,
    )
    const project = screen.getByRole('group', { name: 'test-project #45: its work' })
    expect(within(project).getByText('test-project')).toBeTruthy()
    expect(within(project).getByText('+42 −7')).toBeTruthy()
    expect(within(project).getByRole('link', { name: 'test-project #45' }).getAttribute('href')).toBe('https://github.com/o/r/pull/45')
    expect(within(project).getByRole('button', { name: 'Merge PR' })).toBeTruthy()
    const copy = screen.getByRole('group', { name: 'oa-newuser: its work' })
    expect(within(copy).queryByRole('link')).toBeNull()
    expect(within(copy).getByRole('button', { name: 'Open PR' })).toBeTruthy()
    expect(within(copy).getByRole('alert').textContent).toBe('Could not open the pull request.')
  })

  test("in the Activity panel a row with a pull request has its steps in its chevron's menu, and stays one line; a row with none, or on the line above the box, its press", () => {
    function Step() {
      return <button type="button">{useContext(StepsInMenu) ? 'menu' : 'press'}</button>
    }
    const pr = { number: 45, url: 'https://github.com/o/r/pull/45', state: 'OPEN' }
    render(
      <>
        <WorkRow name="with-pr" pr={pr} actions={<Step />} />
        <WorkRow name="without" actions={<Step />} />
        <WorkRowPlace.Provider value="line">
          <WorkRow name="on-line" pr={pr} actions={<Step />} />
        </WorkRowPlace.Provider>
      </>,
    )
    const step = (name: string) => within(screen.getByRole('group', { name: new RegExp(`^${name}`) })).getByRole('button').textContent
    expect([step('with-pr'), step('without'), step('on-line')]).toEqual(['menu', 'press', 'press'])
  })

  test("in the Activity panel a row with a pull request has its checks and its count at its right end, beside its chevron; a row with none, or on the line above the box, after its name", async () => {
    const { PrChecksAt } = await import('./WorkRow.js')
    const pr = { number: 3898, url: 'https://github.com/o/r/pull/3898', state: 'OPEN' }
    const row = (name: string, withPr = true) => <WorkRow name={name} summary={<span>+6 −6</span>} {...(withPr ? { pr } : {})} actions={<button type="button">step</button>} />
    render(
      <PrChecksAt.Provider value={() => <span>checks</span>}>
        {row('with-pr')}
        {row('without', false)}
        <WorkRowPlace.Provider value="line">{row('on-line')}</WorkRowPlace.Provider>
      </PrChecksAt.Provider>,
    )
    const group = (name: string) => {
      const count = within(screen.getByRole('group', { name: new RegExp(`^${name}`) })).getByText('+6 −6').parentElement!
      return count.parentElement!
    }
    // The checks, then the count, one group pushed to the row's end: the left part fills the row up to the chevron.
    expect([...group('with-pr').children].map(child => child.textContent)).toEqual(['checks', '+6 −6'])
    expect(group('with-pr').classList.contains('ml-auto')).toBe(true)
    expect(group('without').classList.contains('ml-auto')).toBe(false)
    expect(group('on-line').classList.contains('ml-auto')).toBe(false)
  })

  test("a row names one pull request, and is named by it: a session's requests of one repository are rows apart", () => {
    render(
      <>
        <WorkRow project name="openagent" pr={{ number: 2518, url: 'https://github.com/o/r/pull/2518', state: 'merged' }} />
        <WorkRow project name="openagent" branch="agent-x" pr={{ number: 2521, url: 'https://github.com/o/r/pull/2521', state: 'OPEN' }} />
      </>,
    )
    expect(screen.getAllByRole('group').map(row => [row.getAttribute('aria-label'), within(row).getAllByRole('link').map(link => link.getAttribute('href'))])).toEqual([
      ['openagent #2518: its work', ['https://github.com/o/r/pull/2518']],
      ['openagent #2521: its work', ['https://github.com/o/r/pull/2521']],
    ])
  })

  test("a pull request's mark is in its state's colour: open green, merged purple, closed red; a draft, or one not read yet, grey", () => {
    const tone = (state: string) => {
      const { container, unmount } = render(<WorkRow name="r" branch="b" pr={{ number: 1, url: 'u', state }} />)
      const mark = container.querySelector('svg')!.getAttribute('class')!
      unmount()
      return mark
    }
    expect(tone('OPEN')).toContain('text-success')
    expect(tone('MERGED')).toContain('text-merged')
    expect(tone('CLOSED')).toContain('text-danger')
    // GitHub could not be asked yet: no green that says it is open.
    expect(tone('UNKNOWN')).toContain('text-muted-foreground')
    expect(tone('DRAFT')).toContain('text-muted-foreground')
  })
})

test("a row's name and its count open its repo's changes: the project's, or the copy's own tab; with nothing committed yet, the name still does", async () => {
  const { OpenChanges } = await import('./WorkRow.js')
  const opened: (string | undefined)[] = []
  render(
    <OpenChanges.Provider value={repo => opened.push(repo)}>
      <WorkRow project name="test-project" branch="b" summary={<span>+1 −0</span>} />
      <WorkRow name="oa-newuser" branch="b" summary={<span>+3 −1</span>} />
      <WorkRow name="docs" branch="b" />
    </OpenChanges.Provider>,
  )
  screen.getByRole('button', { name: 'test-project: its changes' }).click()
  screen.getByRole('button', { name: 'oa-newuser: its changes' }).click()
  screen.getByText('+3 −1').click()
  screen.getByRole('button', { name: 'docs: its changes' }).click()
  expect(opened).toEqual([undefined, 'oa-newuser', 'oa-newuser', 'docs'])
})

test("on a row with a pull request, the mark, the name and the number open the request, whose hover says what it is; the count still opens the changes", async () => {
  const { OpenChanges } = await import('./WorkRow.js')
  const opened: (string | undefined)[] = []
  render(
    <OpenChanges.Provider value={repo => opened.push(repo)}>
      <WorkRow name="oa-newuser" branch="agent-fix" summary={<span>+223 −193</span>} pr={{ number: 3856, url: 'https://github.com/o/r/pull/3856', state: 'OPEN', title: 'Fix the footer' }} actions={<button type="button">Merge PR</button>} />
    </OpenChanges.Provider>,
  )
  const row = screen.getByRole('group', { name: 'oa-newuser #3856: its work' })
  const link = within(row).getByRole('link', { name: 'oa-newuser #3856' })
  expect(link.getAttribute('href')).toBe('https://github.com/o/r/pull/3856')
  expect(link.getAttribute('target')).toBe('_blank')
  expect(link.querySelector('svg')).toBeTruthy()
  expect(within(link).getByText('oa-newuser')).toBeTruthy()
  expect(within(link).getByText('#3856')).toBeTruthy()
  // Merge PR keeps its own press, outside the link.
  expect(link.contains(within(row).getByRole('button', { name: 'Merge PR' }))).toBe(false)
  // The count is the press for the changes, a keyboard's and a screen reader's too.
  within(row).getByRole('button', { name: 'oa-newuser: its changes' }).click()
  expect(link.contains(within(row).getByRole('button', { name: 'oa-newuser: its changes' }))).toBe(false)
  expect(opened).toEqual(['oa-newuser'])
  fireEvent.mouseEnter(link)
  fireEvent.pointerEnter(link)
  fireEvent.focus(link)
  await waitFor(() => expect(screen.getByText(/Fix the footer · open/).textContent).toBe('Fix the footer · open\noa-newuser\nagent-fix'))
})
