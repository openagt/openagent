import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { UiMenuEntry } from '@openagt/ui/module'
import { SESSIONS_ID } from '../../../../ui/src/project-address.js'
import { forgetRemembered } from '../../../../ui/dashboard/lib/use-async.js'
import { ModulesContext, mountedOf, type MountedOption } from '../../../../ui/dashboard/lib/use-modules.js'
import { useMenuEntries } from './use-menu-entries.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const entry = (label: string): UiMenuEntry => ({ id: label, label, text: `${label} ` })
const labels = (list: readonly UiMenuEntry[]) => list.map(({ label }) => label)

test('the box offers what every module on in its project lists; one whose read fails keeps what it listed last, and the others move on', async () => {
  const skills = vi.fn(async () => [entry('/plan')])
  const prompts = vi.fn(async () => [entry('My sweep')])
  const of = (id: string, list: () => Promise<UiMenuEntry[]>, more: Partial<MountedOption<'composer.menu'>> = {}): MountedOption<'composer.menu'> => ({ place: 'composer.menu', id, list, package: `@x/${id}`, projects: ['p1'], ...more })
  const options = [of('skills', skills), of('prompts', prompts, { sessions: true, remove: async () => ({ ok: true }) })]
  const wrapper = ({ children }: { children: ReactNode }) => <ModulesContext.Provider value={mountedOf({ options: { 'composer.menu': options } })}>{children}</ModulesContext.Provider>
  const { result, rerender } = renderHook(({ projectId }: { projectId: string | null }) => useMenuEntries(projectId), { wrapper, initialProps: { projectId: 'p1' as string | null } })
  await waitFor(() => expect(labels(result.current.list)).toEqual(['/plan', 'My sweep']))
  expect(result.current.list.map(({ removable }) => removable)).toEqual([undefined, true])

  skills.mockRejectedValue(new Error('no answer'))
  prompts.mockResolvedValue([entry('My sweep'), entry('Review')])
  act(() => result.current.reload())
  await waitFor(() => expect(labels(result.current.list)).toEqual(['/plan', 'My sweep', 'Review']))

  // A session with no project: the modules on there. No box: nothing.
  rerender({ projectId: SESSIONS_ID })
  await waitFor(() => expect(labels(result.current.list)).toEqual(['My sweep', 'Review']))
  rerender({ projectId: null })
  expect(result.current.list).toEqual([])
})
