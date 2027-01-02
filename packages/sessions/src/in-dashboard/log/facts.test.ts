import '../../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { sessionInfo, agentErrors } from './facts.js'
import type { SessionEvent } from '../../log/session-event.js'

test('sessionInfo merges the opening session with the latest agent-provider-session link (#431)', () => {
  const events: SessionEvent[] = [
    { kind: 'session', driver: 'claude', workspace: '/repo', fake: false },
    { kind: 'agent-provider-session', agentProviderSessionId: 'sess-1', agentProviderSessionLink: 'https://claude.ai/code/sess-1' },
  ]
  const info = sessionInfo(events)
  assert.equal(info?.agentProviderSessionId, 'sess-1')
  assert.equal(info?.agentProviderSessionLink, 'https://claude.ai/code/sess-1')
  assert.equal(sessionInfo([{ kind: 'log', message: 'x' }]), null)
})

test('sessionInfo keeps the workspace the session used, so a removed copy is still nameable (#1195)', () => {
  const events: SessionEvent[] = [
    { kind: 'session', driver: 'claude', workspace: '/repo/.openagent/worktrees/session-1', fake: false },
    { kind: 'agent-provider-session', agentProviderSessionId: 'sess-1' },
  ]
  // The later agent-provider-session must not drop it: the id arrives after the workspace, and it is the
  // pair together that reopens the session in a terminal.
  assert.equal(sessionInfo(events)?.workspace, '/repo/.openagent/worktrees/session-1')
  assert.equal(sessionInfo(events)?.agentProviderSessionId, 'sess-1')
})

test('agentErrors folds the errors the agent reported, oldest first (#1500)', () => {
  assert.deepEqual(agentErrors([]), [])
  const events: SessionEvent[] = [
    { kind: 'error', headline: 'gh is not signed in', detail: 'ran `gh auth status`' },
    { kind: 'branch', branch: 'agent-update-tickets' },
    { kind: 'error', headline: 'tickets/meta.json has no lastImportedAt' },
  ]
  assert.deepEqual(agentErrors(events), [
    { headline: 'gh is not signed in', detail: 'ran `gh auth status`' },
    { headline: 'tickets/meta.json has no lastImportedAt' },
  ])
})

test('agentErrors also counts the error lines the session\'s tool writes in the diary: first line the headline, the rest the detail', () => {
  const events: SessionEvent[] = [
    { kind: 'driver', event: { type: 'text', text: 'working' } },
    { kind: 'driver', event: { type: 'error', message: 'claude exited with code 1\nstderr: not signed in\n' } },
    { kind: 'error', headline: 'gh is not signed in' },
    { kind: 'driver', event: { type: 'error', message: 'rate limited' } },
  ]
  assert.deepEqual(agentErrors(events), [
    { headline: 'claude exited with code 1', detail: 'stderr: not signed in' },
    { headline: 'gh is not signed in' },
    { headline: 'rate limited' },
  ])
  // A notice is something the driver worked around, not an error.
  assert.deepEqual(agentErrors([{ kind: 'driver', event: { type: 'notice', message: 'retried' } }]), [])
})
