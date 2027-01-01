import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { AcpCall } from '@openagt/agent-driver-acp'
import { OPENCODE } from './acp-agent.js'

// What is OpenCode's own of the protocol, each message as OpenCode 2.7.0 wrote it.

const call = (name: string, input: AcpCall['input'] = {}, metadata?: unknown): AcpCall => ({ id: 'c1', name, input, output: metadata !== undefined ? { metadata } : {}, paths: [] })

test('a call says what it does by the one input that tells: the command, the pattern, the skill', () => {
  assert.equal(OPENCODE.argument!(call('shell', { command: 'ls', description: 'List files' })), 'ls')
  assert.equal(OPENCODE.argument!(call('grep', { pattern: 'foo', path: '/ws' })), 'foo')
  assert.equal(OPENCODE.argument!(call('skill', { id: 'triage' })), 'triage')
  assert.equal(OPENCODE.argument!(call('read', { path: '/ws/a.ts' })), undefined, 'its files say it')
  assert.equal(OPENCODE.summary!(call('subagent', { description: 'Look for usages' })), 'Look for usages')
})

test('a command that is over has its exit code; one left running, its process, unless it is a server asked for', () => {
  assert.equal(OPENCODE.exitCode!(call('shell', {}, { exit: 3 })), 3)
  assert.equal(OPENCODE.exitCode!(call('shell', {}, { status: 'running' })), undefined)
  const running = { status: 'running', shellID: 'sh_1', pid: 42 }
  assert.deepEqual(OPENCODE.leftRunning!(call('shell', { command: 'sleep 9' }, running)), { id: 'sh_1', pid: 42, command: 'sleep 9' })
  assert.equal(OPENCODE.leftRunning!(call('shell', { command: 'pnpm dev', persistent: true }, running)), undefined)
  assert.equal(OPENCODE.leftRunning!(call('shell', { command: 'ls' }, { exit: 0 })), undefined)
})

test('a subagent call starts one, unless it writes to one that is there', () => {
  const input = { description: 'Scout', agent: 'explore', prompt: 'Look around' }
  assert.deepEqual(OPENCODE.startsChild!(call('subagent', input)), { name: 'Scout', role: 'explore', prompt: 'Look around' })
  assert.equal(OPENCODE.startsChild!(call('subagent', { ...input, sessionID: 'ses_1' })), undefined)
  assert.equal(OPENCODE.startsChild!(call('shell')), undefined)
})

test("a subagent's state and its steps are read off OpenCode's own notification", () => {
  const said = (params: Record<string, unknown>) => OPENCODE.childUpdate!('opencode/session/child_update', { childSessionId: 'ses_2', title: 'Scout', ...params })
  const states = ['created', 'running', 'completed', 'failed', 'interrupted'].map(status => said({ type: 'status', status })?.said)
  assert.deepEqual(states, [{ status: 'working' }, { status: 'working' }, { status: 'ended' }, { status: 'failed' }, { status: 'stopped' }])
  const update = { sessionUpdate: 'agent_message_chunk' }
  assert.deepEqual(said({ type: 'update', update }), { id: 'ses_2', name: 'Scout', said: { update } })
  assert.equal(said({ type: 'status', status: 'a new one' }), undefined)
  assert.equal(OPENCODE.childUpdate!('opencode/other', { childSessionId: 'ses_2' }), undefined)
})

test('a provider that failed and is asked again is why it waits', () => {
  assert.match(OPENCODE.waits!({ sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': { attempt: 1, error: { message: 'Overloaded' } } } })!, /tries again by itself: Overloaded$/)
  assert.equal(OPENCODE.waits!({ sessionUpdate: 'session_info_update', title: 'A title' }), undefined)
})
