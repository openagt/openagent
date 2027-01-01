// `@openagt/sessions/testing`: a session for a plugin's tests, so what it does in one (`SessionPlugin`)
// is tested alone, a session as a list has it, and a project for a test that works on a real repository.
import { fakePlugins, memorySettings } from '@openagt/plugins/testing'
import type { Plugins } from '@openagt/plugins'
import type { LocalSessions } from './engine/host.js'
import type { SessionContext, SessionPlugin } from './plugin.js'
import type { SessionSummary } from './session-summary.js'

export { git, removeRepo, testRepo } from './engine/test-repo.js'

/** What a session hands a plugin: what is not given is empty, and the settings are kept in memory. */
export function fakeSession(given: Partial<SessionContext> = {}): SessionContext {
  return {
    id: 'session-1',
    prompt: '',
    options: {},
    agent: { id: 'claude-code' },
    repos: [],
    projects: [],
    context: [],
    env: {},
    facts: {},
    signal: new AbortController().signal,
    settings: memorySettings(),
    plugins: fakePlugins(),
    ...given,
  }
}

/** A session as a list has it, for a test: one that ended well, but for what `given` says of it. */
export function sessionSummary(given: Partial<SessionSummary> = {}): SessionSummary {
  return { id: 'session-1', status: 'done', startedAt: '2026-01-01T00:00:00.000Z', prompt: '', ...given }
}

/** This computer's sessions, for a test of what they are handed to: none here, what is said to one or written about it going nowhere, and a start refused, unless `given` says otherwise. */
export function fakeSessions(given: Partial<LocalSessions> = {}): LocalSessions {
  return {
    check: async () => ({ problems: [], warnings: [] }),
    start: async () => {
      throw new Error('no session starts in this test')
    },
    steer: async () => {},
    stop: async () => {},
    note: async () => {},
    delete: async () => {},
    deleteFolder: async () => {},
    record: async () => {},
    rename: async () => {},
    list: async () => [],
    async *events() {},
    log: async () => [],
    questions: async () => [],
    screen: async () => undefined,
    kept: async () => undefined,
    ...given,
  }
}

/** The modules a test hands a function, with {@link fakeSessions} of `given` for this computer's sessions (`sessionsOf`, `projectSessions`), and what `gives` says a module gives packages. */
export function pluginsWithSessions<Gives = unknown>(given: Partial<LocalSessions> = {}, gives?: NoInfer<Gives>): Plugins {
  return fakePlugins<SessionPlugin>({ ...gives, sessions: { open: () => fakeSessions(given) } })
}
