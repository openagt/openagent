import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionSummary } from '../session-summary.js'
import { metaOf, readRow, readRows } from './row.js'

const summary = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({ id, status: 'done', startedAt: '2026-07-04T00:00:00.000Z', prompt: 'fix it', ...over })

test('a session as the sessions package says it, in the page shape: where its work is and its options where the pages read them, its agent session\'s command', () => {
  const session = summary('r1', {
    status: 'working',
    promptedAt: '2026-07-04T00:20:00.000Z',
    endedAt: undefined as never,
    computer: 'laptop',
    person: 'me@x.org',
    agent: { id: 'claude-code', model: 'opus', effort: 'high', account: 'Suleiman' },
    options: { publish: 'pr', 'git-branches': { base: 'origin/develop', repos: [{ name: 'app', from: '/me/app' }] }, github: { prBase: 'main', account: 'me' } },
    branch: 'agent-x',
    base: 'origin/develop',
    pr: { number: 7, url: 'u7' },
    earlierPrs: [{ number: 6, url: 'u6' }],
    facts: { 'git-branches': { baseCommit: 'c0ffee', landed: 'beef' } },
    agentProviderSession: { id: 's-1', resume: 'claude --resume s-1' },
    saving: true,
    cost: 0.5,
    contextTokens: 1000,
    backgroundSince: '2026-07-04T00:30:00.000Z',
    title: 'Fix the login',
    naming: true,
  })
  const { endedAt: _, ...working } = session
  assert.deepEqual(metaOf(working), {
    id: 'r1',
    status: 'running',
    startedAt: '2026-07-04T00:00:00.000Z',
    promptedAt: '2026-07-04T00:20:00.000Z',
    updatedAt: '2026-07-04T00:00:00.000Z',
    cost: 0.5,
    host: 'laptop',
    person: 'me@x.org',
    intent: 'fix it',
    title: 'Fix the login',
    naming: true,
    base: 'develop',
    publish: 'pr',
    options: session.options,
    driver: 'claude-code',
    model: 'opus',
    effort: 'high',
    codingAccount: 'Suleiman',
    contextTokens: 1000,
    branch: 'agent-x',
    pr: { number: 7, url: 'u7' },
    earlierPrs: [{ number: 6, url: 'u6' }],
    resumeCommand: 'claude --resume s-1',
    saving: true,
    backgroundSince: '2026-07-04T00:30:00.000Z',
  })
  // Ended, it waits in the background on nothing.
  assert.equal(metaOf(summary('r3', { backgroundSince: '2026-07-04T00:30:00.000Z' })).backgroundSince, undefined)
  // Ended: it changed when it ended.
  assert.deepEqual(metaOf(summary('r2', { endedAt: '2026-07-04T01:00:00.000Z' })), { id: 'r2', status: 'done', startedAt: '2026-07-04T00:00:00.000Z', promptedAt: '2026-07-04T00:00:00.000Z', updatedAt: '2026-07-04T01:00:00.000Z', endedAt: '2026-07-04T01:00:00.000Z', intent: 'fix it' })
})

test("a project's sessions are read as the sessions list them, one of them by its id; none where they cannot be read", async () => {
  const summaries = [summary('2026-07-04T00-00-02-000Z'), summary('2026-07-04T00-00-01-000Z', { prompt: 'first' })]
  const sessions = { list: async (_project: unknown, wanted: { ids?: readonly string[] } = {}) => summaries.filter(session => !wanted.ids || wanted.ids.includes(session.id)) }
  assert.deepEqual((await readRows(sessions, undefined)).map(session => [session.id, session.intent]), [
    ['2026-07-04T00-00-02-000Z', 'fix it'],
    ['2026-07-04T00-00-01-000Z', 'first'],
  ])
  assert.equal((await readRow(sessions, undefined, '2026-07-04T00-00-01-000Z'))?.intent, 'first')
  assert.equal(await readRow(sessions, undefined, 'gone'), undefined)
  assert.deepEqual(await readRows({ list: async () => Promise.reject(new Error('the disk is gone')) }, undefined), [])
})
