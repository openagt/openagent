import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionWithRequests } from '@openagt/sessions'
import { type GitHostFor, sessionRequestsOpen } from './pulls.js'
import type { Request } from './requests.js'

// A request a session just opened is on its record, and its page reads it by its branch at once:
// "Waiting on human" says it then too, not once the project's listing of open requests has it.

const NOW = Date.parse('2026-12-04T03:00:00Z')

function request(number: number, branch: string, state: Request['state'] = 'open'): Request {
  return { number, url: `https://github.com/acme/tickets/pull/${number}`, state, title: `PR ${number}`, draft: false, branch, head: 'abc', createdAt: '2026-12-04T02:59:00Z' }
}

function session(id: string, number: number, more: Partial<SessionWithRequests> = {}): SessionWithRequests {
  return { id, status: 'done', endedAt: '2026-12-04T02:59:30Z', branch: `agent-${id}`, pr: { number, url: `https://github.com/acme/tickets/pull/${number}` }, ...more }
}

function scripted(byBranch: Record<string, Request[]>): { gitHost: GitHostFor; asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    gitHost: async () => ({
      requests: async query => {
        asked.push(query.branch ?? '')
        return { ok: true, requests: byBranch[query.branch ?? ''] ?? [] }
      },
    }),
  }
}

test("a session's request the listing does not have yet is read by its branch and said open; one the listing has, or an old session's, is not read", async () => {
  const cwd = '/w/tickets-a'
  const { gitHost, asked } = scripted({ 'agent-r1': [request(901, 'agent-r1')], 'agent-r3': [request(903, 'agent-r3')] })
  const listed = [{ number: 902, title: 'PR 902', url: 'https://github.com/acme/tickets/pull/902', isDraft: false }]
  const sessions = [session('r1', 901), session('r2', 902), session('r3', 903, { endedAt: '2026-12-03T00:00:00Z' })]
  const opened = await sessionRequestsOpen(cwd, sessions, listed, gitHost, NOW)
  assert.deepEqual(opened.map(pr => [pr.number, pr.headRefName]), [[901, 'agent-r1']])
  assert.deepEqual(asked, ['agent-r1'])
  // Read once: the next ask says it as that read did.
  assert.deepEqual((await sessionRequestsOpen(cwd, sessions, listed, gitHost, NOW + 1000)).map(pr => pr.number), [901])
  assert.deepEqual(asked, ['agent-r1'])
})

test("a session's request read merged is not said open; one GitHub does not list yet is asked again a few seconds later, not at every read", async () => {
  const cwd = '/w/tickets-b'
  const byBranch: Record<string, Request[]> = { 'agent-r4': [request(904, 'agent-r4', 'merged')], 'agent-r5': [] }
  const { gitHost, asked } = scripted(byBranch)
  const sessions = [session('r4', 904), session('r5', 905)]
  assert.deepEqual(await sessionRequestsOpen(cwd, sessions, [], gitHost, NOW), [])
  assert.deepEqual(asked.sort(), ['agent-r4', 'agent-r5'])
  await sessionRequestsOpen(cwd, sessions, [], gitHost, NOW + 1000)
  assert.equal(asked.length, 2)
  byBranch['agent-r5'] = [request(905, 'agent-r5')]
  assert.deepEqual((await sessionRequestsOpen(cwd, sessions, [], gitHost, NOW + 6000)).map(pr => pr.number), [905])
  assert.equal(asked.length, 3)
})
