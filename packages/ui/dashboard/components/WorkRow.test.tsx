import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'

const { WorkRow } = await import('./WorkRow.js')

afterEach(cleanup)

describe("a repo's row in the session's changes", () => {
  test('one line: the repo, its pull request\'s number, what it holds, and at its end its next step', () => {
    render(
      <>
        <WorkRow project name="test-project" branch="agent-fix-footer" summary={<span>+42 −7</span>} pr={{ number: 45, url: 'https://github.com/o/r/pull/45', state: 'OPEN', title: 'Fix the footer' }} actions={<button type="button">Merge PR</button>} />
        <WorkRow name="oa-newuser" branch="agent-fix-footer" summary={<span>+15 −3</span>} actions={<button type="button">Open PR</button>} error="Could not open the pull request." />
      </>,
    )
    const project = screen.getByRole('group', { name: 'test-project: its work' })
    expect(within(project).getByText('test-project')).toBeTruthy()
    expect(within(project).getByText('+42 −7')).toBeTruthy()
    expect(within(project).getByRole('link', { name: '#45' }).getAttribute('href')).toBe('https://github.com/o/r/pull/45')
    expect(within(project).getByRole('button', { name: 'Merge PR' })).toBeTruthy()
    const copy = screen.getByRole('group', { name: 'oa-newuser: its work' })
    expect(within(copy).queryByRole('link')).toBeNull()
    expect(within(copy).getByRole('button', { name: 'Open PR' })).toBeTruthy()
    expect(within(copy).getByRole('alert').textContent).toBe('Could not open the pull request.')
  })

  test('a session that opened more than one pull request names every one, the earlier first, as its row in the sidebar marks them', () => {
    // Session 2026-12-06T02-39-14-231Z: #2518 merged, then #2521 opened; the Changes row named #2521 alone.
    render(<WorkRow project name="openagent" branch="agent-x" pr={{ number: 2521, url: 'https://github.com/o/r/pull/2521', state: 'OPEN' }} earlierPrs={[{ number: 2518, url: 'https://github.com/o/r/pull/2518', state: 'merged' }]} />)
    const row = screen.getByRole('group', { name: 'openagent: its work' })
    expect(within(row).getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['#2518', 'https://github.com/o/r/pull/2518'],
      ['#2521', 'https://github.com/o/r/pull/2521'],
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
