import { describe, expect, test, vi } from 'vitest'
import type { ModuleCallResult, UiActionAt } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import gitBranches from './index.js'

// git-branches' entries in the shell's places, as the module brings them.

const actions = gitBranches.hooks['ui.action'] ?? []
const action = <P extends 'chat.menu' | 'attention.fix'>(place: P, id: string) => actions.find(each => each.place === place && each.id === id) as UiActionAt<P>

describe("the session's menu: Remove session's folder", () => {
  const removing = (copy: { kept: boolean; sizeBytes?: number }) => {
    const call = vi.fn(async (_projectId: string, name: string): Promise<ModuleCallResult> => ({ ok: true, output: name === 'keptCopy' ? copy : { ok: true, said: 'Removed the session’s folder.' } }))
    return { host: fakeHost('@openagt/git-branches', { call }), call }
  }
  const on = { projectId: 'p1', sessionId: 'r1' }

  test('offered only for a session that kept its copy, its size on disk said beside it and in its hover', async () => {
    expect(await action('chat.menu', 'remove-folder').offer!(removing({ kept: false }).host, on)).toBeUndefined()
    expect(await action('chat.menu', 'remove-folder').offer!(removing({ kept: true, sizeBytes: 1_258_291 }).host, on)).toEqual({ note: '1.2 MB', title: 'The session’s folder takes 1.2 MB on disk' })
    expect(await action('chat.menu', 'remove-folder').offer!(removing({ kept: true }).host, on)).toEqual({})
  })

  test('a press asks the server part to remove it', async () => {
    const { host, call } = removing({ kept: true })
    expect(await action('chat.menu', 'remove-folder').run!(host, on)).toEqual({ ok: true, said: 'Removed the session’s folder.' })
    expect(call).toHaveBeenCalledWith('p1', 'removeCopy', { sessionId: 'r1' })
  })
})

test("the fix of a project's folder behind its remote is Pull, which brings the folder up; with no project there is none to pull", async () => {
  const call = vi.fn(async (): Promise<ModuleCallResult> => ({ ok: true, output: { ok: true } }))
  const host = fakeHost('@openagt/git-branches', { call })
  expect(await action('attention.fix', 'update-folder').run!(host, { projectId: 'p1' })).toEqual({ ok: true })
  expect(call).toHaveBeenCalledWith('p1', 'updateProjectFolder', {})
  expect(await action('attention.fix', 'update-folder').run!(host, {})).toEqual({ ok: false, error: 'No project to pull.' })
  expect([action('attention.fix', 'update-folder').label, action('attention.fix', 'update-folder').busyLabel]).toEqual(['Pull', 'Pulling…'])
})

test("the Auto menu's levels: Commit everywhere, Publish branch where the work can be pushed", () => {
  const levels = gitBranches.hooks['ui.option']?.filter(option => option.place === 'composer.auto') ?? []
  expect(levels.map(level => level.id)).toEqual(['commit', 'branch'])
  const branch = levels[1]!
  expect(branch.offered?.({ id: 'p1', name: 'shop', remote: 'github.com/me/shop' })).toBe(true)
  expect(branch.offered?.({ id: 'p1', name: 'shop' })).toBe(false)
  expect(branch.offered?.(undefined)).toBe(true)
})
