import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { RunEvent, RunSummary } from '@openagt/hooks'
import { fakeSessions } from '../test-sessions.js'
import type { AnyDiaryLine } from '@openagt/agent-driver'
import { eventsOf } from '@openagt/sessions'
import { doingOf, metaOf, readRun, readRunEvents, readRuns } from './runs.js'
import { agentIdFromStartedAt, startedAtFromAgentId } from '../agent-id.js'

const summary = (id: string, over: Partial<RunSummary> = {}): RunSummary => ({ id, status: 'done', startedAt: '2026-07-04T00:00:00.000Z', prompt: 'fix it', ...over })

test('a run as its sessions say it, in the page shape: where its work is and its options where the pages read them, its agent session\'s command', () => {
  const run = summary('r1', {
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
    session: { id: 's-1', resume: 'claude --resume s-1' },
    saving: true,
    cost: 0.5,
    contextTokens: 1000,
    backgroundSince: '2026-07-04T00:30:00.000Z',
    title: 'Fix the login',
    naming: true,
  })
  const { endedAt: _, ...working } = run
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
    options: run.options,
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

test("a project's runs are read as the sessions list them, one of them by its id; none where they cannot be read", async () => {
  const runs = [summary('2026-07-04T00-00-02-000Z'), summary('2026-07-04T00-00-01-000Z', { prompt: 'first' })]
  const sessions = { list: async (_project: unknown, wanted: { ids?: readonly string[] } = {}) => runs.filter(run => !wanted.ids || wanted.ids.includes(run.id)) }
  assert.deepEqual((await readRuns(sessions, undefined)).map(run => [run.id, run.intent]), [
    ['2026-07-04T00-00-02-000Z', 'fix it'],
    ['2026-07-04T00-00-01-000Z', 'first'],
  ])
  assert.equal((await readRun(sessions, undefined, '2026-07-04T00-00-01-000Z'))?.intent, 'first')
  assert.equal(await readRun(sessions, undefined, 'gone'), undefined)
  assert.deepEqual(await readRuns({ list: async () => Promise.reject(new Error('the disk is gone')) }, undefined), [])
})

test("a run's events as they are now: what is streamed of it up to the end-of-replay marker, without the message being written", async () => {
  const sessions = fakeSessions()
  const { id } = await sessions.start({ prompt: 'p', options: {} })
  sessions.emit(id, { kind: 'log', message: 'one' })
  sessions.emit(id, { kind: 'partial', text: 'wri' })
  sessions.emit(id, { kind: 'stream-sync' })
  sessions.emit(id, { kind: 'log', message: 'after' })
  assert.deepEqual(await readRunEvents(sessions, { id }), [{ kind: 'log', message: 'one' }])
})

test("a read of a run's events waits no longer than it is told to, and has what came by then", async () => {
  const sessions = fakeSessions()
  const { id } = await sessions.start({ prompt: 'p', options: {} })
  // No end-of-replay marker follows.
  sessions.emit(id, { kind: 'log', message: 'one' })
  assert.deepEqual(await readRunEvents(sessions, { id }, 20), [{ kind: 'log', message: 'one' }])
})

test('what a working run is doing, by its events: the last tool it used with what, or the last thing it said, on one line; the call it is at, the last tool, and how many calls it made', () => {
  const doing = (lines: AnyDiaryLine[]) => doingOf(eventsOf(lines) as RunEvent[])
  assert.deepEqual(doing([{ kind: 'start', prompt: 'do it' }, { kind: 'action', label: 'Read', detail: 'a.ts' }, { kind: 'action', label: 'Edit', detail: 'src/\n  login.ts' }, { kind: 'cost', usd: 1 }]), { doing: 'Edit src/ login.ts', step: { label: 'Edit', detail: 'src/\n  login.ts' }, tool: 'Edit', calls: 2 })
  // The call with the agent's own words for it, which the chat says it by.
  assert.deepEqual(doing([{ kind: 'action', label: 'Bash', detail: 'cd /work/app && pnpm test --filter web', summary: 'Run the web tests' }])?.step, { label: 'Bash', detail: 'cd /work/app && pnpm test --filter web', summary: 'Run the web tests' })
  assert.deepEqual(doing([{ kind: 'action', label: 'Bash' }, { kind: 'said', text: 'x'.repeat(200) }]), { doing: 'x'.repeat(139) + '…', tool: 'Bash', calls: 1 }, 'the last thing said, cut to a line')
  assert.equal(doing([{ kind: 'start', prompt: 'do it' }]), undefined, 'nothing done yet')
})

test('startedAtFromAgentId inverts agentIdFromStartedAt, and refuses foreign ids (#1251)', () => {
  const startedAt = '2026-07-26T21:17:39.507Z'
  assert.equal(startedAtFromAgentId(agentIdFromStartedAt(startedAt)), startedAt)
  assert.equal(startedAtFromAgentId('not-a-run-id'), undefined)
  assert.equal(startedAtFromAgentId(''), undefined)
})
