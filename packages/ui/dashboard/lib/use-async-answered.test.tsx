import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { forgetRemembered, useLoaded, usePolled } from './use-async.js'
import { rpc } from './rpc.js'

// A page's parts mount one after another as it loads, and each read under a key that another part
// had just been answered asked it again: the answer stands for a part that mounts a moment later
// beside one that shows it, unless the page changed something since that read was asked.

const settle = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  forgetRemembered()
})

test('a part that mounts a moment after another was answered under the same key shows that answer, and asks nothing', async () => {
  const load = vi.fn().mockResolvedValue(['p1'])
  renderHook(() => useLoaded(load, [], [], { remember: 'projects' }))
  await settle()
  await settle(500)
  const later = renderHook(() => usePolled(load, [], 30_000, [], { remember: 'projects' }))
  expect(later.result.current.value).toEqual(['p1'])
  expect(later.result.current.state).toBe('fresh')
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  // Its poll goes on all the same.
  await settle(30_000)
  expect(load).toHaveBeenCalledTimes(2)
})

test('one that mounts once the answer is older, or after the page changed something, asks again', async () => {
  const load = vi.fn().mockResolvedValue(['p1'])
  renderHook(() => useLoaded(load, [], [], { remember: 'projects' }))
  await settle()
  await settle(2_000)
  renderHook(() => useLoaded(load, [], [], { remember: 'projects' }))
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
  // A project added meanwhile: what was read before it is no answer for a part that mounts after.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ret: { ok: true } }))))
  await rpc<() => Promise<unknown>>('sendAddProject')()
  renderHook(() => useLoaded(load, [], [], { remember: 'projects' }))
  await settle()
  expect(load).toHaveBeenCalledTimes(3)
})

test('a part that opens with no other part showing the read asks it anew, however lately it was answered', async () => {
  const load = vi.fn().mockResolvedValue(['p1'])
  const first = renderHook(() => useLoaded(load, [], [], { remember: 'projects' }))
  await settle()
  first.unmount()
  const again = renderHook(() => useLoaded(load, [], [], { remember: 'projects' }))
  // What was read last is shown at once, and read again behind it.
  expect(again.result.current).toEqual(['p1'])
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
})

test('a read with no key of its own is asked by each part', async () => {
  const load = vi.fn().mockResolvedValue('x')
  renderHook(() => useLoaded(load, '', []))
  await settle()
  renderHook(() => useLoaded(load, '', []))
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
})
