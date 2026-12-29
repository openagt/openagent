// `@openagt/sessions/testing`: a session for a plugin's tests, so what it does in one (`SessionPlugin`)
// is tested alone, and a project for a test that works on a real repository.
import { memorySettings } from '@openagt/hooks/testing'
import type { RunContext } from './plugin.js'

export { git, removeRepo, testRepo } from './engine/test-repo.js'

/** What a session hands a plugin: what is not given is empty, and the settings are kept in memory. */
export function fakeRun(given: Partial<RunContext> = {}): RunContext {
  return {
    id: 'run-1',
    prompt: '',
    options: {},
    context: [],
    env: {},
    facts: {},
    signal: new AbortController().signal,
    settings: memorySettings(),
    ...given,
  }
}
