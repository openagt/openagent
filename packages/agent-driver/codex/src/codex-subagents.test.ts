import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import type { DriverEvent } from '@openagt/agent-driver'
import { CodexAppServerParser } from './codex-app-server.js'

// Codex's sub agents (multi-agent v2's `spawn_agent`) as the app server says them, the shapes off a
// real codex-cli 0.173.0 session: each sub agent is a thread of its own in the same server, and its
// turns, calls and messages arrive on that thread. Rom's session of 2026-12-04 ended as Done the
// moment its sub agent's turn did, with the sub agent's plan as its answer and the agent's own turn
// cut off mid-way: a sub agent's end is not the turn's.

const MAIN = '01a241a1-312b-7173-baf2-86c6b6a81cb9'
const SUB = '01a241a1-6471-76f1-bf37-60374a4397af'

/** A parser whose conversation is open and whose turn has started, with what it wrote and whether it closed the server's stdin. */
function started(waits: { waitMs?: number; settleMs?: number } = {}) {
  const io = { written: [] as Record<string, unknown>[], ended: false }
  const parser = new CodexAppServerParser({ text: 'go', cwd: '/ws', sandbox: 'workspace-write' }, { waitMs: 60_000, settleMs: 60_000, ...waits })
  parser.converse({ write: line => io.written.push(JSON.parse(line) as Record<string, unknown>), end: () => (io.ended = true) })
  const events: DriverEvent[] = []
  const push = (msg: unknown) => {
    const said = parser.push(JSON.stringify(msg))
    events.push(...said)
    return said
  }
  push({ id: 1, result: {} })
  push({ id: 2, result: { thread: { id: MAIN }, model: 'gpt-6.2-astra' } })
  push({ id: 3, result: { turn: { id: 'turn-1', items: [], status: 'inProgress' } } })
  push(note('turn/started', { threadId: MAIN, turn: { id: 'turn-1', items: [], status: 'inProgress' } }))
  events.length = 0
  return { parser, io, events, push }
}

const note = (method: string, params: Record<string, unknown>) => ({ method, params })
const item = (thread: string, turn: string, fields: Record<string, unknown>, done = true) => note(done ? 'item/completed' : 'item/started', { threadId: thread, turnId: turn, item: fields })
const turnStarted = (thread: string, turn: string) => note('turn/started', { threadId: thread, turn: { id: turn, items: [], status: 'inProgress' } })
const turnCompleted = (thread: string, turn: string, status = 'completed', error: Record<string, unknown> | null = null) => note('turn/completed', { threadId: thread, turn: { id: turn, items: [], status, error } })
const spawned = item(MAIN, 'turn-1', { type: 'subAgentActivity', id: 'call_6138', kind: 'started', agentThreadId: SUB, agentPath: '/root/review', model: 'gpt-6.2-astra', reasoningEffort: 'xhigh' })
const subDone = item(MAIN, 'turn-1', { type: 'subAgentActivity', id: `subagent-completed-${SUB}`, kind: 'completed', agentThreadId: SUB, agentPath: '/root/review', model: null })
const message = (thread: string, turn: string, id: string, text: string) => item(thread, turn, { type: 'agentMessage', id, text })

/** The sub agent's whole turn: it reads the skill, tells the agent, and says its plan. */
function subTurn(push: (msg: unknown) => DriverEvent[]): void {
  push(turnStarted(SUB, 'sub-turn-1'))
  push(item(SUB, 'sub-turn-1', { type: 'commandExecution', id: 'exec-8c73', command: "/bin/bash -lc 'cat skills/polish/SKILL.md'", status: 'inProgress' }, false))
  push(item(SUB, 'sub-turn-1', { type: 'commandExecution', id: 'exec-8c73', command: "/bin/bash -lc 'cat skills/polish/SKILL.md'", status: 'completed', aggregatedOutput: '---\nname: polish\n', exitCode: 0 }))
  push(note('item/agentMessage/delta', { threadId: SUB, turnId: 'sub-turn-1', itemId: 'msg_sub', delta: 'Place both' }))
  push(item(SUB, 'sub-turn-1', { type: 'subAgentActivity', id: 'call_d1c9', kind: 'interacted', agentThreadId: MAIN, agentPath: '/root' }))
  push(message(SUB, 'sub-turn-1', 'msg_sub', 'Place both changes under **Work**.'))
  push(turnCompleted(SUB, 'sub-turn-1'))
}

test("a sub agent's turn ending is not the agent's: the session goes on to the agent's own end, its answer the agent's", () => {
  const { parser, io, events, push } = started()
  push(spawned)
  subTurn(push)
  assert.equal(io.ended, false, "the sub agent's end leaves the agent's turn going")
  push(subDone)
  push(item(MAIN, 'turn-1', { type: 'fileChange', id: 'fc_1', changes: [{ path: '/ws/skills/polish/SKILL.md', kind: 'update', diff: '@@ -1 +1,2 @@\n a\n+b\n' }], status: 'completed' }))
  push(message(MAIN, 'turn-1', 'msg_main', 'Opened the pull request.'))
  assert.equal(io.ended, false)
  push(turnCompleted(MAIN, 'turn-1'))
  assert.equal(io.ended, true)
  assert.equal(parser.failure(), undefined)
  assert.equal(parser.result().text, 'Opened the pull request.')

  // The sub agent is one row, its own steps said as its own; nothing of its reaches the agent's words.
  assert.deepEqual(
    events.filter(e => e.type === 'subagent'),
    [
      { type: 'subagent', id: SUB, status: 'working', name: 'review', model: 'gpt-6.2-astra' },
      { type: 'subagent', id: SUB, status: 'ended', name: 'review', model: 'gpt-6.2-astra' },
    ],
  )
  assert.deepEqual(
    events.filter(e => e.type !== 'subagent'),
    [
      { type: 'action', label: 'commandExecution', detail: 'cat skills/polish/SKILL.md', id: 'exec-8c73', subagent: SUB },
      { type: 'output', id: 'exec-8c73', text: '---\nname: polish', exitCode: 0, subagent: SUB },
      { type: 'action', label: 'message', detail: 'root', id: 'call_d1c9', subagent: SUB },
      { type: 'output', id: 'call_d1c9', text: '', subagent: SUB },
      { type: 'text', text: 'Place both changes under **Work**.', subagent: SUB },
      { type: 'output', id: 'fc_1', text: '', changed: [{ path: '/ws/skills/polish/SKILL.md', added: 1, removed: 0 }] },
      { type: 'text', text: 'Opened the pull request.' },
    ],
  )
})

test("the agent's turn over while its sub agent works: it waits, and goes on in the turn the sub agent's report wakes", () => {
  const { parser, io, push } = started()
  push(spawned)
  push(turnStarted(SUB, 'sub-turn-1'))
  push(message(MAIN, 'turn-1', 'msg_1', 'The reviewer is on it.'))
  // What the agent waits on is said as a wait on work in the background: its sub agent, by its name.
  const [waiting] = push(turnCompleted(MAIN, 'turn-1'))
  assert.ok(waiting?.type === 'background')
  assert.deepEqual(waiting.tasks.map(({ since: _since, ...task }) => task), [{ id: SUB, description: 'review' }])
  assert.equal(io.ended, false, 'idle on its sub agent, the agent is not over')
  // Idle, a message waits for the session's end: there is no turn to add it to.
  assert.equal(parser.steer({ id: 'm1', text: 'and the README', words: 'and the README' }), false)
  push(message(SUB, 'sub-turn-1', 'msg_sub', 'Two findings.'))
  push(turnCompleted(SUB, 'sub-turn-1'))
  assert.equal(io.ended, false)
  assert.deepEqual(push(turnStarted(MAIN, 'turn-2')), [{ type: 'background', tasks: [] }])
  push(subDone)
  push(message(MAIN, 'turn-2', 'msg_2', 'Fixed both findings.'))
  push(turnCompleted(MAIN, 'turn-2'))
  assert.equal(io.ended, true)
  assert.equal(parser.failure(), undefined)
  assert.equal(parser.result().text, 'Fixed both findings.')
  parser.over()
})

test('the sub agent over and the agent not woken: the session ends once nothing is left to wake it', async () => {
  const { parser, io, push } = started({ settleMs: 20 })
  push(spawned)
  push(turnStarted(SUB, 'sub-turn-1'))
  push(message(MAIN, 'turn-1', 'msg_1', 'Started the reviewer.'))
  push(turnCompleted(MAIN, 'turn-1'))
  push(turnCompleted(SUB, 'sub-turn-1'))
  assert.equal(io.ended, false)
  await sleep(60)
  assert.equal(io.ended, true)
  assert.equal(parser.failure(), undefined)
  assert.equal(parser.result().text, 'Started the reviewer.')
})

test('a sub agent that works past the wait ends the session there', async () => {
  const { io, push } = started({ waitMs: 20 })
  push(spawned)
  push(turnCompleted(MAIN, 'turn-1'))
  assert.equal(io.ended, false)
  await sleep(60)
  assert.equal(io.ended, true)
})

test("the agent's turn that fails while a sub agent works is a failure, said as Codex says it", () => {
  const { parser, io, push } = started()
  push(spawned)
  push(turnCompleted(MAIN, 'turn-1', 'failed', { message: 'stream disconnected before completion' }))
  assert.equal(io.ended, true)
  assert.equal(parser.failure(), 'stream disconnected before completion')
})

test("the agent's turn cut off with nobody's Stop is no success", () => {
  const { parser, push } = started()
  push(spawned)
  subTurn(push)
  push(turnCompleted(MAIN, 'turn-1', 'interrupted'))
  assert.equal(parser.failure(), "Codex's turn ended interrupted")
})

test('Stop while the agent waits on its sub agents ends the session, as stopped', () => {
  const { parser, io, push } = started()
  push(spawned)
  push(turnCompleted(MAIN, 'turn-1'))
  assert.equal(parser.stop(), true)
  assert.equal(io.ended, true)
  assert.equal(parser.result().stopped, true)
  assert.equal(parser.failure(), undefined)
})

test("a sub agent's question is refused, never asked of the person, and its words in pieces are no message of the agent's", () => {
  const { parser, io, events, push } = started()
  push(spawned)
  push(note('item/agentMessage/delta', { threadId: SUB, turnId: 'sub-turn-1', itemId: 'msg_sub', delta: 'Thinking' }))
  push({ id: 'req-1', method: 'item/tool/requestUserInput', params: { threadId: SUB, turnId: 'sub-turn-1', itemId: 'q', questions: [{ id: 'q1', header: 'Scope', question: 'Which flows?', isOther: false, isSecret: false, options: [{ label: 'All', description: 'Every flow' }] }] } })
  assert.equal(events.some(e => e.type === 'partial'), false)
  assert.deepEqual(io.written.at(-1), { id: 'req-1', error: { code: -32601, message: 'agent-driver answers no requests' } })
  assert.equal(parser.result().question, undefined)
  assert.equal(io.ended, false)
})

test("a sub agent's async question is its own message: never asked of the person, and no turn is stopped on it", () => {
  const { parser, io, events, push } = started()
  push(spawned)
  const written = io.written.length
  const text = 'Which flows?\n- All (Recommended)\n- Login only'
  push(item(SUB, 'sub-turn-1', { type: 'agentMessage', id: 'call_sub', text, phase: 'final_answer', delivery: 'async', questions: [{ title: 'Which flows?', options: ['All (Recommended)', 'Login only'] }] }))
  assert.deepEqual(events.filter(e => e.type === 'text'), [{ type: 'text', text, subagent: SUB }])
  assert.equal(io.written.length, written, 'nothing is asked of Codex')
  assert.equal(parser.result().question, undefined)
})

test('what the agent runs now is its commands under way and its sub agents at work: what a turn ended for the next message, or for a restart, cuts off', () => {
  const { parser, push } = started()
  assert.deepEqual(parser.running(), [])
  push(item(MAIN, 'turn-1', { type: 'commandExecution', id: 'exec-1', command: "/bin/bash -lc 'pnpm test'", status: 'inProgress' }, false))
  push(spawned)
  push(item(SUB, 'sub-turn-1', { type: 'commandExecution', id: 'exec-2', command: "/bin/bash -lc 'ls'", status: 'inProgress' }, false))
  assert.deepEqual(parser.running(), ["/bin/bash -lc 'pnpm test'", "/bin/bash -lc 'ls'", 'the sub agent review'])
  push(item(SUB, 'sub-turn-1', { type: 'commandExecution', id: 'exec-2', command: "/bin/bash -lc 'ls'", status: 'completed', aggregatedOutput: '', exitCode: 0 }))
  push(subDone)
  assert.deepEqual(parser.running(), ["/bin/bash -lc 'pnpm test'"])
})
