import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import markdown from '@openagt/ui-renderer-markdown/dashboard'
import { computerRenders, fakeHost, mountedOf, renderWithHost } from '@openagt/ui/module/testing'

/** Render `ui` as the dashboard draws the module, in a host whose every service is a spy; the module's own reads are mocked, so the host's `read` never answers. */
// A Markdown file is drawn by the module that draws markdown, as the dashboard has it.
const WITH_MARKDOWN = mountedOf({ renders: computerRenders(markdown, '@openagt/ui-renderer-markdown') })
const render = (ui: Parameters<typeof renderWithHost>[0]) => renderWithHost(ui, fakeHost('@openagt/ui-pane-files'), WITH_MARKDOWN)

const readProject = vi.fn(async () => [] as unknown)
const readTree = vi.fn(async () => ({ source: 'checkout', files: [] }) as unknown)
const readContent = vi.fn(async (_host: unknown, _projectId: string, path: string) => ({ path, text: `the text of ${path}`, truncated: false, binary: false }) as unknown)
const readCopies = vi.fn(async () => ({ project: 'shop', copies: [] }) as unknown)
vi.mock('./reads.js', () => ({ readProject, readTree, readContent, readCopies }))

const { FilesPane } = await import('./FilesPane.js')
const { forgetOpenFiles } = await import('./open-files.js')

/** The Context with these files in it; toggling one calls `toggle`. */
const context = (files: string[] = [], toggle: (path: string) => void = () => {}) => ({ files: new Set(files), toggle })
/** A folder's clickable row. */
const folder = (name: string) => screen.getByText(name).closest('summary')!
/** The header's tabs: name, shown, preview or kept. */
const tabs = () => screen.queryAllByRole('tab').map(tab => [tab.textContent, tab.getAttribute('aria-selected'), tab.querySelector('.italic') ? 'preview' : 'kept'])
const files = ['src/app.ts', 'README.md']

beforeEach(() => {
  forgetRemembered() // what one test read would show at once in the next
  forgetOpenFiles()
  vi.clearAllMocks()
  readProject.mockResolvedValue(files)
  readTree.mockResolvedValue({ source: 'checkout', files })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Every pane measures 400px wide: too narrow for the tree beside the file. */
function narrowPanes() {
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
}

// The tree's own region, for queries that must not meet the header's tabs.
const treeOf = () => screen.getByLabelText('Filter files').closest('div.flex-col') as HTMLElement
const fileRow = (path: string) => within(treeOf()).getByTitle(path)

describe('the Files pane’s reads (#815)', () => {
  test('the project home reads the project checkout', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    await waitFor(() => expect(readProject).toHaveBeenCalledWith(expect.anything(), 'p1'))
    expect(readTree).not.toHaveBeenCalled()
  })

  test("a session's tree is the session's own, not the project's", async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['only-in-run.ts'] })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('only-in-run.ts')).toBeTruthy())
    expect(readTree).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1')
    expect(readProject).not.toHaveBeenCalled()
    expect(screen.queryByText('README.md')).toBeNull()
  })

  test('opened again for the same session, the tree is there at once, with no "Looking…" line, while it is read again', async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['notes.md'] })
    const first = render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('notes.md')).toBeTruthy())
    first.unmount()
    readTree.mockReturnValue(new Promise(() => {}) as never)
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    expect(document.querySelector('[aria-busy]')).toBeNull()
    expect(screen.getByText('notes.md')).toBeTruthy()
  })

  test('switching session re-reads, rather than keeping the previous one’s tree', async () => {
    const { rerender } = render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(readTree).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1'))
    rerender(<FilesPane projectId="p1" sessionId="session-2" context={context()} />)
    await waitFor(() => expect(readTree).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-2'))
  })

  test('no file is marked changed, and a session’s tree says where it was read from', async () => {
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('From the session’s folder')).toBeTruthy())
    expect(fileRow('README.md').textContent).toBe('README.md')
  })

  test('a finished session with no checkout is read from its branch, then its merge, and says which', async () => {
    readTree.mockResolvedValue({ source: 'branch', branch: 'agent-fix', files })
    const { rerender } = render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('From branch agent-fix')).toBeTruthy())
    readTree.mockResolvedValue({ source: 'merge', number: 42, files })
    rerender(<FilesPane projectId="p1" sessionId="session-2" context={context()} />)
    await waitFor(() => expect(screen.getByText('From the merge of #42')).toBeTruthy())
  })

  test('a session that changed nothing shows the project’s files, and says so in the caption', async () => {
    readTree.mockResolvedValue({ source: 'unchanged', files })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('This session changed no files')).toBeTruthy())
    expect(screen.getByText('README.md')).toBeTruthy()
    expect(screen.queryByText(/gone from this computer/)).toBeNull()
  })

  test('a session that is starting says so, and is read again within seconds until its checkout is there', async () => {
    readTree.mockResolvedValue({ source: 'pending' })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    expect(await screen.findByText('Loading…')).toBeTruthy()
    readTree.mockResolvedValue({ source: 'checkout', files: ['made-by-run.ts'] })
    // Well before the 8s poll: the starting session's own, sooner read.
    await waitFor(() => expect(screen.getByText('made-by-run.ts')).toBeTruthy(), { timeout: 3_000 })
  })

  test('a session starting here shows the project’s files, captioned so, until its checkout is there', async () => {
    readTree.mockResolvedValue({ source: 'starting', files })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('The project’s files, while the session starts')).toBeTruthy())
    expect(screen.getByText('README.md')).toBeTruthy()
    readTree.mockResolvedValue({ source: 'checkout', files: ['made-by-run.ts'] })
    await waitFor(() => expect(screen.getByText('made-by-run.ts')).toBeTruthy(), { timeout: 3_000 })
  })

  test('the agent doing something reads the tree again at once, not on the next poll', async () => {
    const { rerender } = render(<FilesPane projectId="p1" sessionId="session-1" activity={3} context={context()} />)
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    readTree.mockResolvedValue({ source: 'checkout', files: [...files, 'hello.txt'] })
    rerender(<FilesPane projectId="p1" sessionId="session-1" activity={4} context={context()} />)
    await waitFor(() => expect(screen.getByText('hello.txt')).toBeTruthy(), { timeout: 1_500 })
  })

  test('a session whose files are moving (pending after a tree) keeps showing the tree it had, never a blank', async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: [...files, 'hello.txt'] })
    const { rerender } = render(<FilesPane projectId="p1" sessionId="session-1" activity={1} context={context()} />)
    await waitFor(() => expect(screen.getByText('hello.txt')).toBeTruthy())
    readTree.mockResolvedValue({ source: 'pending' })
    rerender(<FilesPane projectId="p1" sessionId="session-1" activity={2} context={context()} />)
    await waitFor(() => expect(readTree.mock.calls.length).toBeGreaterThan(1))
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(screen.getByText('hello.txt')).toBeTruthy()
    expect(document.querySelector('[aria-busy]')).toBeNull()
  })

  test('a session whose files are gone says so, instead of showing the project’s own', async () => {
    readTree.mockResolvedValue({ source: 'gone' })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText(/Could not find this session’s files/)).toBeTruthy())
    expect(screen.queryByText('README.md')).toBeNull()
  })

  test('what a search finds shows at once, its folders open, and closed again once it is cleared; of very many files found, the folders alone', async () => {
    readProject.mockResolvedValue(['src/lib/deep.ts', 'src/app.ts', ...Array.from({ length: 400 }, (_, i) => `many/m${i}.txt`)])
    render(<FilesPane projectId="p1" context={context()} />)
    await screen.findByText('src')
    const search = (value: string) => fireEvent.change(screen.getByLabelText('Filter files'), { target: { value } })
    expect(screen.queryByText('deep.ts')).toBeNull()
    search('deep')
    expect(screen.getByText('deep.ts')).toBeTruthy()
    search('')
    expect(screen.queryByText('deep.ts')).toBeNull()
    search('many')
    expect(screen.getByText('many')).toBeTruthy()
    expect(screen.queryByText('m0.txt')).toBeNull()
  })

  test('Esc in the search is the field’s own: it does not stop the agent', async () => {
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    expect((await screen.findByLabelText('Filter files')).closest('[data-own-escape]')).toBeTruthy()
  })

  test('a folder’s contents are built only while it is open', async () => {
    // A repository's whole tree was ~18,000 page elements, closed folders included: the tab was
    // slow to open and every re-render of the page walked all of it.
    readProject.mockResolvedValue(['src/app.ts', 'src/lib/util.ts'])
    render(<FilesPane projectId="p1" context={context()} />)
    await waitFor(() => expect(folder('src')).toBeTruthy())
    expect(screen.queryByText('app.ts')).toBeNull()
    expect(screen.queryByText('lib')).toBeNull()
    fireEvent.click(folder('src'))
    await waitFor(() => expect(screen.getByText('app.ts')).toBeTruthy())
    expect(screen.queryByText('util.ts')).toBeNull()
    fireEvent.click(folder('src'))
    await waitFor(() => expect(screen.queryByText('app.ts')).toBeNull())
  })
})

describe('opening files, as Claude Code on the web does', () => {
  test('with no file open, the header says "Files" and the right side says where files appear', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    await screen.findByText('README.md')
    expect(within(screen.getByTestId('pane-title')).getByText('Files')).toBeTruthy()
    expect(screen.getByText('Open files appear here')).toBeTruthy()
    expect(within(screen.getByTestId('pane-actions')).getByLabelText('Search files')).toBeTruthy()
  })

  test('one click opens a file as a preview, in italics; the next click takes its place; a double click keeps it', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    await waitFor(() => expect(screen.getByText('the text of README.md')).toBeTruthy())
    expect(readContent).toHaveBeenCalledWith(expect.anything(), 'p1', 'README.md', undefined)
    expect(tabs()).toEqual([['README.md', 'true', 'preview']])
    expect(within(screen.getByTestId('pane-title')).queryByText('Files')).toBeNull()
    fireEvent.click(folder('src'))
    fireEvent.click(await within(treeOf()).findByTitle('src/app.ts'))
    await waitFor(() => expect(tabs()).toEqual([['app.ts', 'true', 'preview']]))
    fireEvent.doubleClick(fileRow('src/app.ts'))
    fireEvent.click(fileRow('README.md'))
    await waitFor(() => expect(tabs()).toEqual([['app.ts', 'false', 'kept'], ['README.md', 'true', 'preview']]))
  })

  test('a click no longer touches the Context', async () => {
    const toggle = vi.fn()
    render(<FilesPane projectId="p1" context={context([], toggle)} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    expect(toggle).not.toHaveBeenCalled()
  })

  test('a tab shows its file, and its cross closes it, the tab beside it shown then', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.doubleClick(await screen.findByTitle('README.md'))
    fireEvent.click(folder('src'))
    fireEvent.doubleClick(await within(treeOf()).findByTitle('src/app.ts'))
    await waitFor(() => expect(tabs()).toEqual([['README.md', 'false', 'kept'], ['app.ts', 'true', 'kept']]))
    fireEvent.click(within(screen.getAllByRole('tab')[0]!).getByTitle('README.md'))
    await waitFor(() => expect(screen.getByText('the text of README.md')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('Close README.md'))
    await waitFor(() => expect(tabs()).toEqual([['app.ts', 'true', 'kept']]))
    fireEvent.click(screen.getByLabelText('Close app.ts'))
    await waitFor(() => expect(screen.getByText('Open files appear here')).toBeTruthy())
  })

  test('a middle click on a tab closes it, as in a browser; another button does not', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.doubleClick(await screen.findByTitle('README.md'))
    await waitFor(() => expect(tabs()).toEqual([['README.md', 'true', 'kept']]))
    const middle = (type: string, button: number) => fireEvent(within(screen.getByRole('tab')).getByTitle('README.md'), new MouseEvent(type, { bubbles: true, cancelable: true, button }))
    middle('auxclick', 2)
    expect(tabs()).toHaveLength(1)
    // Answers false once its default, the page's own scrolling, is prevented.
    expect(middle('mousedown', 1)).toBe(false)
    middle('auxclick', 1)
    await waitFor(() => expect(screen.getByText('Open files appear here')).toBeTruthy())
  })

  test('the button in the header hides the tree, and the file fills the pane', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    // One name, pressed while the tree shows.
    const toggle = screen.getByRole('button', { name: 'File tree', pressed: true })
    fireEvent.click(toggle)
    await waitFor(() => expect(screen.queryByLabelText('Filter files')).toBeNull())
    expect(screen.getByText('the text of README.md')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'File tree', pressed: false }))
    await waitFor(() => expect(screen.getByLabelText('Filter files')).toBeTruthy())
  })

  test('a Markdown file is shown rendered, and a button shows its source', async () => {
    readContent.mockResolvedValue({ path: 'README.md', text: '# Hello\n\nSome **bold** words.', truncated: false, binary: false })
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    await waitFor(() => expect(screen.getByText('bold').tagName).toBe('STRONG'))
    expect(screen.queryByText('# Hello')).toBeNull()
    fireEvent.click(screen.getByLabelText('Show the source'))
    // The source, coloured as Markdown: its text is in pieces, and nothing is drawn bold.
    await waitFor(() => expect(document.querySelector('.font-mono')?.textContent).toContain('# Hello'))
    expect(document.querySelector('strong')).toBeNull()
    fireEvent.click(screen.getByLabelText('Show it rendered'))
    await waitFor(() => expect(screen.getByText('bold').tagName).toBe('STRONG'))
  })

  test("a Markdown file's link to a file of the project opens it, by its place beside the Markdown file", async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['docs/guide.md', 'docs/setup.md', 'docs/My Notes 100%.md', 'src/app.ts'] })
    readContent.mockImplementation(async (_host: unknown, _projectId: string, path: string) => ({ path, text: path === 'docs/guide.md' ? 'See [setup](setup.md) and [notes](My%20Notes%20100%25.md).' : `the text of ${path}`, truncated: false, binary: false }))
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    fireEvent.click(await screen.findByText('docs'))
    fireEvent.click(await screen.findByTitle('docs/guide.md'))
    fireEvent.click(await screen.findByRole('button', { name: 'setup' }))
    await waitFor(() => expect(tabs()).toEqual([['setup.md', 'true', 'preview']]))
    // A space in a link is written `%20`.
    fireEvent.click(await screen.findByTitle('docs/guide.md'))
    fireEvent.click(await screen.findByRole('button', { name: 'notes' }))
    await waitFor(() => expect(tabs()).toEqual([['My Notes 100%.md', 'true', 'preview']]))
  })

  test('a file asked for from the chat opens, found in the tree by the end of its whole path; each ask once', async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['index.html', 'src/index.html'] })
    const { rerender } = render(<FilesPane projectId="p1" sessionId="session-1" context={context()} show={{ path: '/home/user/project/src/index.html', at: 1 }} />)
    await waitFor(() => expect(tabs()).toEqual([['index.html', 'true', 'preview']]))
    expect(screen.getByRole('tab').querySelector('button')!.getAttribute('title')).toBe('src/index.html')
    fireEvent.click(screen.getByRole('button', { name: 'Close index.html' }))
    rerender(<FilesPane projectId="p1" sessionId="session-1" context={context()} show={{ path: '/home/user/project/src/index.html', at: 1 }} />)
    expect(tabs()).toEqual([])
    rerender(<FilesPane projectId="p1" sessionId="session-1" context={context()} show={{ path: '/elsewhere/README.md', at: 2 }} />)
    expect(tabs()).toEqual([])
  })

  test('a file asked for from the chat that the agent just made opens once the tree has it', async () => {
    const at = 2.5
    const { rerender } = render(<FilesPane projectId="p1" sessionId="session-1" context={context()} activity={1} show={{ path: '/w/src/new.ts', at }} />)
    await screen.findByText('README.md')
    expect(tabs()).toEqual([])
    readTree.mockResolvedValue({ source: 'checkout', files: [...files, 'src/new.ts'] })
    rerender(<FilesPane projectId="p1" sessionId="session-1" context={context()} activity={2} show={{ path: '/w/src/new.ts', at }} />)
    await waitFor(() => expect(tabs().map(([name]) => name)).toEqual(['new.ts']))
  })

  test('an ask already taken is not taken again by a pane opened later', async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['index.html'] })
    const taken = { path: '/home/user/project/index.html', at: 3 }
    const first = render(<FilesPane projectId="p1" sessionId="session-1" context={context()} show={taken} />)
    await waitFor(() => expect(tabs()).toEqual([['index.html', 'true', 'preview']]))
    fireEvent.click(screen.getByRole('button', { name: 'Close index.html' }))
    first.unmount()
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} show={taken} />)
    await waitFor(() => expect(within(treeOf()).getByTitle('index.html')).toBeTruthy())
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(tabs()).toEqual([])
  })

  test('a right click on a file attaches it to the Context, and a file in it is ticked', async () => {
    const toggle = vi.fn()
    const { rerender } = render(<FilesPane projectId="p1" context={context([], toggle)} />)
    fireEvent.contextMenu(await screen.findByTitle('README.md'))
    fireEvent.click(await screen.findByText('Attach as context'))
    expect(toggle).toHaveBeenCalledWith('README.md')
    rerender(<FilesPane projectId="p1" context={context(['README.md'], toggle)} />)
    expect(within(fileRow('README.md')).getByLabelText('Attached as context')).toBeTruthy()
    fireEvent.contextMenu(fileRow('README.md'))
    expect(await screen.findByText('Remove from context')).toBeTruthy()
  })

  test('the right-click menu copies a file’s path or its name', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<FilesPane projectId="p1" context={context()} />)
    await screen.findByText('src')
    fireEvent.click(folder('src'))
    fireEvent.contextMenu(await within(treeOf()).findByTitle('src/app.ts'))
    fireEvent.click(await screen.findByText('Copy'))
    fireEvent.click(await screen.findByText('Relative path'))
    expect(writeText).toHaveBeenCalledWith('src/app.ts')
    fireEvent.contextMenu(fileRow('src/app.ts'))
    fireEvent.click(await screen.findByText('Copy'))
    fireEvent.click(await screen.findByText('Filename'))
    expect(writeText).toHaveBeenCalledWith('app.ts')
  })

  test('search shows the tree, hidden or not, and puts the cursor in its filter', async () => {
    readContent.mockResolvedValue({ path: 'README.md', text: 'hello world', truncated: false, binary: false })
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    fireEvent.click(screen.getByRole('button', { name: 'File tree', pressed: true }))
    await waitFor(() => expect(screen.queryByLabelText('Filter files')).toBeNull())
    fireEvent.click(screen.getByLabelText('Search files'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Filter files')))
    expect(await screen.findByText('hello world')).toBeTruthy()
  })

  test('a narrow pane opened with no file open shows the tree; a file opened from it takes its place, and the button or search bring it back', async () => {
    readContent.mockResolvedValue({ path: 'README.md', text: 'hello world', truncated: false, binary: false })
    narrowPanes()
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    await screen.findByText('hello world')
    expect(screen.queryByLabelText('Filter files')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'File tree', pressed: false }))
    expect(screen.getByLabelText('Filter files')).toBeTruthy()
    expect(screen.queryByText('hello world')).toBeNull()
    fireEvent.click(screen.getAllByTitle('README.md').find(row => !row.closest('[role=tablist]'))!)
    await screen.findByText('hello world')
    // Search shows the tree there too, in the file's place.
    fireEvent.click(screen.getByLabelText('Search files'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Filter files')))
    expect(screen.queryByText('hello world')).toBeNull()
  })

  test('closing the last tab shows the tree, on a narrow pane and on a wide one with the tree hidden', async () => {
    readContent.mockResolvedValue({ path: 'README.md', text: 'hello world', truncated: false, binary: false })
    narrowPanes()
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    await screen.findByText('hello world')
    expect(screen.queryByLabelText('Filter files')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close README.md' }))
    expect(screen.getByLabelText('Filter files')).toBeTruthy()
    cleanup()
    vi.unstubAllGlobals()
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    fireEvent.click(screen.getByRole('button', { name: 'File tree', pressed: true }))
    await waitFor(() => expect(screen.queryByLabelText('Filter files')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Close README.md' }))
    expect(screen.getByLabelText('Filter files')).toBeTruthy()
  })

  test('with previews off in the ⋮ menu, one click keeps the file', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    await screen.findByText('README.md')
    fireEvent.click(screen.getByLabelText('The pane’s settings'))
    fireEvent.click(await screen.findByText('Preview tabs'))
    fireEvent.click(screen.getByTitle('README.md'))
    await waitFor(() => expect(tabs()).toEqual([['README.md', 'true', 'kept']]))
  })

  test('on a session’s page the session’s copy is read, and the file shows with its lines numbered', async () => {
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    await waitFor(() => expect(readContent).toHaveBeenCalledWith(expect.anything(), 'p1', 'README.md', 'session-1'))
    readContent.mockResolvedValue({ path: 'a.ts', text: 'const a = 1\nconst b = 2', truncated: false, binary: false })
    fireEvent.click(folder('src'))
    fireEvent.click(await within(treeOf()).findByTitle('src/app.ts'))
    await waitFor(() => expect(screen.getByText('const b = 2')).toBeTruthy())
    expect(screen.getByText('2')).toBeTruthy()
  })

  test('code is coloured by its language', async () => {
    readContent.mockResolvedValue({ path: 'src/app.ts', text: 'const a = 1', truncated: false, binary: false })
    render(<FilesPane projectId="p1" context={context()} />)
    await screen.findByText('src')
    fireEvent.click(folder('src'))
    fireEvent.click(await within(treeOf()).findByTitle('src/app.ts'))
    await waitFor(() => expect(document.querySelector('[style*="--code-keyword"]')?.textContent).toBe('const'), { timeout: 5000 })
  })

  test('nothing is read before a file is opened', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    await screen.findByText('README.md')
    expect(readContent).not.toHaveBeenCalled()
  })

  test('an empty, a binary, a cut and a missing file each say so, rendered Markdown too', async () => {
    const say = async (content: unknown, path: string, words: string) => {
      readContent.mockResolvedValue(content)
      render(<FilesPane projectId="p1" context={context()} />)
      fireEvent.click(await screen.findByTitle(path))
      await waitFor(() => expect(screen.getByText(words)).toBeTruthy())
      cleanup()
      forgetRemembered()
      forgetOpenFiles()
    }
    await say({ path: 'README.md', text: '', truncated: false, binary: false }, 'README.md', 'Empty file.')
    await say({ path: 'README.md', text: '', truncated: false, binary: true }, 'README.md', 'Binary file, nothing to show.')
    await say({ path: 'README.md', text: '# Long', truncated: true, binary: false }, 'README.md', 'The file is too long to show in full.')
    await say(null, 'README.md', 'Could not open this file. It may have been deleted or moved.')
    await say({ path: 'README.md', text: '', truncated: false, binary: false, repository: true }, 'README.md', 'This is a separate Git repository, so its files are not listed here.')
  })

  test('an image is its picture; an SVG its picture over its lines', async () => {
    readProject.mockResolvedValue(['shot.png'])
    readContent.mockResolvedValue({ path: 'shot.png', text: '', truncated: false, binary: true, image: 'data:image/png;base64,AA==' })
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('shot.png'))
    const picture = await screen.findByRole('img', { name: 'shot.png' })
    expect(picture.getAttribute('src')).toBe('data:image/png;base64,AA==')
    expect(screen.queryByText('Binary file, nothing to show.')).toBeNull()
    cleanup()
    forgetRemembered()
    forgetOpenFiles()
    readProject.mockResolvedValue(['logo.svg'])
    readContent.mockResolvedValue({ path: 'logo.svg', text: '<svg>\n<rect/>\n</svg>', truncated: false, binary: false, image: 'data:image/svg+xml;base64,AA==' })
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('logo.svg'))
    expect((await screen.findByRole('img', { name: 'logo.svg' })).getAttribute('src')).toBe('data:image/svg+xml;base64,AA==')
    expect(document.body.textContent).toContain('<rect/>')
  })

  test('a failed read is not an unhandled rejection: the file is still being read', async () => {
    readContent.mockRejectedValue(new Error('OpenAgent restarted'))
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.click(await screen.findByTitle('README.md'))
    await waitFor(() => expect(readContent).toHaveBeenCalled())
    expect(await screen.findByText('Loading…')).toBeTruthy()
  })

  test('a tab shown again shows its file at once, and a Markdown file shown as its source stays so', async () => {
    readContent.mockImplementation(async (_host: unknown, _projectId: string, path: string) => ({ path, text: path === 'README.md' ? '# Hello\n\nSome **bold** words.' : 'const a = 1', truncated: false, binary: false }))
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.doubleClick(await screen.findByTitle('README.md'))
    fireEvent.click(await screen.findByLabelText('Show the source'))
    fireEvent.click(folder('src'))
    fireEvent.doubleClick(await within(treeOf()).findByTitle('src/app.ts'))
    await waitFor(() => expect(screen.getByText('const a = 1')).toBeTruthy())
    readContent.mockReturnValue(new Promise(() => {}) as never)
    fireEvent.click(within(screen.getAllByRole('tab')[0]!).getByTitle('README.md'))
    expect(document.querySelector('[aria-busy]')).toBeNull()
    expect(screen.getByText('# Hello')).toBeTruthy()
  })

  test('closing the last tab while it is shown shows the one before it', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.doubleClick(await screen.findByTitle('README.md'))
    fireEvent.click(folder('src'))
    fireEvent.doubleClick(await within(treeOf()).findByTitle('src/app.ts'))
    fireEvent.click(screen.getByLabelText('Close app.ts'))
    await waitFor(() => expect(tabs()).toEqual([['README.md', 'true', 'kept']]))
  })

  test('each page has its own tabs', async () => {
    const { rerender } = render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    fireEvent.doubleClick(await screen.findByTitle('README.md'))
    await waitFor(() => expect(tabs()).toEqual([['README.md', 'true', 'kept']]))
    rerender(<FilesPane projectId="p1" sessionId="session-2" context={context()} />)
    await waitFor(() => expect(tabs()).toEqual([]))
    rerender(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(tabs()).toEqual([['README.md', 'true', 'kept']]))
  })

  test('Shift+F10 on a focused file opens its right-click menu', async () => {
    render(<FilesPane projectId="p1" context={context()} />)
    fireEvent.keyDown(await screen.findByTitle('README.md'), { key: 'F10', shiftKey: true })
    expect(await screen.findByText('Attach as context')).toBeTruthy()
  })
})

describe("a session's copies of other repositories", () => {
  test('one tree, a folder per repo, the project\'s named as its folder is; a copy\'s file is read in the copy', async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['README.md'] })
    readCopies.mockResolvedValue({ project: 'shop', copies: [{ name: 'site', files: ['index.html'] }] })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('site')).toBeTruthy())
    expect(screen.getByText('shop')).toBeTruthy()
    if (!screen.queryByText('index.html')) fireEvent.click(screen.getByText('site'))
    fireEvent.click(await screen.findByText('index.html'))
    await waitFor(() => expect(readContent).toHaveBeenCalledWith(expect.anything(), 'p1', 'index.html', 'session-1', 'site'))
  })

  test("the project's folder first, then the copies by name", async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['README.md'] })
    readCopies.mockResolvedValue({ project: 'test-project', copies: [{ name: 'oa-newuser', files: ['a.md'] }, { name: 'zebra', files: ['z.md'] }, { name: 'abc', files: ['b.md'] }] })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('zebra')).toBeTruthy())
    expect([...document.querySelectorAll('summary')].map(row => row.textContent)).toEqual(['test-project', 'abc', 'oa-newuser', 'zebra'])
  })

  test('a session with no project has its copies\' folders alone, and no tree of a project is read', async () => {
    readCopies.mockResolvedValue({ project: 'openagent-sessions', copies: [{ name: 'site', files: ['index.html'] }] })
    render(<FilesPane projectId="session" sessionId="session-1" copiesOnly context={context()} />)
    await waitFor(() => expect(screen.getByText('site')).toBeTruthy())
    expect(screen.queryByText('openagent-sessions')).toBeNull()
    expect(readTree).not.toHaveBeenCalled()
  })
})

describe("a session's scratch folder", () => {
  test('Scratch is a folder of its own under the repos’, with the disk it takes; its file is read in it', async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['README.md'] })
    readCopies.mockResolvedValue({ project: 'shop', copies: [{ name: 'site', files: ['index.html'] }], scratch: { files: ['shots/home.png', 'notes.txt'], bytes: 3 * 1024 * 1024 } })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('Scratch')).toBeTruthy())
    expect([...document.querySelectorAll('summary')].map(row => row.firstElementChild?.nextElementSibling?.textContent)).toEqual(['shop', 'site', 'Scratch'])
    expect(folder('Scratch').textContent).toContain('3 MB')
    fireEvent.click(folder('Scratch'))
    fireEvent.click(await screen.findByText('notes.txt'))
    await waitFor(() => expect(readContent).toHaveBeenCalledWith(expect.anything(), 'p1', 'notes.txt', 'session-1', 'tmp'))
  })

  test('a session with no copy has its own files in its project’s folder, then Scratch; one with neither is a plain tree', async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['README.md'] })
    readCopies.mockResolvedValue({ project: 'shop', copies: [], scratch: { files: ['a.log'] } })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} />)
    await waitFor(() => expect(screen.getByText('Scratch')).toBeTruthy())
    expect(screen.getByText('shop')).toBeTruthy()
    cleanup()
    forgetRemembered()
    readCopies.mockResolvedValue({ project: 'shop', copies: [] })
    render(<FilesPane projectId="p1" sessionId="session-2" context={context()} />)
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    expect(screen.queryByText('Scratch')).toBeNull()
    expect(screen.queryByText('shop')).toBeNull()
  })

  test('a session with no project and no copy shows its scratch folder', async () => {
    readCopies.mockResolvedValue({ project: 'openagent-sessions', copies: [], scratch: { files: ['a.log'], bytes: 4096 } })
    render(<FilesPane projectId="session" sessionId="session-1" copiesOnly context={context()} />)
    await waitFor(() => expect(screen.getByText('Scratch')).toBeTruthy())
    expect(screen.queryByText('This session has no repo.')).toBeNull()
  })

  test('a file of the scratch folder asked for from the chat by its whole path opens', async () => {
    readTree.mockResolvedValue({ source: 'checkout', files: ['README.md'] })
    readCopies.mockResolvedValue({ project: 'shop', copies: [], scratch: { files: ['shots/home.png'] } })
    render(<FilesPane projectId="p1" sessionId="session-1" context={context()} show={{ path: '/home/me/.openagent-sessions/session-1/tmp/shots/home.png', at: Date.now() + 1_000_000 }} />)
    await waitFor(() => expect(tabs()).toEqual([['home.png', 'true', 'preview']]))
  })
})
