import { beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { SESSIONS_ID } from '../../../../ui/src/project-address.js'

const files = vi.hoisted(() => vi.fn(async (projectId: string, { sessionId }: { sessionId?: string }) => [`${projectId}/${sessionId ?? 'checkout'}.md`]))
vi.mock('../../parts/server.js', () => ({ projectSessions: { files } }))

const { useContextFiles } = await import('./use-context-files.js')

beforeEach(() => void files.mockClear())

const shown = (first: { projectId: string; sessionId: string | null; asked?: number }) =>
  renderHook(({ projectId, sessionId, asked }: { projectId: string; sessionId: string | null; asked?: number }) => useContextFiles(projectId, sessionId, asked), { initialProps: first })

test('the files are the project’s, a session’s its worktree’s, and with no project none are read', async () => {
  const { result, rerender } = shown({ projectId: 'app', sessionId: null })
  await waitFor(() => expect(result.current.files).toEqual(['app/checkout.md']))
  rerender({ projectId: 'app', sessionId: 'r1' })
  await waitFor(() => expect(result.current.files).toEqual(['app/r1.md']))
  files.mockClear()
  rerender({ projectId: SESSIONS_ID, sessionId: null })
  await waitFor(() => expect(result.current.files).toEqual([]))
  expect(files).not.toHaveBeenCalled()
})

test('the picked Context goes when another project or session is shown, and when a new session is asked for on the page already there', () => {
  const { result, rerender } = shown({ projectId: 'app', sessionId: null, asked: 0 })
  const picked = () => [...result.current.contextSet.context]
  const pick = () => act(() => result.current.contextSet.add('README.md'))
  pick()
  rerender({ projectId: 'app', sessionId: null, asked: 0 })
  expect(picked()).toEqual(['README.md'])
  for (const next of [{ projectId: 'app', sessionId: null, asked: 1 }, { projectId: 'app', sessionId: 'r1', asked: 1 }, { projectId: 'site', sessionId: 'r1', asked: 1 }]) {
    rerender(next)
    expect(picked()).toEqual([])
    pick()
    expect(picked()).toEqual(['README.md'])
  }
})
