import { beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { SESSIONS_ID } from '../../../../ui/src/project-address.js'

const onProjectFiles = vi.hoisted(() => vi.fn(async (projectId: string, agentId?: string) => [`${projectId}/${agentId ?? 'checkout'}.md`]))
vi.mock('../../../../ui/dashboard/rpc/reads.js', async original => ({ ...(await original<object>()), onProjectFiles }))

const { useContextFiles } = await import('./use-context-files.js')

beforeEach(() => onProjectFiles.mockClear())

const shown = (first: { projectId: string; agentId: string | null; asked?: number }) =>
  renderHook(({ projectId, agentId, asked }: { projectId: string; agentId: string | null; asked?: number }) => useContextFiles(projectId, agentId, asked), { initialProps: first })

test('the files are the project’s, a session’s its worktree’s, and with no project none are read', async () => {
  const { result, rerender } = shown({ projectId: 'app', agentId: null })
  await waitFor(() => expect(result.current.files).toEqual(['app/checkout.md']))
  rerender({ projectId: 'app', agentId: 'r1' })
  await waitFor(() => expect(result.current.files).toEqual(['app/r1.md']))
  onProjectFiles.mockClear()
  rerender({ projectId: SESSIONS_ID, agentId: null })
  await waitFor(() => expect(result.current.files).toEqual([]))
  expect(onProjectFiles).not.toHaveBeenCalled()
})

test('the picked Context goes when another project or session is shown, and when a new session is asked for on the page already there', () => {
  const { result, rerender } = shown({ projectId: 'app', agentId: null, asked: 0 })
  const picked = () => [...result.current.contextSet.context]
  const pick = () => act(() => result.current.contextSet.add('README.md'))
  pick()
  rerender({ projectId: 'app', agentId: null, asked: 0 })
  expect(picked()).toEqual(['README.md'])
  for (const next of [{ projectId: 'app', agentId: null, asked: 1 }, { projectId: 'app', agentId: 'r1', asked: 1 }, { projectId: 'site', agentId: 'r1', asked: 1 }]) {
    rerender(next)
    expect(picked()).toEqual([])
    pick()
    expect(picked()).toEqual(['README.md'])
  }
})
