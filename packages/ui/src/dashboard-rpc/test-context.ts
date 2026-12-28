import { setDashboardContext, type DashboardContext } from './context.js'
import { registryPreferencesStore } from '../registry.js'
import type { DashboardOptions } from '../dashboard/server.js'
import { handDownTestDistribution } from '../test-distribution.js'
import { noSessions } from '../test-sessions.js'

handDownTestDistribution()

/**
 * What the dashboard host wires (D3), as a test would have it: every capability present, the one
 * that takes a folder refusing, and the reads answering empty. There is one host and it wires every
 * capability, so an RPC reads its context as simply there — a missing field is a wiring bug, and
 * it throws. That makes this the one place a test says what the host would have wired, with only
 * the parts it cares about overridden.
 */
export function testDashboardContext(over: Partial<DashboardContext> = {}): DashboardContext {
  return {
    startedIn: () => ({ ok: false, error: 'not wired in this test' }),
    sessions: noSessions,
    preferences: registryPreferencesStore(),
    openAgentUpdate: null,
    projectState: async () => ({ errors: [], notes: [] }),
    ...over,
  }
}

/**
 * The same wiring as {@link testDashboardContext}, as {@link startDashboard} takes it, on an
 * ephemeral port: a test asserting one route still stands up the same server the product does.
 */
export function testDashboardOptions(over: Partial<DashboardOptions> = {}): DashboardOptions {
  return { port: 0, context: testDashboardContext(), ...over }
}

/**
 * Wire the dashboard's capabilities for a test that calls an RPC directly.
 *
 * It sticks until the next call, where Telefunc's request context used to evaporate at the next
 * macrotask (F3) — so a test no longer has to call this immediately before the RPC under test.
 */
export function provideTestContext(over: Partial<DashboardContext> = {}): void {
  setDashboardContext(testDashboardContext(over))
}
