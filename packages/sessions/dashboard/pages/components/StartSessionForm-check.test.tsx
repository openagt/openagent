import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { forgetRemembered } from '../../../../ui/dashboard/lib/use-async.js'
import { tellPluginsSwitched } from '../../../../ui/dashboard/lib/plugins-switched.js'

// The host's check of a session's start is asked again once what the modules said would stop the session
// is fixed; not as the modules' word first comes in, which only finds what stops it (it was asked
// twice on every load of the launcher), nor before what the session starts with is read.

const startCheck = vi.hoisted(() => vi.fn(async () => null))
const profileDefaults = vi.hoisted(() => vi.fn(async (): Promise<object> => ({})))
vi.mock('../../parts/server.js', () => ({ sessionsServer: { profileDefaults }, projectSessions: { remote: vi.fn(async () => ({ remote: true })), startCheck, worksIn: vi.fn(async () => ({ place: 'branch' })) } }))
vi.mock('../../../../ui/dashboard/rpc/projects.js', () => ({ onProjects: vi.fn(async () => []) }))
vi.mock('../../../../ui/dashboard/lib/preferences.js', () => ({ usePreferences: () => ({}), usePreferencesLoaded: () => true, updatePreferences: vi.fn() }))
const onAttention = vi.hoisted(() => vi.fn())
vi.mock('../../../../ui/dashboard/rpc/attention.js', () => ({ onAttention }))
vi.mock('./Composer.js', async () => {
  const { forwardRef } = await import('react')
  return { Composer: forwardRef(() => null) }
})

const { StartSessionForm } = await import('./StartSessionForm.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const noop = () => {}
const props = { projectId: 'p1', files: [], context: new Set<string>(), addContext: noop, removeContext: noop, toggleContext: noop, onPickProject: noop }
const signedOut = { module: '@openagt/sessions', kind: 'setup', scope: 'session', id: 'agent:claude-code', words: 'Claude Code is not signed in' }

test('the check is asked once as the launcher opens, though the modules then say what stops the session; and again once that is fixed', async () => {
  onAttention.mockResolvedValue({ items: [signedOut], whole: true })
  let read = () => {}
  profileDefaults.mockImplementation(() => new Promise(resolve => (read = () => resolve({ 'agent-driver': { driver: 'codex' } }))))
  render(<StartSessionForm {...props} />)
  await waitFor(() => expect(onAttention).toHaveBeenCalledWith('p1', {}))
  await act(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(startCheck).not.toHaveBeenCalled()
  read()
  await waitFor(() => expect(startCheck).toHaveBeenCalled())
  await act(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(startCheck).toHaveBeenCalledTimes(1)
  // Logged in: the modules no longer say it.
  onAttention.mockResolvedValue({ items: [], whole: true })
  act(() => tellPluginsSwitched())
  await waitFor(() => expect(startCheck).toHaveBeenCalledTimes(2))
})
