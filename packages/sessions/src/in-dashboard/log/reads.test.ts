import '../../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { SessionSummary } from '../../session-summary.js'
import type { SessionEvent } from '../../log/session-event.js'
import type { SessionRef } from '../../engine/host.js'
import { rpcHost } from '@openagt/ui/testing'
import { sessionSummary } from '../../testing.js'
import { doingNow, logBatch, logEnd, menuFactsOf, printedBy, textKept, workFolder } from './reads.js'

// What the pages read of a session, off sessions that live in memory. A long session read off its
// files, and its live stream, are `long-session.test.ts`'s.

const HERE = '2026-11-19T11-00-00-000Z'
const GONE = '2020-01-01T00-00-00-000Z'

/** Sessions with the ones given, each with its log: one that is not there is listed nowhere and has no line. */
function sessionsWith(...given: { summary: Partial<SessionSummary> & { id: string }; log?: SessionEvent[] }[]) {
  const asked: SessionRef[] = []
  return {
    asked,
    list: async (_project: SessionRef['project'], wanted: { ids?: string[] } = {}) => given.filter(({ summary }) => !wanted.ids || wanted.ids.includes(summary.id)).map(({ summary }) => sessionSummary(summary)),
    log: async (session: SessionRef) => (asked.push(session), given.find(({ summary }) => summary.id === session.id)?.log ?? []),
    kept: async (name: string) => (name === 'a.md' ? '# Deploy' : undefined),
  }
}

test("a session's menu is told what its row in a list is not: its agent session, how to pick it back up, and whether it kept a folder of its own; nothing for a session that is not there", async () => {
  const folder = await mkdtemp(join(tmpdir(), 'sessions-reads-'))
  try {
    const log: SessionEvent[] = [
      { kind: 'session', driver: 'claude-code', workspace: '/w', fake: false },
      { kind: 'agent-provider-session', agentProviderSessionId: 's-1', agentProviderSessionLink: 'https://claude.ai/code/s-1' },
    ]
    const sessions = sessionsWith({ summary: { id: HERE, folder: folder, agentProviderSession: { id: 's-1', resume: 'claude --resume s-1' } }, log })
    assert.deepEqual(await menuFactsOf(sessions, rpcHost(), HERE), { session: { workspace: '/w', agentProviderSessionId: 's-1', agentProviderSessionLink: 'https://claude.ai/code/s-1' }, resumeCommand: 'claude --resume s-1', ownFolder: true })
    // Its log not there yet, and its folder gone.
    assert.deepEqual(await menuFactsOf(sessionsWith({ summary: { id: HERE, folder: join(folder, 'gone') } }), rpcHost(), HERE), { session: null, ownFolder: false })
    assert.equal(await menuFactsOf(sessions, rpcHost(), GONE), null)
    assert.equal(await menuFactsOf(sessions, rpcHost(), '../../etc'), null)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("a session's folder is where its work is while that is there; none for one with none left, one being removed, or an id that names no session", async () => {
  const folder = await mkdtemp(join(tmpdir(), 'sessions-reads-'))
  try {
    assert.equal(await workFolder(sessionsWith({ summary: { id: HERE, folder: folder } }), rpcHost(), HERE), folder)
    assert.equal(await workFolder(sessionsWith({ summary: { id: HERE, folder: join(folder, 'gone') } }), rpcHost(), HERE), undefined)
    assert.equal(await workFolder(sessionsWith({ summary: { id: HERE } }), rpcHost(), HERE), undefined)
    assert.equal(await workFolder(sessionsWith(), rpcHost(), GONE), undefined)
    assert.equal(await workFolder(sessionsWith(), rpcHost(), '../../etc'), undefined)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test('what sessions are doing is read of the ones at work alone, each with its agent provider; one that did nothing yet has no entry', async () => {
  const step: SessionEvent = { kind: 'driver', event: { type: 'action', label: 'Read', detail: 'a.ts' } }
  const [working, idle, over] = ['2026-11-19T11-00-01-000Z', '2026-11-19T11-00-02-000Z', '2026-11-19T11-00-03-000Z'] as const
  const sessions = sessionsWith(
    { summary: { id: working, status: 'working', agent: { id: 'codex' } }, log: [step] },
    { summary: { id: idle, status: 'working' } },
    { summary: { id: over, status: 'done' }, log: [step] },
  )
  assert.deepEqual(await doingNow(sessions, rpcHost(), [working, idle, over, GONE]), { [working]: { doing: 'Read a.ts', step: { label: 'Read', detail: 'a.ts' }, tool: 'Read', calls: 1, driver: 'codex' } })
  assert.deepEqual(sessions.asked.map(session => session.id), [working, idle])
})

test('an id that names no session is asked of nobody: it reads as a session with no line and no text', async () => {
  const sessions = sessionsWith()
  const nothing = { from: 0, turns: 0, earlier: [], sent: [], events: [] }
  assert.deepEqual(await logEnd(sessions, rpcHost(), '../../etc'), nothing)
  assert.deepEqual(await logBatch(sessions, rpcHost(), { sessionId: '../../etc', before: 10 }), nothing)
  assert.deepEqual(await printedBy(sessions, rpcHost(), { sessionId: '../../etc', callId: 't1' }), {})
  assert.equal(await textKept(sessions, rpcHost(), { sessionId: '../../etc', name: 'a.md' }), null)
  assert.deepEqual(sessions.asked, [])
  assert.equal(await textKept(sessions, rpcHost(), { sessionId: HERE, name: 'a.md' }), '# Deploy')
  assert.equal(await textKept(sessions, rpcHost(), { sessionId: HERE, name: 'b.md' }), null)
})

test('a session with no project is asked about with none', async () => {
  const sessions = sessionsWith()
  await logEnd(sessions, rpcHost({ project: async () => undefined }), HERE)
  assert.deepEqual(sessions.asked, [{ id: HERE }])
})
