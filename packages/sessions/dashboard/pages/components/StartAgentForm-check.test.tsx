import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { forgetRemembered } from '../../../../ui/dashboard/lib/use-async.js'
import { tellPluginsSwitched } from '../../../../ui/dashboard/lib/plugins-switched.js'

// The host's check of a run's start is asked again once what the modules said would stop the run
// is fixed; not as the modules' word first comes in, which only finds what stops it (it was asked
// twice on every load of the launcher), nor before what the session starts with is read.

const onStartCheck = vi.hoisted(() => vi.fn(async () => null))
vi.mock('../../../../ui/dashboard/rpc/projects.js', () => ({ onCommands: vi.fn(async () => ({ commands: [], gitHost: true })), onStartCheck, onProjects: vi.fn(async () => []), onRunHosts: vi.fn(async () => []), onWorksIn: vi.fn(async () => ({ place: 'branch' })) }))
vi.mock('../../../../ui/dashboard/lib/preferences.js', () => ({ usePreferences: () => ({}), usePreferencesLoaded: () => true, updatePreferences: vi.fn() }))
const onSessionDefaults = vi.hoisted(() => vi.fn(async (): Promise<object> => ({})))
vi.mock('../../../../ui/dashboard/rpc/defaults.js', () => ({ onSessionDefaults }))
const onAttention = vi.hoisted(() => vi.fn())
vi.mock('../../../../ui/dashboard/rpc/attention.js', () => ({ onAttention }))
vi.mock('./Composer.js', async () => {
  const { forwardRef } = await import('react')
  return { Composer: forwardRef(() => null) }
})

const { StartAgentForm } = await import('./StartAgentForm.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const noop = () => {}
const props = { projectId: 'p1', files: [], context: new Set<string>(), addContext: noop, removeContext: noop, toggleContext: noop, onPickProject: noop }
const loggedOut = { module: '@openagt/sessions', kind: 'setup', scope: 'run', id: 'agent:claude-code', words: 'Claude Code is not logged in' }

test('the check is asked once as the launcher opens, though the modules then say what stops the run; and again once that is fixed', async () => {
  onAttention.mockResolvedValue({ items: [loggedOut], whole: true })
  let read = () => {}
  onSessionDefaults.mockImplementation(() => new Promise(resolve => (read = () => resolve({ 'agent-driver': { driver: 'codex' } }))))
  render(<StartAgentForm {...props} />)
  await waitFor(() => expect(onAttention).toHaveBeenCalledWith('p1', {}))
  await act(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(onStartCheck).not.toHaveBeenCalled()
  read()
  await waitFor(() => expect(onStartCheck).toHaveBeenCalled())
  await act(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(onStartCheck).toHaveBeenCalledTimes(1)
  // Logged in: the modules no longer say it.
  onAttention.mockResolvedValue({ items: [], whole: true })
  act(() => tellPluginsSwitched())
  await waitFor(() => expect(onStartCheck).toHaveBeenCalledTimes(2))
})
