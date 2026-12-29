// `@openagt/sessions/testing`: a session for a plugin's tests, so what it does in one (`SessionPlugin`)
// is tested alone, a session as a list has it, and a project for a test that works on a real repository.
import { memorySettings } from '@openagt/plugins/testing'
import type { RunContext } from './plugin.js'
import type { RunSummary } from './run-summary.js'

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

/** A run as a list has it, for a test: one that ended well, but for what `given` says of it. */
export function runSummary(given: Partial<RunSummary> = {}): RunSummary {
  return { id: 'run-1', status: 'done', startedAt: '2026-01-01T00:00:00.000Z', prompt: '', ...given }
}
