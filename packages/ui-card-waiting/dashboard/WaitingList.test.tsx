import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import type { WaitingItem } from '@openagt/ui/module'
import { ProjectLabelsContext, fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { WaitingList, holdsBack } from './WaitingList.js'

afterEach(cleanup)

// What waits on the person, as the modules say it (`ui.attention`'s `waiting` items), in the project p1.
const item = (over: Partial<WaitingItem>): WaitingItem => ({ kind: 'waiting', module: 'github', scope: 'project', words: 'Needs merge', projectId: 'p1', projectName: 'test-project', title: 't', ...over })
const asks = (session: string, title: string, question: string, over: Partial<WaitingItem> = {}) => item({ module: 'ask', scope: 'session', session, id: `${session}:q`, words: 'Needs answer', title, detail: question, mark: 'question', ...over })
const uncommitted = (session: string, title = 't', files?: number) => item({ module: 'git-branches', scope: 'session', session, id: `uncommitted:${session}`, words: 'Needs commit', title, ...(files ? { detail: files === 1 ? '1 file' : `${files} files` } : {}), mark: 'changes' })
const unpushed = (session: string, title: string, commits: number) =>
  item({ module: 'git-branches', scope: 'session', session, id: `unpushed:${session}`, words: 'Needs push', title, detail: commits === 1 ? '1 commit' : `${commits} commits`, mark: 'branch' })
const request = (number: number, title: string, url: string, session?: string) =>
  item({ module: 'github', ...(session ? { scope: 'session' as const, session } : {}), id: url, words: 'Needs merge', title, detail: `#${number}`, mark: 'pull-request', fix: { label: `Open PR #${number}`, href: url } })

/** The list as the card draws it, its presses the host's. */
const list = (items: readonly WaitingItem[], host = fakeHost('@openagt/ui-card-waiting')) => renderWithHost(<WaitingList items={items} />, host)

describe('the rows of what waits on the person', () => {
  test('each row says what it needs, the session\'s name, then what it is about', () => {
    list([
      asks('r1', 'Interactive question', 'What kind of work?'),
      uncommitted('r2', 'Create test.md file', 1),
      unpushed('r3', 'AI essay', 2),
      unpushed('r4', 'Local only', 1),
      request(2, 'Add README sentence', 'u2', 'r5'),
    ])
    // Each row's link says what is needed first, as the row shows it, so the keyboard meets it there.
    const links = screen.getAllByRole('link').map(link => link.textContent)
    expect(links).toEqual([
      'Needs answerInteractive questionWhat kind of work?',
      'Needs commitCreate test.md file1 file',
      'Needs pushAI essay2 commits',
      'Needs pushLocal only1 commit',
      'Needs mergeAdd README sentence#2',
    ])
    // Each row's mark is the sidebar's waiting hexagon, pulsing, in the colour of what it needs; the words are quiet.
    const marks = screen.getAllByRole('listitem').map(row => row.querySelector('svg')!.getAttribute('class')!)
    expect(marks.map(mark => ['text-warning', 'text-info', 'text-success'].find(tone => mark.split(' ').includes(tone)))).toEqual(['text-warning', ...Array(4).fill('text-success')])
    for (const mark of marks) expect(mark).toContain('motion-safe:animate-pulse')
    expect(screen.getByText('Needs merge').className).toContain('text-muted-foreground')
    // A request to merge has its mark after the name, as a sidebar row has it; no other row has one.
    const rows = screen.getAllByRole('listitem')
    expect(rows.map(row => row.querySelector('.lucide-git-pull-request') !== null)).toEqual([false, false, false, false, true])
    expect(screen.getByText('Add README sentence').nextElementSibling!.getAttribute('class')).toContain('lucide-git-pull-request')
  })

  test('a row is one line that ends with how long ago and an arrow to where it goes', () => {
    const since = new Date(Date.now() - 2 * 86_400_000).toISOString()
    list([asks('r1', 'Asks', 'q?', { since })])
    const row = screen.getByRole('listitem')
    expect(row.textContent).toBe('Needs answerAsksq?2d ago')
    expect(row.querySelector('.lucide-arrow-right')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    // No rule between rows and no panel around them.
    expect(row.closest('ul')!.parentElement!.className).not.toMatch(/border|rounded-lg|bg-card/)
  })

  test('two projects of one name: each row says whose its project is (#3080)', () => {
    renderWithHost(
      <ProjectLabelsContext.Provider value={new Map([['p1', 'brillout/skills'], ['p2', 'openagt/skills']])}>
        <WaitingList items={['p1', 'p2'].map(projectId => ({ ...uncommitted(`r-${projectId}`), projectId, projectName: 'skills' }))} />
      </ProjectLabelsContext.Provider>,
      fakeHost('@openagt/ui-card-waiting'),
    )
    expect(screen.getByText('brillout/skills')).toBeTruthy()
    expect(screen.getByText('openagt/skills')).toBeTruthy()
  })

  test('the project is named only when the rows are of several projects', () => {
    const { rerender } = list([uncommitted('r1'), uncommitted('r2')])
    expect(screen.queryByText('test-project')).toBeNull()
    rerender(<WaitingList items={[uncommitted('r1'), { ...uncommitted('r2'), projectId: 'p2', projectName: 'shop' }]} />)
    expect(screen.getByText('test-project')).toBeTruthy()
    expect(screen.getByText('shop')).toBeTruthy()
  })

  test("an item that names no mark has the waiting hexagon in the waiting colour; one about no session and with no page to open says what waits, and is no press", () => {
    list([item({ module: 'tickets', id: 't1', words: 'Needs triage', title: 'Three new tickets' })])
    const row = screen.getByRole('listitem')
    expect(row.textContent).toBe('Needs triageThree new tickets')
    expect(row.querySelector('svg')!.getAttribute('class')!.split(' ')).toContain('text-warning')
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('the first five show, and a line offers the rest, and then fewer again', () => {
    const items = Array.from({ length: 8 }, (_, i) => uncommitted(`r${i}`, `session ${i}`))
    list(items)
    expect(holdsBack(items)).toBe(true)
    // Five rows, and the line under them offers the rest.
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 more' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(8)
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
  })

  test('six: the sixth shows too, since a line offering one more is as tall as the row it hides', () => {
    const items = Array.from({ length: 6 }, (_, i) => uncommitted(`r${i}`, `session ${i}`))
    list(items)
    expect(holdsBack(items)).toBe(false)
    expect(screen.getAllByRole('listitem')).toHaveLength(6)
    expect(screen.queryByRole('button', { name: /more|fewer/ })).toBeNull()
  })

  test('five or fewer: no line offers more', () => {
    list([uncommitted('r1')])
    expect(screen.queryByRole('button', { name: /more|fewer/ })).toBeNull()
  })

  test('a row opens the session it is about; a request opened elsewhere opens on the git host', () => {
    const host = fakeHost('@openagt/ui-card-waiting')
    list([
      asks('r1', 'Asks', 'q?'),
      request(6, 'Opened by a session', 'https://x/pull/6', 'r6'),
      request(8, 'Opened by hand', 'https://x/pull/8'),
    ], host)
    fireEvent.click(screen.getByText('Asks'))
    fireEvent.click(screen.getByText('Opened by a session'))
    expect(host.openSession.mock.calls).toEqual([['p1', 'r1'], ['p1', 'r6']])
    expect(screen.getByText('Opened by hand').closest('a')?.getAttribute('href')).toBe('https://x/pull/8')
  })

  test('a row is a link to its session: a Ctrl+click or a middle click is the browser\'s, for a new tab', () => {
    const host = fakeHost('@openagt/ui-card-waiting')
    list([asks('r1', 'Asks', 'q?')], host)
    const row = screen.getByText('Asks').closest('a')!
    expect(row.getAttribute('href')).toBe('/p1/r1')
    expect(fireEvent.click(row, { ctrlKey: true })).toBe(true)
    expect(fireEvent.click(row, { button: 1 })).toBe(true)
    expect(host.openSession).not.toHaveBeenCalled()
  })
})
