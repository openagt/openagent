import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { fakeHost, openMenu, renderWithHost } from '@openagt/ui/module/testing'

/** Render `ui` as the dashboard draws the module, in a host whose every service is a spy; the module's own reads are mocked, so the host's `read` never answers. */
const render = (ui: Parameters<typeof renderWithHost>[0]) => renderWithHost(ui, fakeHost('@openagt/ui-pane-changes'))

const readProject = vi.fn(async () => ({}) as unknown)
const readSession = vi.fn(async () => ({ source: 'checkout', changes: {}, merged: false }) as unknown)
const readDiff = vi.fn(async () => null as unknown)
const readCommits = vi.fn(async () => [] as unknown)
const readCommit = vi.fn(async () => null as unknown)
const readRepos = vi.fn(async () => [] as unknown)
vi.mock('./reads.js', () => ({ readProject, readSession, readDiff, readCommits, readCommit, readRepos }))

const { ChangesPanel } = await import('./ChangesPanel.js')
const { forgetChangesState } = await import('./settings.js')

const context = { files: new Set<string>(), toggle: () => {} }
const changes = {
  'src/app.ts': { status: 'modified', committed: true },
  'src/new.ts': { status: 'untracked', committed: false },
  'old.txt': { status: 'deleted', committed: true },
}

beforeEach(() => {
  forgetRemembered() // what one test read would show at once in the next
  forgetChangesState()
  vi.clearAllMocks()
  readProject.mockResolvedValue({})
  readSession.mockResolvedValue({ source: 'checkout', changes, merged: false, from: 'main', to: 'agent-x' })
  readCommits.mockResolvedValue([])
  readCommit.mockResolvedValue(null)
  readDiff.mockResolvedValue({ path: 'src/app.ts', status: 'modified', patch: '@@ -1 +1 @@\n-const b = 2\n+const b = 3', added: 1, removed: 1, truncated: false, binary: false })
})
afterEach(cleanup)

/** A file's row in the list, by its name. */
const list = () => screen.getByRole('list', { name: 'Changed files' })
const row = (name: RegExp) => within(list()).getByRole('button', { name })
const findRow = async (name: RegExp) => within(await screen.findByRole('list', { name: 'Changed files' })).findByRole('button', { name })
const queryRow = (name: RegExp) => screen.queryByRole('list', { name: 'Changed files' }) && within(list()).queryByRole('button', { name })
const NOT_MERGED = 'main → agent-x'
/** A diff's lines as they read, number, sign and text: the text is in pieces once it is coloured. */
const diffLines = (root: HTMLElement = document.body) => [...root.querySelectorAll('.font-mono > div > div')].map(line => line.textContent)

describe('ChangesPanel', () => {
  test('a session’s page lists only the files the session changed, grouped by folder, and under its header it says between which branches and that they are not merged yet', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(screen.getByTitle(NOT_MERGED)).toBeTruthy())
    expect(screen.getByText('· not merged yet')).toBeTruthy()
    expect(readSession).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1')
    expect(readProject).not.toHaveBeenCalled()
    expect(within(list()).getAllByRole('button').map(b => [b.textContent, b.title])).toEqual([
      ['Mapp.ts', 'src/app.ts · modified'],
      ['Anew.ts', 'src/new.ts · new, not committed'],
      ['Dold.txt', 'old.txt · deleted'],
    ])
    expect(within(list()).getByText('src')).toBeTruthy()
    expect(screen.queryByText('README.md')).toBeNull()
  })

  test('a session in the project’s folder lists what is not committed there, says the person’s own changes are among it, and names no branches', async () => {
    readSession.mockResolvedValue({ source: 'folder', changes: { 'src/new.ts': changes['src/new.ts'] } })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    expect(await screen.findByText('Uncommitted changes in the project’s folder, yours included')).toBeTruthy()
    await findRow(/new\.ts/)
    expect(screen.queryByText(/not merged yet/)).toBeNull()
    cleanup()
    forgetRemembered()
    readSession.mockResolvedValue({ source: 'folder', changes: {} })
    render(<ChangesPanel projectId="p1" sessionId="session-2" context={context} />)
    expect(await screen.findByText('No uncommitted changes in the project’s folder.')).toBeTruthy()
  })

  test('every file’s diff shows, one under another; the first file is picked; a click on another picks it and scrolls to its diff', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    const first = await findRow(/app\.ts/)
    expect(first.getAttribute('aria-pressed')).toBe('true')
    for (const path of ['old.txt', 'src/app.ts', 'src/new.ts']) await waitFor(() => expect(readDiff).toHaveBeenCalledWith(expect.anything(), 'p1', path, 'session-1', undefined, false))
    expect(screen.getAllByRole('region').filter(r => r.closest('[aria-label=Diffs]')).map(r => r.getAttribute('aria-label'))).toEqual(['src/app.ts', 'src/new.ts', 'old.txt'])
    const row = within(list()).getByRole('button', { name: /new\.ts/ })
    expect(row.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(row)
    await waitFor(() => expect(row.getAttribute('aria-pressed')).toBe('true'))
    expect(scrolled.mock.contexts.at(-1)).toBe(screen.getByRole('region', { name: 'src/new.ts' }))
    expect(first.getAttribute('aria-pressed')).toBe('false')
    await waitFor(() => expect(diffLines().filter(line => line === '1+const b = 3')).toHaveLength(3))
  })

  test('when the picked file leaves the list, the first file is picked again', async () => {
    const { rerender } = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} activity={1} />)
    fireEvent.click(await findRow(/new\.ts/))
    readSession.mockResolvedValue({ source: 'checkout', changes: { 'src/app.ts': changes['src/app.ts'], 'old.txt': changes['old.txt'] }, merged: false })
    rerender(<ChangesPanel projectId="p1" sessionId="session-1" context={context} activity={2} />)
    await waitFor(() => expect(queryRow(/new\.ts/)).toBeNull())
    expect(row(/app\.ts/).getAttribute('aria-pressed')).toBe('true')
  })

  test('a click counts for the session it was made on: another session with the same file starts at its own first file', async () => {
    const { rerender } = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    fireEvent.click(await findRow(/new\.ts/))
    rerender(<ChangesPanel projectId="p1" sessionId="session-2" context={context} />)
    await waitFor(() => expect(readSession).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-2'))
    await waitFor(() => expect(row(/app\.ts/).getAttribute('aria-pressed')).toBe('true'))
    expect(row(/new\.ts/).getAttribute('aria-pressed')).toBe('false')
  })

  test('a merged session keeps its list, and says it is merged', async () => {
    readSession.mockResolvedValue({ source: 'landed', changes: { 'src/app.ts': { status: 'modified', committed: true } }, merged: true, from: 'main', to: 'agent-x' })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(screen.getByText('· merged')).toBeTruthy())
    expect(row(/app\.ts/)).toBeTruthy()
  })

  test('a session that changed nothing, a session whose changes are gone, and a session still being read each say so in one line, and one with nothing draws no search or list press', async () => {
    readSession.mockResolvedValue({ source: 'unchanged', changes: {} })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(screen.getByText('This session changed no files.')).toBeTruthy())
    // Nothing to search or list: neither press is drawn.
    expect(screen.queryByLabelText('Search changed files')).toBeNull()
    expect(screen.queryByLabelText(/the list of files/)).toBeNull()
    cleanup()
    readSession.mockResolvedValue({ source: 'gone' })
    render(<ChangesPanel projectId="p1" sessionId="session-2" context={context} />)
    await waitFor(() => expect(screen.getByText(/Could not find this session’s changes/)).toBeTruthy())
    cleanup()
    readSession.mockResolvedValue({ source: 'pending' })
    render(<ChangesPanel projectId="p1" sessionId="session-3" context={context} />)
    await waitFor(() => expect(readSession).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-3'))
    expect(await screen.findByText('Loading…')).toBeTruthy()
  })

  test('the project’s own page lists what is changed in its folder and not committed, or says nothing is', async () => {
    readProject.mockResolvedValue({ 'README.md': { status: 'modified', committed: false } })
    render(<ChangesPanel projectId="p1" context={context} />)
    await waitFor(() => expect(screen.getByText('Uncommitted changes in the project’s folder')).toBeTruthy())
    expect(readSession).not.toHaveBeenCalled()
    await waitFor(() => expect(readDiff).toHaveBeenCalledWith(expect.anything(), 'p1', 'README.md', undefined, undefined, false))
    cleanup()
    readProject.mockResolvedValue({})
    render(<ChangesPanel projectId="p2" context={context} />)
    await waitFor(() => expect(screen.getByText('No uncommitted changes in the project’s folder.')).toBeTruthy())
  })
})

describe('ChangesPanel\'s diffs', () => {
  test('a line cut at the edge fades into the pane\'s own ground, its line number on that ground too', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(document.querySelector('[aria-label=Diffs] .sticky.left-0.select-none')).toBeTruthy())
    const number = document.querySelector<HTMLElement>('[aria-label=Diffs] .sticky.left-0.select-none')!
    expect(number.className.split(' ')).toContain('bg-background')
    const lines = number.closest<HTMLElement>('.overflow-x-auto')!
    expect(lines.getAttribute('style')).toContain('var(--background)')
    expect(lines.getAttribute('style')).toContain('var(--foreground) 22%')
  })
})

describe('ChangesPanel remembered', () => {
  test('opened again for the same session, the pane shows what was read last at once, with no "Looking…" line, and reads again', async () => {
    const first = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(screen.getByTitle(NOT_MERGED)).toBeTruthy())
    first.unmount()
    // The read is out and does not answer: the list is there all the same.
    readSession.mockReturnValue(new Promise(() => {}) as never)
    readCommits.mockReturnValue(new Promise(() => {}) as never)
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    expect(document.querySelector('[aria-busy]')).toBeNull()
    expect(screen.getByTitle(NOT_MERGED)).toBeTruthy()
    expect(readSession).toHaveBeenCalledTimes(2)
  })

  test('a session never seen shows the "Looking…" line until its own read answers: never another session’s list', async () => {
    const first = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(screen.getByTitle(NOT_MERGED)).toBeTruthy())
    first.unmount()
    readSession.mockReturnValue(new Promise(() => {}) as never)
    render(<ChangesPanel projectId="p1" sessionId="session-2" context={context} />)
    // Its commits have answered; its files have not.
    await waitFor(() => expect(readCommits).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-2'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(await screen.findByText('Loading…')).toBeTruthy()
    expect(queryRow(/app\.ts/)).toBeNull()
  })
})

describe('ChangesPanel commits', () => {
  const NEW = { sha: 'b'.repeat(40), short: 'bbbbbbb', subject: 'Change the app', author: 'Agent', date: new Date(Date.now() - 2 * 3_600_000).toISOString() }
  const OLD = { sha: 'a'.repeat(40), short: 'aaaaaaa', subject: 'Add old.txt', author: 'Agent', date: new Date(Date.now() - 3 * 3_600_000).toISOString() }
  const commitRows = () => within(within(screen.getByRole('region', { name: 'Commits' })).getByRole('list')).getAllByRole('button')

  beforeEach(() => {
    readCommits.mockResolvedValue([NEW, OLD])
    readCommit.mockResolvedValue({ 'src/app.ts': { status: 'modified', committed: true } })
  })

  test('the session’s commits are under the file list, newest first, with "All changes" above them and picked', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(commitRows()).toHaveLength(3))
    expect(readCommits).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1')
    expect(commitRows().map(row => row.textContent)).toEqual(['All changes', 'Change the appbbbbbbb·Agent·2h ago', 'Add old.txtaaaaaaa·Agent·3h ago'])
    expect(commitRows().map(row => row.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false'])
    expect(screen.getByRole('region', { name: 'Commits' }).textContent).toContain('Commits2')
    expect(readCommit).not.toHaveBeenCalled()
  })

  test('the commits fold away under their heading, and open again', async () => {
    readCommits.mockResolvedValue([NEW, OLD])
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    const heading = await within(await screen.findByRole('region', { name: 'Commits' })).findByRole('button', { name: /Commits/ })
    fireEvent.click(heading)
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Commits' })).queryByRole('list')).toBeNull())
    fireEvent.click(heading)
    await waitFor(() => expect(commitRows()).toHaveLength(3))
  })

  test('a click on a commit shows only that commit: its name, its files, its own diff; "All changes" goes back', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(commitRows()).toHaveLength(3))
    fireEvent.click(commitRows()[1]!)
    await waitFor(() => expect(readCommit).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1', NEW.sha))
    await waitFor(() => expect(within(list()).getAllByRole('button').map(b => b.textContent)).toEqual(['Mapp.ts']))
    expect(screen.getByText('bbbbbbb Change the app')).toBeTruthy()
        await waitFor(() => expect(readDiff).toHaveBeenCalledWith(expect.anything(), 'p1', 'src/app.ts', 'session-1', NEW.sha, false))
    expect(commitRows().map(row => row.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false'])

    fireEvent.click(commitRows()[0]!)
    await waitFor(() => expect(screen.getByTitle(NOT_MERGED)).toBeTruthy())
    expect(within(list()).getAllByRole('button')).toHaveLength(3)
    await waitFor(() => expect(screen.getAllByRole('region').filter(r => r.closest('[aria-label=Diffs]')).map(r => r.getAttribute('aria-label'))).toEqual(['src/app.ts', 'src/new.ts', 'old.txt']))
  })

  test('a picked commit that is no longer one of the session’s gives way to "All changes"', async () => {
    const { rerender } = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} activity={1} />)
    await waitFor(() => expect(commitRows()).toHaveLength(3))
    fireEvent.click(commitRows()[2]!)
    await waitFor(() => expect(screen.getByText('aaaaaaa Add old.txt')).toBeTruthy())
    readCommits.mockResolvedValue([NEW])
    rerender(<ChangesPanel projectId="p1" sessionId="session-1" context={context} activity={2} />)
    await waitFor(() => expect(commitRows()).toHaveLength(2))
    expect(screen.getByTitle(NOT_MERGED)).toBeTruthy()
    expect(commitRows()[0]!.getAttribute('aria-pressed')).toBe('true')
  })

  test('commits that leave no change still show, and the place of the diff says they cancel out', async () => {
    readSession.mockResolvedValue({ source: 'checkout', changes: {}, merged: false })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(commitRows()).toHaveLength(3))
    expect(screen.getByText('No changes left: this session’s commits undo each other.')).toBeTruthy()
    expect(screen.queryByText('This session changed no files.')).toBeNull()
  })

  test('while the session’s files move as it ends, the commits last read stay, and so does the picked commit', async () => {
    const { rerender } = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} activity={1} />)
    await waitFor(() => expect(commitRows()).toHaveLength(3))
    fireEvent.click(commitRows()[1]!)
    await waitFor(() => expect(screen.getByText('bbbbbbb Change the app')).toBeTruthy())
    readSession.mockResolvedValue({ source: 'pending' })
    readCommits.mockResolvedValue([])
    rerender(<ChangesPanel projectId="p1" sessionId="session-1" context={context} activity={2} />)
    await waitFor(() => expect(readCommits).toHaveBeenCalledTimes(2))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(commitRows()).toHaveLength(3)
    expect(screen.getByText('bbbbbbb Change the app')).toBeTruthy()
  })

  test('"This session changed no files." is not said before the commits are read', async () => {
    readSession.mockResolvedValue({ source: 'checkout', changes: {}, merged: false })
    let answer: (commits: unknown) => void = () => {}
    readCommits.mockReturnValue(new Promise(resolve => (answer = resolve)) as never)
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(readSession).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.queryByText('This session changed no files.')).toBeNull()
    expect(await screen.findByText('Loading…')).toBeTruthy()
    answer([NEW])
    await waitFor(() => expect(screen.getByText('No changes left: this session’s commits undo each other.')).toBeTruthy())
  })

  test('the project’s own page reads and shows no commits', async () => {
    readProject.mockResolvedValue({ 'README.md': { status: 'modified', committed: false } })
    render(<ChangesPanel projectId="p1" context={context} />)
    await waitFor(() => expect(screen.getByText('Uncommitted changes in the project’s folder')).toBeTruthy())
    expect(readCommits).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Commits' })).toBeNull()
  })
})

// A changed file asked for from the chat (the row of a file at the end of a turn).
describe('ChangesPanel, a file asked for from the chat', () => {
  // Each ask is later than every one before it, across the tests too.
  let asks = 1000
  const ask = (path: string) => ({ path, at: ++asks })
  const pressed = () => within(list()).getAllByRole('button').filter(row => row.getAttribute('aria-pressed') === 'true').map(row => row.textContent)

  test('the file asked for is the one picked, not the first; a later click in the list stands; a new ask picks again', async () => {
    const first = ask('src/app.ts')
    const { rerender } = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={first} />)
    await waitFor(() => expect(row(/app\.ts/).getAttribute('aria-pressed')).toBe('true'))
    await waitFor(() => expect(readDiff).toHaveBeenCalledWith(expect.anything(), 'p1', 'src/app.ts', 'session-1', undefined, false))
    fireEvent.click(row(/new\.ts/))
    rerender(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={first} activity={1} />)
    expect(row(/new\.ts/).getAttribute('aria-pressed')).toBe('true')
    rerender(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={ask('src/app.ts')} activity={1} />)
    await waitFor(() => expect(row(/app\.ts/).getAttribute('aria-pressed')).toBe('true'))
  })

  test('an ask already taken is not taken again by a pane opened later', async () => {
    const taken = ask('src/new.ts')
    const first = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={taken} />)
    await waitFor(() => expect(row(/new\.ts/).getAttribute('aria-pressed')).toBe('true'))
    first.unmount()
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={taken} />)
    await waitFor(() => expect(row(/app\.ts/).getAttribute('aria-pressed')).toBe('true'))
  })

  test('with a commit picked, the ask goes back to "All changes" and picks the file there', async () => {
    const commit = { sha: 'b'.repeat(40), short: 'bbbbbbb', subject: 'Change the app', at: '2026-10-04T10:00:00.000Z' }
    readCommits.mockResolvedValue([commit])
    readCommit.mockResolvedValue({ 'src/app.ts': { status: 'modified', committed: true } })
    const { rerender } = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    fireEvent.click(await screen.findByRole('button', { name: /Change the app/ }))
    await waitFor(() => expect(screen.getByText('bbbbbbb Change the app')).toBeTruthy())
    rerender(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={ask('src/new.ts')} />)
    await waitFor(() => expect(screen.getByTitle(NOT_MERGED)).toBeTruthy())
    expect(pressed().some(text => text?.includes('new.ts'))).toBe(true)
  })

  test('a file asked for that the list does not hold leaves the first file picked', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={ask('gone.md')} />)
    await waitFor(() => expect(row(/app\.ts/).getAttribute('aria-pressed')).toBe('true'))
  })

  test('a file asked for by its whole path on disk is the listed file that path ends with', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={ask('/repo/.branches/agent-1/src/app.ts')} />)
    await waitFor(() => expect(row(/app\.ts/).getAttribute('aria-pressed')).toBe('true'))
  })

  test('the diffs are scrolled to the file asked for', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} reveal={ask('old.txt')} />)
    await waitFor(() => expect(scrolled.mock.contexts.at(-1)).toBe(screen.getByRole('region', { name: 'old.txt' })))
  })
})

describe('ChangesPanel, as Claude Code on the web draws it', () => {
  test('each file shows its lines added and removed, a count of none too: in the list, and at the end of its diff\'s bar', async () => {
    readSession.mockResolvedValue({ source: 'checkout', changes: { 'src/app.ts': { status: 'modified', committed: true, added: 3, removed: 0 } }, merged: false, from: 'main', to: 'agent-x' })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(row(/app\.ts/).textContent).toContain('app.ts+3 −0'))
    // Said in words, not as the signs a screen reader would spell out.
    expect(row(/app\.ts.*3 lines added, none removed/)).toBe(row(/app\.ts/))
    expect(within(screen.getByRole('region', { name: 'src/app.ts' })).getByRole('button', { expanded: true }).textContent).toBe('src/app.ts+3 −03 lines added, none removed')
  })

  test('each file says what git did to it in a letter, and the header the sum of every file\'s lines', async () => {
    readSession.mockResolvedValue({
      source: 'checkout',
      changes: { 'src/app.ts': { status: 'modified', committed: true, added: 3, removed: 2 }, 'src/new.ts': { status: 'added', committed: true, added: 4, removed: 0 } },
      merged: false,
      from: 'main',
      to: 'agent-x',
    })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(row(/app\.ts/).textContent).toContain('Mapp.ts+3 −2'))
    expect(row(/new\.ts/).textContent).toContain('Anew.ts+4 −0')
    expect(screen.getByTestId('pane-title').textContent).toContain('+7 −2')
  })

  test('a diff numbers its lines and says how many unchanged lines it leaves out; a click shows the whole file', async () => {
    readSession.mockResolvedValue({ source: 'checkout', changes: { 'src/app.ts': { status: 'modified', committed: true } }, merged: false })
    readDiff.mockResolvedValue({ path: 'src/app.ts', status: 'modified', patch: '@@ -10,2 +10,2 @@\n a = 1\n-b = 2\n+b = 3', added: 1, removed: 1, truncated: false, binary: false, lines: 30 })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(screen.getByText('9 unmodified lines')).toBeTruthy())
    const diff = screen.getByRole('region', { name: 'src/app.ts' })
    expect(diffLines(diff)).toContain('11+b = 3')
    expect(diffLines(diff)).toContain('11−b = 2')
    expect(screen.getByText('Show more lines')).toBeTruthy()
    fireEvent.click(screen.getByText('9 unmodified lines'))
    await waitFor(() => expect(readDiff).toHaveBeenCalledWith(expect.anything(), 'p1', 'src/app.ts', 'session-1', undefined, true))
  })

  test('a diff’s text is coloured by its file’s language, in the theme’s own hues', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    const diff = await screen.findByRole('region', { name: 'src/app.ts' })
    await waitFor(() => expect(diff.querySelector('[style*="--code-keyword"]')?.textContent).toBe('const'), { timeout: 5000 })
  })

  test('a file’s header folds its diff away; the ⋮ menu folds them all and shows them all again', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    const header = await within(await screen.findByRole('region', { name: 'old.txt' })).findByRole('button', { expanded: true })
    fireEvent.click(header)
    await waitFor(() => expect(header.getAttribute('aria-expanded')).toBe('false'))
    fireEvent.click(screen.getByLabelText('The pane’s settings'))
    fireEvent.click(await screen.findByText('Collapse all files'))
    const folded = (expanded: boolean) => screen.getAllByRole('button', { expanded }).filter(b => b.closest('[aria-label=Diffs]'))
    await waitFor(() => expect(folded(false)).toHaveLength(3))
    fireEvent.click(screen.getByLabelText('The pane’s settings'))
    fireEvent.click(await screen.findByText('Expand all files'))
    await waitFor(() => expect(folded(true)).toHaveLength(3))
  })

  test('the button in the header hides the list, and the diffs fill the pane', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await findRow(/old\.txt/)
    fireEvent.click(screen.getByLabelText('Hide the list of files'))
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Changed files' })).toBeNull())
    expect(screen.getByRole('region', { name: 'old.txt' })).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Show the list of files'))
    await findRow(/old\.txt/)
  })

  test('on a narrow pane the list is hidden; its button shows it in the diffs’ place, and a file picked there goes back to its diff', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly told: ResizeObserverCallback) {}
        observe() {
          this.told([{ contentRect: { width: 400 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        disconnect() {}
      },
    )
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await screen.findByRole('region', { name: 'old.txt' })
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Changed files' })).toBeNull())
    fireEvent.click(screen.getByLabelText('Show the list of files'))
    fireEvent.click(await findRow(/new\.ts/))
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Changed files' })).toBeNull())
    await waitFor(() => expect(scrolled.mock.contexts.at(-1)).toBe(screen.getByRole('region', { name: 'src/new.ts' })))
    // The branches keep their own line under the head, which keeps its name.
    expect(within(screen.getByTestId('pane-title')).getByRole('heading').textContent).toBe('Changes')
    expect(screen.getByTitle(NOT_MERGED)).toBeTruthy()
    vi.unstubAllGlobals()
  })

  test('with grouping off in the ⋮ menu, the list shows each file’s whole path', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await findRow(/old\.txt/)
    fireEvent.click(screen.getByLabelText('The pane’s settings'))
    fireEvent.click(await screen.findByText('Group files by folder'))
    await waitFor(() => expect(within(list()).getAllByRole('button').map(b => b.textContent)).toEqual(['Dold.txt', 'Msrc/app.ts', 'Asrc/new.ts']))
  })

  test('search finds a changed file and goes to its diff', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await findRow(/old\.txt/)
    fireEvent.click(screen.getByLabelText('Search changed files'))
    const box = await screen.findByPlaceholderText('Search changed files')
    fireEvent.change(box, { target: { value: 'new' } })
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
    expect(screen.getByPlaceholderText('Search changed files'), 'the Enter that composes a character').toBe(box)
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(row(/new\.ts/).getAttribute('aria-pressed')).toBe('true'))
  })

  test('"Show more lines" stands only while the file has lines under its last change', async () => {
    readSession.mockResolvedValue({ source: 'checkout', changes: { 'src/app.ts': { status: 'modified', committed: true } }, merged: false })
    readDiff.mockResolvedValue({ path: 'src/app.ts', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b', added: 1, removed: 1, truncated: false, binary: false, lines: 1 })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(screen.getByText('b')).toBeTruthy())
    expect(screen.queryByText('Show more lines')).toBeNull()
  })

  test('a binary, an empty, a cut, a missing and a failed diff each say so', async () => {
    readSession.mockResolvedValue({ source: 'checkout', changes: { 'a.bin': { status: 'modified', committed: true } }, merged: false })
    const say = async (diff: unknown, words: string) => {
      readDiff.mockImplementation(async () => (diff instanceof Error ? Promise.reject(diff) : diff) as never)
      render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
      await waitFor(() => expect(screen.getByText(words)).toBeTruthy())
      cleanup()
      forgetRemembered()
    }
    const base = { path: 'a.bin', status: 'modified', added: 0, removed: 0, truncated: false, binary: false }
    await say({ ...base, patch: '', binary: true }, 'Binary file, nothing to show.')
    await say({ ...base, status: 'untracked', patch: '' }, 'Empty file.')
    await say({ ...base, status: 'deleted', patch: '' }, 'Empty file.')
    await say({ ...base, patch: '', executable: true }, 'Made executable. No line changed.')
    await say({ ...base, patch: '', executable: false }, 'No longer executable. No line changed.')
    await say({ ...base, status: 'untracked', patch: '', repository: true }, 'This is a separate Git repository, so its files are not listed here.')
    await say({ ...base, patch: '@@ -1 +1 @@\n-a\n+b', truncated: true }, 'The diff is too long to show in full.')
    await say(null, 'No change to show.')
    await say(new Error('OpenAgent restarted'), 'Loading…')
  })

  test('a changed image is its picture before and after, side by side; a new one after only; an SVG its lines as well', async () => {
    readSession.mockResolvedValue({ source: 'checkout', changes: { 'shot.png': { status: 'modified', committed: true } }, merged: false })
    readDiff.mockResolvedValue({ path: 'shot.png', status: 'modified', patch: '', added: 0, removed: 0, truncated: false, binary: true, images: { before: 'data:image/png;base64,AA==', after: 'data:image/png;base64,AQ==' } })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    const pictures = within(await screen.findByRole('group', { name: 'Image' }))
    expect(pictures.getAllByRole('img').map(img => [img.getAttribute('alt'), img.getAttribute('src')])).toEqual([
      ['shot.png (before)', 'data:image/png;base64,AA=='],
      ['shot.png (after)', 'data:image/png;base64,AQ=='],
    ])
    expect(screen.queryByText('Binary file, nothing to show.')).toBeNull()
    cleanup()
    forgetRemembered()

    readSession.mockResolvedValue({ source: 'checkout', changes: { 'logo.svg': { status: 'untracked', committed: false } }, merged: false })
    readDiff.mockResolvedValue({ path: 'logo.svg', status: 'untracked', patch: '+<svg>\n+<rect/>\n+</svg>', added: 3, removed: 0, truncated: false, binary: false, images: { after: 'data:image/svg+xml;base64,AA==' } })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    const svg = within(await screen.findByRole('group', { name: 'Image' }))
    expect(svg.getAllByRole('img').map(img => img.getAttribute('alt'))).toEqual(['logo.svg (after)'])
    expect(svg.queryByText('Before')).toBeNull()
    await waitFor(() => expect(document.body.textContent).toContain('<rect/>'))
  })

  test('a file longer than a diff may be offers no whole view: it would be cut before the change', async () => {
    readSession.mockResolvedValue({ source: 'checkout', changes: { 'pnpm-lock.yaml': { status: 'modified', committed: true } }, merged: false })
    readDiff.mockResolvedValue({ path: 'pnpm-lock.yaml', status: 'modified', patch: '@@ -7000 +7000 @@\n-a\n+b', added: 1, removed: 1, truncated: false, binary: false, lines: 9000 })
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    const gap = await screen.findByText('6999 unmodified lines')
    expect((gap.closest('button') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText('Show more lines')).toBeNull()
  })

  test('a diff is read again when "Refresh" is pressed, not on a poll of its own', async () => {
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(readDiff).toHaveBeenCalledTimes(3))
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(readDiff).toHaveBeenCalledTimes(3)
    fireEvent.click(screen.getByLabelText('The pane’s settings'))
    fireEvent.click(await screen.findByText('Refresh'))
    await waitFor(() => expect(readDiff).toHaveBeenCalledTimes(6))
  })
})

describe('rowsOf', async () => {
  const { rowsOf } = await import('./DiffView.js')
  test('numbers each line by the new file, a removed one by the old, and counts the unchanged lines left out', () => {
    expect(rowsOf('@@ -3,3 +3,3 @@\n a\n-b\n+c\n d\n@@ -20 +20,2 @@\n e\n+f\n\\ No newline at end of file')).toEqual([
      { kind: 'gap', hidden: 2 },
      { kind: 'same', text: 'a', number: 3 },
      { kind: 'del', text: 'b', number: 4 },
      { kind: 'add', text: 'c', number: 4 },
      { kind: 'same', text: 'd', number: 5 },
      { kind: 'gap', hidden: 14 },
      { kind: 'same', text: 'e', number: 20 },
      { kind: 'add', text: 'f', number: 21 },
    ])
  })

  test('a new file’s lines, with no hunk header, are all added from line 1; a deleted file’s are all removed', () => {
    expect(rowsOf('+one\n+@@ two')).toEqual([
      { kind: 'add', text: 'one', number: 1 },
      { kind: 'add', text: '@@ two', number: 2 },
    ])
    expect(rowsOf('@@ -1,2 +0,0 @@\n-x\n-y')).toEqual([
      { kind: 'del', text: 'x', number: 1 },
      { kind: 'del', text: 'y', number: 2 },
    ])
  })})

describe('a diff heard rather than seen', async () => {
  const { DiffView } = await import('./DiffView.js')
  const show = (status: 'modified' | 'added', patch: string) => render(<DiffView diff={{ path: 'a.txt', status, patch, added: 1, removed: 1, binary: false, truncated: false }} wrap whole />)
  test('a changed line is an insertion or a deletion, which its colour alone said', () => {
    show('modified', '@@ -1,2 +1,2 @@\n same\n-old\n+new')
    expect(screen.getAllByRole('deletion').map(line => line.textContent)).toEqual(['old'])
    expect(screen.getAllByRole('insertion').map(line => line.textContent)).toEqual(['new'])
  })
  test('a new file is its lines', () => {
    show('added', '+one\n+two')
    expect(screen.queryAllByRole('insertion')).toEqual([])
  })
})

describe('ChangesPanel, diffs kept up to date', () => {
  test('the agent doing something reads the diffs again, though their counts did not change', async () => {
    const { rerender } = render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} activity={1} />)
    await waitFor(() => expect(readDiff).toHaveBeenCalledTimes(3))
    rerender(<ChangesPanel projectId="p1" sessionId="session-1" context={context} activity={2} />)
    await waitFor(() => expect(readDiff).toHaveBeenCalledTimes(6), { timeout: 2_000 })
  })
})

describe("a session's copies of other repositories", () => {
  test('with copies the pane\'s name is a menu of the repos, the project first; a copy picked is read in its own folder', async () => {
    readRepos.mockResolvedValue(['oa-newuser', 'recipe-box'])
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    const menu = await screen.findByRole('button', { name: 'Repository' })
    expect(menu.textContent).toBe('This project')
    expect(readSession).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1')
    await openMenu(menu)
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['This project', 'oa-newuser', 'recipe-box'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'recipe-box' }))
    await waitFor(() => expect(readSession).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1', 'recipe-box'))
    expect(readCommits).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1', 'recipe-box')
    expect(screen.getByRole('button', { name: 'Repository' }).textContent).toBe('recipe-box')
  })

  test('a tab opened on a copy shows that copy; with no copy the pane is named Changes', async () => {
    readRepos.mockResolvedValue(['oa-newuser'])
    render(<ChangesPanel projectId="p1" sessionId="session-1" repo="oa-newuser" context={context} />)
    await waitFor(() => expect(readSession).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1', 'oa-newuser'))
    cleanup()
    forgetRemembered()
    readRepos.mockResolvedValue([])
    render(<ChangesPanel projectId="p1" sessionId="session-1" context={context} />)
    await waitFor(() => expect(readRepos).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Repository' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Changes' })).toBeTruthy()
  })

  test('a session with no project shows its first copy, and its menu lists its copies alone', async () => {
    readRepos.mockResolvedValue(['oa-newuser', 'recipe-box'])
    render(<ChangesPanel projectId="session" sessionId="session-1" copiesOnly context={context} />)
    await waitFor(() => expect(readSession).toHaveBeenCalledWith(expect.anything(), 'session', 'session-1', 'oa-newuser'))
    await openMenu(screen.getByRole('button', { name: 'Repository' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['oa-newuser', 'recipe-box'])
  })
})
