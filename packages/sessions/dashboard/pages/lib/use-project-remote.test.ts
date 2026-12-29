import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { forgetRemembered } from '../../../../ui/dashboard/lib/use-async.js'
import { useProjectRemote } from './use-project-remote.js'

const remote = vi.hoisted(() => vi.fn())
vi.mock('../../parts/server.js', () => ({ projectSessions: { remote } }))

afterEach(() => {
  cleanup()
  forgetRemembered()
  remote.mockReset()
})

describe('useProjectRemote', () => {
  test("another project's answer is never shown for this one", async () => {
    remote.mockResolvedValueOnce({ remote: true, address: 'github.com/me/shop' })
    const { result, rerender } = renderHook(({ id }) => useProjectRemote(id), { initialProps: { id: 'p1' } })
    await waitFor(() => expect(result.current).not.toBeNull())
    remote.mockReturnValueOnce(new Promise(() => {}))
    rerender({ id: 'p2' })
    expect(result.current).toBeNull()
  })
})
