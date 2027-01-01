import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { hostname } from 'node:os'
import { mock, test } from 'node:test'
import type { InboxLine } from '@openagt/agent-driver'
import type { By } from '../by.js'
import type { SessionSummary } from '../session-summary.js'
import type { Act, SessionRef } from '../engine/host.js'
import type { RpcHost } from '@openagt/ui/rpc'
import { rpcHost } from '@openagt/ui/testing'
import { sessionSummary } from '../testing.js'
import { deleteSession, messageSession, renameSession, sendMessageNow, stopSession, stopSessionTask, withdrawMessage, type SessionMessage } from './acts.js'

// What a person does to a session on its page: what this computer's sessions are told, and what the page is answered.

const HERE = '2026-11-19T11-00-00-000Z'
const REF = { id: HERE, project: { id: 'project', name: 'project', dir: '/work/project' } }
const NO_PROJECT: Partial<RpcHost> = { project: async () => undefined }
const CALLER = { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom', owner: false, owners: ['suleimansh'] }
const BY = { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom' }

/** Sessions that write down what they are told; `known`, the one they list. */
function told(known: Partial<SessionSummary> = {}) {
  const lines: [SessionRef, InboxLine][] = []
  const stopped: [SessionRef, { by?: By } | undefined][] = []
  const noted: [SessionRef, Act][] = []
  const deleted: SessionRef[] = []
  const renamed: [SessionRef, string][] = []
  return {
    lines,
    stopped,
    noted,
    deleted,
    renamed,
    sessions: {
      list: async () => [sessionSummary({ id: HERE, ...known })],
      steer: async (session: SessionRef, line: InboxLine) => void lines.push([session, line]),
      stop: async (session: SessionRef, opts?: { by?: By }) => void stopped.push([session, opts]),
      note: async (session: SessionRef, act: Act) => void noted.push([session, act]),
      delete: async (session: SessionRef) => void deleted.push(session),
      rename: async (session: SessionRef, name: string) => void renamed.push([session, name]),
    },
  }
}

/** What `run` wrote to the server's log meanwhile. */
async function logged(run: () => Promise<unknown>): Promise<unknown[]> {
  const log = mock.method(console, 'log', () => {})
  try {
    await run()
    return log.mock.calls.map(call => call.arguments[0])
  } finally {
    log.mock.restore()
  }
}

test('a Stop goes to the sessions with the session and its project, and is said in the server\'s log; a session with no project names none (#2394)', async () => {
  const { sessions, stopped } = told()
  assert.deepEqual(await logged(async () => assert.deepEqual(await stopSession(sessions, rpcHost(), HERE), { ok: true })), [`[openagent] stop: session ${HERE}, pressed in the dashboard`])
  await logged(() => stopSession(sessions, rpcHost(NO_PROJECT), HERE))
  assert.deepEqual(stopped, [[REF, {}], [{ id: HERE }, {}]])
})

test('what a person says goes to the session trimmed, as its next prompt, with how it is sent; a message of nothing is dropped', async () => {
  const { sessions, lines } = told()
  const say = (message: Omit<SessionMessage, 'sessionId'>) => messageSession(sessions, rpcHost(), { sessionId: HERE, ...message })
  assert.deepEqual(await say({ text: '  faster ' }), { ok: true })
  assert.deepEqual(await say({ text: 'then the docs', id: 'm1', later: true, files: ['a/notes.txt'] }), { ok: true })
  assert.deepEqual(await say({ text: ' ', images: ['b.png'] }), { ok: true })
  assert.deepEqual(await say({ text: '   ' }), { ok: true })
  assert.deepEqual(lines, [
    [REF, { kind: 'message', text: 'faster' }],
    [REF, { kind: 'message', text: 'then the docs', id: 'm1', later: true, files: ['a/notes.txt'] }],
    [REF, { kind: 'message', text: '', images: ['b.png'] }],
  ])
})

test("what the box's controls changed goes with the message, as one slice per module beside the session's level, a word; anything else is refused", async () => {
  const { sessions, lines } = told()
  const say = (options: unknown) => messageSession(sessions, rpcHost(), { sessionId: HERE, text: 'compare', options } as SessionMessage)
  const repo = { 'git-branches': { repos: [{ name: 'vike', from: '/home/me/oss/vike' }] } }
  // The session's options whole, as its box sends them, of one started to open a pull request: its level a word,
  // beside the slices, its Context changed for this message (#2598).
  const whole = { publish: 'pr', 'agent-driver': { driver: 'claude-code', model: 'opus', context: 200_000 }, 'git-branches': { base: 'main' } }
  assert.deepEqual([await say(repo), await say(whole)], [{ ok: true }, { ok: true }])
  assert.deepEqual(lines.map(([, line]) => line), [{ kind: 'message', text: 'compare', options: repo }, { kind: 'message', text: 'compare', options: whole }])
  for (const options of [['vike'], { publish: 2 }]) assert.deepEqual(await say(options), { ok: false, error: 'Options are one slice per module.' })
  assert.equal(lines.length, 2)
})

test('on a computer shared by a team, who pressed Stop, sent a message or changed its pick goes to the session with it; on a computer of one person nobody is named', async () => {
  const { sessions, lines, stopped, noted } = told()
  const said = await logged(async () => {
    assert.deepEqual(await stopSession(sessions, rpcHost({ caller: CALLER }), HERE), { ok: true })
    assert.deepEqual(await messageSession(sessions, rpcHost({ caller: CALLER }), { sessionId: HERE, text: 'open the PR', publish: 'pr' }), { ok: true })
  })
  assert.deepEqual(said, [`[openagent] stop: session ${HERE}, pressed in the dashboard by @brillout`])
  assert.deepEqual(stopped, [[REF, { by: BY }]])
  assert.deepEqual(noted, [[REF, { act: '“When it finishes” set to Open PR', by: BY }]])
  assert.deepEqual(lines, [[REF, { kind: 'message', text: 'open the PR', publish: 'pr', by: BY }]])
  await messageSession(sessions, rpcHost(), { sessionId: HERE, text: 'open the PR', publish: 'pr' })
  assert.deepEqual(noted[1], [REF, { act: '“When it finishes” set to Open PR' }])
  assert.deepEqual(lines[1], [REF, { kind: 'message', text: 'open the PR', publish: 'pr' }])
})

test("a session in the project's folder is set to no level, nor one moved there: every level, Commit on, is for a branch of its own (#2963)", async () => {
  const { sessions, lines, noted } = told({ options: { 'git-branches': { worksIn: 'folder' } } })
  const say = (publish?: unknown) => messageSession(sessions, rpcHost(), { sessionId: HERE, text: 'go on', ...(publish !== undefined ? { publish } : {}) } as SessionMessage)
  const refused = { ok: false, error: 'This session works in the project’s folder, so “When it finishes” can’t be changed. Start a new session to use a branch.' }
  assert.deepEqual([await say('pr'), await say('commit')], [refused, refused])
  for (const publish of ['folder', 'push']) assert.deepEqual(await say(publish), { ok: false, error: 'unknown publish level' })
  assert.deepEqual([lines, noted], [[], []])
  assert.deepEqual(await say(), { ok: true })
  assert.equal(lines.length, 1)
})

test('a pick for a session another computer started is refused before its log says it', async () => {
  const { sessions, lines, noted } = told({ computer: 'another-box' })
  assert.deepEqual(await messageSession(sessions, rpcHost(), { sessionId: HERE, text: 'open it', publish: 'pr' }), { ok: false, error: 'This session is on another-box. Continue it there.' })
  assert.deepEqual([lines, noted], [[], []])
  const here = told({ computer: hostname() })
  assert.deepEqual(await messageSession(here.sessions, rpcHost(), { sessionId: HERE, text: 'open it', publish: 'pr' }), { ok: true })
})

test('a message is taken back or hurried by its id, a task stopped by its own, and with no id every message handed over is hurried', async () => {
  const { sessions, lines } = told()
  assert.deepEqual(await withdrawMessage(sessions, rpcHost(), { sessionId: HERE, id: 'm1' }), { ok: true })
  assert.deepEqual(await sendMessageNow(sessions, rpcHost(), { sessionId: HERE, id: 'm2' }), { ok: true })
  assert.deepEqual(await sendMessageNow(sessions, rpcHost(), { sessionId: HERE }), { ok: true })
  assert.deepEqual(await stopSessionTask(sessions, rpcHost(), { sessionId: HERE, task: 't1' }), { ok: true })
  assert.deepEqual(lines.map(([, line]) => line), [{ kind: 'cancel', id: 'm1' }, { kind: 'now', id: 'm2' }, { kind: 'now' }, { kind: 'stop-task', task: 't1' }])
  assert.deepEqual(await withdrawMessage(sessions, rpcHost(), { sessionId: HERE, id: '' }), { ok: false, error: 'unknown message' })
  assert.deepEqual(await sendMessageNow(sessions, rpcHost(), { sessionId: HERE, id: '' }), { ok: false, error: 'unknown message' })
  assert.deepEqual(await stopSessionTask(sessions, rpcHost(), { sessionId: HERE, task: '' }), { ok: false, error: 'unknown task' })
  assert.equal(lines.length, 4)
})

test('a session is renamed on one line, cut to a name\'s length; a name of no word is refused (#3444)', async () => {
  const { sessions, renamed } = told()
  assert.deepEqual(await renameSession(sessions, rpcHost(), { sessionId: HERE, name: '  Settings\n page ' }), { ok: true })
  assert.deepEqual(await renameSession(sessions, rpcHost(), { sessionId: HERE, name: 'a'.repeat(300) }), { ok: true })
  assert.deepEqual(renamed, [[REF, 'Settings page'], [REF, 'a'.repeat(100)]])
  for (const name of [' \n ', undefined as never]) assert.deepEqual(await renameSession(sessions, rpcHost(), { sessionId: HERE, name }), { ok: false, error: 'Enter a name for the session.' })
  assert.equal(renamed.length, 2)
})

test('a string that is no session\'s id is refused before anything is asked (#749), and what the sessions refuse is said in their words', async () => {
  const { sessions, lines, stopped, deleted } = told()
  const unknown = { ok: false, error: 'unknown session' }
  for (const sessionId of ['../escape', undefined as never]) {
    assert.deepEqual(await messageSession(sessions, rpcHost(), { sessionId, text: 'one' }), unknown)
    assert.deepEqual(await stopSession(sessions, rpcHost(), sessionId), unknown)
    assert.deepEqual(await deleteSession(sessions, rpcHost(), sessionId), unknown)
  }
  assert.deepEqual([lines, stopped, deleted], [[], [], []])
  const going = { delete: async () => Promise.reject(new Error('The session is still working. Stop it before deleting it.')) }
  assert.deepEqual(await deleteSession(going, rpcHost(), HERE), { ok: false, error: 'The session is still working. Stop it before deleting it.' })
  assert.deepEqual(await deleteSession(sessions, rpcHost(), HERE), { ok: true })
  assert.deepEqual(deleted, [REF])
})
