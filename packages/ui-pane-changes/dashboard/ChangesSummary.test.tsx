import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'

/** Render `ui` as the dashboard draws the module, in a host whose every service is a spy; the module's own reads are mocked, so the host's `read` never answers. */
const render = (ui: Parameters<typeof renderWithHost>[0]) => renderWithHost(ui, fakeHost('@openagt/ui-pane-changes'))

const readCounts = vi.fn(async () => [] as unknown)
vi.mock('./reads.js', () => ({ readCounts }))

const { ChangesSummary, forgetLastCounts } = await import('./ChangesSummary.js')

const CHANGES = [
  { path: 'src/a.ts', status: 'modified', added: 3, removed: 1, binary: false },
  { path: 'src/new.ts', status: 'untracked', added: 10, removed: 0, binary: false },
]

beforeEach(() => {
  readCounts.mockClear()
  readCounts.mockResolvedValue(CHANGES)
})
afterEach(() => {
  cleanup()
  forgetLastCounts()
})

describe('a working session’s changes (#817)', () => {
  test('the bar counts the files and lines the session changed, read from its own checkout, and names no file (#1023)', async () => {
    render(<ChangesSummary projectId="p1" sessionId="session-1" working />)
    await waitFor(() => expect(readCounts).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-1'))
    // 3 + 10 added, 1 removed, across two files.
    await waitFor(() => expect(screen.getByText('2 files')).toBeTruthy())
    expect(screen.getByText('+13')).toBeTruthy()
    expect(screen.queryByText(/a\.ts/)).toBeNull()
    expect(readCounts).toHaveBeenCalledTimes(1)
  })

  test('a session that changed nothing shows no count', async () => {
    readCounts.mockResolvedValue([])
    const { container } = render(<ChangesSummary projectId="p1" sessionId="session-1" working />)
    await waitFor(() => expect(readCounts).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })

  test('a session that stops keeps the count it ended with and reads no more (#1030)', async () => {
    const { rerender } = render(<ChangesSummary projectId="p1" sessionId="session-1" working />)
    await waitFor(() => expect(screen.getByText('2 files')).toBeTruthy())
    readCounts.mockClear()
    rerender(<ChangesSummary projectId="p1" sessionId="session-1" working={false} />)
    expect(screen.getByText('2 files')).toBeTruthy()
    expect(readCounts).not.toHaveBeenCalled()
  })

  test('one session’s count never shows as another’s: the page swaps sessions in place', async () => {
    const { rerender, container } = render(<ChangesSummary projectId="p1" sessionId="session-1" working />)
    await waitFor(() => expect(screen.getByText('2 files')).toBeTruthy())
    rerender(<ChangesSummary projectId="p1" sessionId="session-2" working={false} />)
    expect(container.textContent).toBe('')
  })

  test('going back to a working session shows its count at once, with the rest of its page, while it is read again', async () => {
    const { rerender } = render(<ChangesSummary projectId="p1" sessionId="session-1" working />)
    await waitFor(() => expect(screen.getByText('2 files')).toBeTruthy())
    readCounts.mockResolvedValue([])
    rerender(<ChangesSummary projectId="p1" sessionId="session-2" working />)
    await waitFor(() => expect(readCounts).toHaveBeenCalledWith(expect.anything(), 'p1', 'session-2'))
    // The read of session 1 is out: its count is there in the frame that shows it, not when the read answers.
    readCounts.mockReturnValue(new Promise(() => {}))
    rerender(<ChangesSummary projectId="p1" sessionId="session-1" working />)
    expect(screen.getByText('2 files')).toBeTruthy()
    expect(screen.getByText('+13')).toBeTruthy()
  })

  test('a session never seen working reads nothing: its checkout may be gone', async () => {
    const { container } = render(<ChangesSummary projectId="p1" sessionId="session-1" working={false} />)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(readCounts).not.toHaveBeenCalled()
    expect(container.textContent).toBe('')
  })

  test('a failed read leaves the bar silent instead of throwing', async () => {
    readCounts.mockRejectedValue(new Error('OpenAgent restarted'))
    const { container } = render(<ChangesSummary projectId="p1" sessionId="session-1" working />)
    await waitFor(() => expect(readCounts).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })
})
