import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PassThrough, Readable, Writable } from 'node:stream'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accountEnv } from './claude-accounts.js'
import { ClaudeCodeDriver, claudeCodeReady } from './claude-code.js'
import { claudeSaved } from './claude-settings.js'
import { StreamJsonParser } from './claude-code-stream.js'
import { ConversationGoneError, keepImage, runAgentProviderTurn, type SpawnLike, type SpawnedProcess, type DriverEvent } from '@openagt/agent-driver'

test('a compaction is a step of the agent, said as it begins; one that failed says why; one whose beginning was not said is said once done', () => {
  const p = new StreamJsonParser()
  const say = (fields: object) => p.push(JSON.stringify({ type: 'system', session_id: 's', ...fields }))
  assert.deepEqual(say({ subtype: 'status', status: 'compacting', uuid: 'c1' }), [{ type: 'action', label: 'Compact', id: 'c1' }])
  assert.deepEqual(say({ subtype: 'status', status: 'compacting', uuid: 'c2' }), [], 'said again, it is the same one')
  assert.deepEqual(say({ subtype: 'status', status: null, compact_result: 'success', uuid: 'c3' }), [])
  assert.deepEqual(say({ subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 160_000 }, uuid: 'c4' }), [])
  assert.deepEqual(say({ subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 160_000 }, uuid: 'c5' }), [{ type: 'action', label: 'Compact', id: 'c5' }])
  say({ subtype: 'status', status: 'compacting', uuid: 'c6' })
  assert.deepEqual(say({ subtype: 'status', status: null, compact_result: 'failed', compact_error: 'The conversation is too short.', uuid: 'c7' }), [{ type: 'output', id: 'c6', text: 'The conversation is too short.', failed: true }])
  assert.deepEqual(say({ subtype: 'status', status: null, uuid: 'c8' }), [], 'any other status is none')
})

test("Claude's API refusing a request again and again is said once, the first quick tries again are not", () => {
  const p = new StreamJsonParser()
  const retry = (attempt: number, fields: object = { error_status: 529, error: 'overloaded' }) => p.push(JSON.stringify({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, retry_delay_ms: 600, session_id: 's', ...fields }))
  assert.deepEqual([1, 2, 3, 4, 5].flatMap(attempt => retry(attempt)), [{ type: 'notice', message: "Claude's API answered 529 (overloaded). Claude Code is retrying, up to 10 times." }])
  assert.deepEqual(retry(3, { error_status: null, error: 'unknown' }), [{ type: 'notice', message: "Claude's API gave no answer. Claude Code is retrying, up to 10 times." }])
})

test("a message a hook of the person's stopped says so, with the hook's reason; the CLI's other lines of the kind are none of the chat's", () => {
  // As Claude Code 2.1.356 says it: the turn is then over at once, a success with nothing said.
  const line = (fields: object) => new StreamJsonParser().push(JSON.stringify({ type: 'system', subtype: 'informational', level: 'warning', content: 'UserPromptSubmit operation blocked by hook:\n[./check.sh]: Name a ticket\n\n\nOriginal prompt: hello', ...fields }))
  assert.deepEqual(line({ prompt_submit_outcome: { kind: 'blocked_by_hook', prompt_kept: false, reason: 'Name a\nticket' } }), [{ type: 'notice', message: "A hook in your Claude Code settings blocked this message, so Claude did not read it: Name a ticket" }])
  assert.deepEqual(line({ prompt_submit_outcome: { kind: 'blocked_by_hook' } }), [{ type: 'notice', message: "A hook in your Claude Code settings blocked this message, so Claude did not read it" }])
  assert.deepEqual(line({ content: "Claude can't use thinking from another organization" }), [])
})

test('what the agent watches is said by its words for it, the command it watches by whole; a wake-up by its reason, a message by whom it is to', () => {
  const p = new StreamJsonParser()
  const call = (name: string, input: object) => p.push(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: name, name, input }] } })).filter(e => e.type === 'action')
  assert.deepEqual(call('Monitor', { command: 'until [ -s out.txt ]; do sleep 1; done', description: 'the tests’ output', timeout_ms: 1000 }), [{ type: 'action', label: 'Monitor', detail: 'the tests’ output', whole: 'until [ -s out.txt ]; do sleep 1; done', id: 'Monitor' }])
  assert.deepEqual(call('ScheduleWakeup', { delaySeconds: 480, reason: 'CI takes about 8 minutes', prompt: '<<autonomous-loop-dynamic>>' }), [{ type: 'action', label: 'ScheduleWakeup', detail: 'CI takes about 8 minutes', id: 'ScheduleWakeup' }])
  assert.deepEqual(call('SendMessage', { to: 'reviewer', message: 'Look again' }), [{ type: 'action', label: 'SendMessage', detail: 'reviewer', id: 'SendMessage' }])
})

test('StreamJsonParser surfaces assistant text + tool names, keeps the result', () => {
  const p = new StreamJsonParser()
  // The very first line announces the session id (#1322): surfaced immediately, not held for
  // `result`, so a turn that is stopped mid-flight keeps its `claude --resume` handle.
  assert.deepEqual(p.push(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' })), [
    { type: 'agent-provider-session', agentProviderSessionId: 'sess-1' },
  ])
  const assistant = p.push(
    JSON.stringify({
      type: 'assistant',
      session_id: 'sess-1',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Working' }, { type: 'tool_use', name: 'Write' }] },
    }),
  )
  assert.deepEqual(assistant, [
    { type: 'text', text: 'Working' },
    { type: 'action', label: 'Write' },
  ])
  assert.deepEqual(p.push(JSON.stringify({ type: 'result', subtype: 'success', result: 'All done', session_id: 'sess-1' })), [])
  assert.deepEqual(p.result(), { text: 'All done', agentProviderSessionId: 'sess-1' })
})

test('StreamJsonParser says what each tool call did, and passes thinking with text on as thoughts', () => {
  const p = new StreamJsonParser()
  const content = [
    // A plain `-p` run sends thinking with its text empty: nothing to show.
    { type: 'thinking', thinking: '', signature: 'x' },
    { type: 'thinking', thinking: 'Checking 17*23 gives 391, so 19*21 is larger.\n\n', signature: 'x' },
    { type: 'tool_use', name: 'Bash', input: { command: 'git status\n  --short', description: 'Show status' } },
    { type: 'tool_use', name: 'Skill', input: { skill: 'tickets' } },
    { type: 'tool_use', name: 'Read', input: { file_path: '/repo/src/app.ts', limit: 20 } },
    { type: 'tool_use', name: 'WebFetch', input: { url: 'https://example.com', prompt: 'Summarize' } },
    { type: 'tool_use', name: 'TodoWrite', input: { todos: [] } },
    { type: 'tool_use', name: 'Bash', input: { command: 'x'.repeat(300) } },
  ]
  assert.deepEqual(p.push(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content } })), [
    { type: 'thought', text: 'Checking 17*23 gives 391, so 19*21 is larger.' },
    // A command of two lines: the one line, and the command as it was given.
    { type: 'action', label: 'Bash', detail: 'git status --short', whole: 'git status\n  --short', summary: 'Show status' },
    { type: 'action', label: 'Skill', detail: 'tickets' },
    { type: 'action', label: 'Read', detail: '/repo/src/app.ts' },
    { type: 'action', label: 'WebFetch', detail: 'https://example.com' },
    { type: 'action', label: 'TodoWrite' },
    { type: 'action', label: 'Bash', detail: 'x'.repeat(199) + '…', whole: 'x'.repeat(300) },
  ])
})

test('StreamJsonParser gives each tool call its id, and what the call gave back as an output for that id', () => {
  const p = new StreamJsonParser()
  const call = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'pnpm test' } }] } }
  assert.deepEqual(p.push(JSON.stringify(call)), [{ type: 'action', label: 'Bash', detail: 'pnpm test', id: 'toolu_1' }])
  const result = (blocks: unknown[]) => JSON.stringify({ type: 'user', message: { role: 'user', content: blocks } })
  // The text itself, or a list of blocks whose text ones hold it.
  assert.deepEqual(p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_1', content: '12 passed\n' }])), [{ type: 'output', id: 'toolu_1', text: '12 passed' }])
  assert.deepEqual(
    p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_2', content: [{ type: 'text', text: 'one' }, { type: 'image', source: {} }, { type: 'text', text: 'two' }] }])),
    [{ type: 'output', id: 'toolu_2', text: 'one\ntwo' }],
  )
  // An image it gave back to the agent (a file read, a screenshot), which the log keeps: said even with nothing printed.
  assert.deepEqual(
    p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_7', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }] }])),
    [{ type: 'output', id: 'toolu_7', text: '', seen: [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }] }],
  )
  // A call that failed says so, even with nothing printed.
  assert.deepEqual(p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_3', content: 'Exit code 1', is_error: true }])), [{ type: 'output', id: 'toolu_3', text: 'Exit code 1', failed: true }])
  assert.deepEqual(p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_4', content: '', is_error: true }])), [{ type: 'output', id: 'toolu_4', text: '', failed: true }])
  // Why Claude Code refused a call comes in a tag of its own.
  assert.deepEqual(p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_8', content: '<tool_use_error>File has not been read yet.</tool_use_error>', is_error: true }])), [{ type: 'output', id: 'toolu_8', text: 'File has not been read yet.', failed: true }])
  // Nothing printed, or no call named: nothing to say. A user line that is not a result is none either.
  assert.deepEqual(p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_5', content: '' }, { type: 'tool_result', content: 'lost' }, { type: 'text', text: 'hello' }])), [])
  // A long output is cut: its start and its end are kept.
  const [long] = p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_6', content: 'a'.repeat(5000) + 'END' }]))
  assert.ok(long?.type === 'output' && long.text.startsWith('aaa') && long.text.endsWith('END') && long.text.includes('… 1003 characters cut …'))
})

// The two accounts below are what Claude Code 2 printed for a Write and an Edit, cut to the fields read.
test('StreamJsonParser says what an edit or a write did to its file: lines added and removed, and whether it made the file', () => {
  const p = new StreamJsonParser()
  const line = (blocks: unknown[], account?: unknown) => JSON.stringify({ type: 'user', message: { role: 'user', content: blocks }, ...(account === undefined ? {} : { tool_use_result: account }) })
  const said = (id: string, text = 'ok') => ({ type: 'tool_result', tool_use_id: id, content: text })
  // A file the call made: its content's lines, all added.
  assert.deepEqual(p.push(line([said('w1')], { type: 'create', filePath: '/ws/a.txt', content: 'one\ntwo\nthree', structuredPatch: [], originalFile: null })), [
    { type: 'output', id: 'w1', text: 'ok', changed: [{ path: '/ws/a.txt', added: 3, removed: 0, created: true }] },
  ])
  // A file the call changed: the patch's own lines, over all its hunks.
  const hunk = (lines: string[]) => ({ oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines })
  assert.deepEqual(p.push(line([said('e1')], { filePath: '/ws/a.txt', oldString: 'two', newString: 'TWO\ntwo and a half', structuredPatch: [hunk([' one', '-two', '+TWO', '+two and a half', ' three']), hunk(['-x', '+y'])] })), [
    { type: 'output', id: 'e1', text: 'ok', changed: [{ path: '/ws/a.txt', added: 3, removed: 2 }] },
  ])
  // A write over a file that was there is a change, not a new file.
  assert.deepEqual(p.push(line([said('w2')], { type: 'update', filePath: '/ws/a.txt', content: 'x', structuredPatch: [hunk(['-one', '+x'])] })), [
    { type: 'output', id: 'w2', text: 'ok', changed: [{ path: '/ws/a.txt', added: 1, removed: 1 }] },
  ])
  // An edit that printed nothing is still said, for what it changed.
  assert.deepEqual(p.push(line([said('e2', '')], { filePath: '/ws/b.txt', structuredPatch: [hunk(['+z'])] })), [{ type: 'output', id: 'e2', text: '', changed: [{ path: '/ws/b.txt', added: 1, removed: 0 }] }])
  // A call that failed changed nothing; an account that names no file, or holds no patch, says nothing of one.
  assert.deepEqual(p.push(line([{ ...said('e3', 'no match'), is_error: true }], { filePath: '/ws/a.txt', structuredPatch: [hunk(['+z'])] })), [{ type: 'output', id: 'e3', text: 'no match', failed: true }])
  assert.deepEqual(p.push(line([said('r1')], { type: 'text', file: { filePath: '/ws/a.txt' } })), [{ type: 'output', id: 'r1', text: 'ok' }])
  assert.deepEqual(p.push(line([said('b1')], { stdout: 'ok', stderr: '' })), [{ type: 'output', id: 'b1', text: 'ok' }])
  assert.deepEqual(p.push(line([said('x1')], { filePath: '/ws/a.txt' })), [{ type: 'output', id: 'x1', text: 'ok' }])
  assert.deepEqual(p.push(line([said('s1')], 'plain words')), [{ type: 'output', id: 's1', text: 'ok' }])
  // One account on a line of two results: no telling whose it is, so neither says it.
  assert.deepEqual(p.push(line([said('m1'), said('m2')], { type: 'create', filePath: '/ws/c.txt', content: 'c' })), [
    { type: 'output', id: 'm1', text: 'ok' },
    { type: 'output', id: 'm2', text: 'ok' },
  ])
})

// The `Agent` tool's input, as Claude Code's own schema defines it: `description` is the short
// name of the task, `prompt` the task, `subagent_type` the kind of agent, `model` an override.
test('StreamJsonParser says the subagent an Agent call starts, beside the call\'s own row, and ends it on the result', () => {
  const p = new StreamJsonParser()
  const assistant = (blocks: unknown[]) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: blocks } })
  const result = (blocks: unknown[]) => JSON.stringify({ type: 'user', message: { role: 'user', content: blocks } })
  const input = { description: 'Map landing page and dashboard serving', subagent_type: 'Explore', model: 'sonnet', prompt: 'Read how the pages are served.' }
  assert.deepEqual(p.push(assistant([{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input }])), [
    // The row a reader shows today, unchanged...
    { type: 'action', label: 'Agent', detail: 'Map landing page and dashboard serving', id: 'toolu_a' },
    // ...and the subagent beside it, on the call's own id.
    { type: 'subagent', id: 'toolu_a', status: 'working', name: 'Map landing page and dashboard serving', role: 'Explore', model: 'sonnet', prompt: 'Read how the pages are served.' },
  ])
  // Said whole again under the same id: a reader replaces the row rather than appending a second one.
  assert.deepEqual(p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'Mapped it' }])), [
    { type: 'output', id: 'toolu_a', text: 'Mapped it' },
    { type: 'subagent', id: 'toolu_a', status: 'ended', name: 'Map landing page and dashboard serving', role: 'Explore', model: 'sonnet', prompt: 'Read how the pages are served.' },
  ])
  // No `model` means the subagent runs on the parent's, which the CLI does not repeat: absent, not
  // guessed. `Task` is the same tool in a Claude Code from before it was renamed.
  assert.deepEqual(p.push(assistant([{ type: 'tool_use', id: 'toolu_b', name: 'Task', input: { description: 'Check the tests', subagent_type: 'general-purpose' } }])), [
    { type: 'action', label: 'Task', detail: 'Check the tests', id: 'toolu_b' },
    { type: 'subagent', id: 'toolu_b', status: 'working', name: 'Check the tests', role: 'general-purpose' },
  ])
  // A result that is an error failed the subagent, not just the call.
  assert.deepEqual(p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_b', content: 'No such agent type', is_error: true }])), [
    { type: 'output', id: 'toolu_b', text: 'No such agent type', failed: true },
    { type: 'subagent', id: 'toolu_b', status: 'failed', name: 'Check the tests', role: 'general-purpose' },
  ])
  // Any other tool's call is no subagent, and its result ends none.
  assert.deepEqual(p.push(assistant([{ type: 'tool_use', id: 'toolu_c', name: 'Bash', input: { command: 'ls' } }])), [{ type: 'action', label: 'Bash', detail: 'ls', id: 'toolu_c' }])
  assert.deepEqual(p.push(result([{ type: 'tool_result', tool_use_id: 'toolu_c', content: 'ok' }])), [{ type: 'output', id: 'toolu_c', text: 'ok' }])
  // A long task is cut the way an output is, and a call with no id is left as the plain row it was.
  const [, started] = p.push(assistant([{ type: 'tool_use', id: 'toolu_d', name: 'Agent', input: { description: 'Long one', prompt: 'p'.repeat(5000) } }]))
  assert.ok(started?.type === 'subagent' && started.prompt?.includes('… 1000 characters cut …') && started.role === undefined)
  assert.deepEqual(p.push(assistant([{ type: 'tool_use', name: 'Agent', input: { description: 'Nameless call' } }])), [{ type: 'action', label: 'Agent', detail: 'Nameless call' }])
})

// What Claude Code 2.1 writes for a subagent, as one real run printed it: every line of the
// subagent's own conversation names its `Agent` call as `parent_tool_use_id`, and a subagent run in
// the background answers its call at once, its end said later by a `task_notification`.
test('StreamJsonParser gives a subagent its own events, its model off its first message, and ends one in the background with its task', () => {
  const p = new StreamJsonParser()
  const within = (parent: string | null, line: object) => JSON.stringify({ ...line, parent_tool_use_id: parent })
  const assistant = (parent: string | null, blocks: unknown[], extra: object = {}) => within(parent, { type: 'assistant', message: { role: 'assistant', content: blocks, ...extra } })
  const result = (parent: string | null, blocks: unknown[]) => within(parent, { type: 'user', message: { role: 'user', content: blocks } })
  const task = (subtype: string, fields: object) => JSON.stringify({ type: 'system', subtype, ...fields })
  const named = { type: 'subagent', id: 'toolu_a', name: 'Run echo hi', role: 'general-purpose', prompt: 'Run echo hi and report it.' } as const

  assert.deepEqual(p.push(assistant(null, [{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: { description: 'Run echo hi', subagent_type: 'general-purpose', prompt: 'Run echo hi and report it.' } }])), [
    { type: 'action', label: 'Agent', detail: 'Run echo hi', id: 'toolu_a' },
    { ...named, status: 'working' },
  ])
  // In the background: the row is said again with the task its ■ stops it by; the call's answer says only that the subagent began, and ends nothing.
  assert.deepEqual(p.push(task('task_started', { task_id: 'a9c8', tool_use_id: 'toolu_a', is_backgrounded: true, description: 'Run echo hi' })), [{ ...named, status: 'working', task: 'a9c8' }])
  assert.deepEqual(p.push(result(null, [{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'Async agent launched successfully.' }])), [{ type: 'output', id: 'toolu_a', text: 'Async agent launched successfully.' }])

  // The subagent's own message: its model, which the call left unsaid, then its steps, all its own.
  // Its usage is its own conversation's, and its text is no part of the agent's reply.
  assert.deepEqual(
    p.push(assistant('toolu_a', [{ type: 'thinking', thinking: 'Run it.' }, { type: 'text', text: 'Running it.' }, { type: 'tool_use', id: 'toolu_b', name: 'Bash', input: { command: 'echo hi' } }], { model: 'claude-haiku-5-5', usage: { input_tokens: 9_000, cache_read_input_tokens: 0, output_tokens: 10 } })),
    [
      { ...named, status: 'working', task: 'a9c8', model: 'claude-haiku-5-5' },
      { type: 'thought', text: 'Run it.', subagent: 'toolu_a' },
      { type: 'text', text: 'Running it.', subagent: 'toolu_a' },
      { type: 'action', label: 'Bash', detail: 'echo hi', id: 'toolu_b', subagent: 'toolu_a' },
    ],
  )
  assert.deepEqual(p.push(result('toolu_a', [{ type: 'tool_result', tool_use_id: 'toolu_b', content: 'hi' }])), [{ type: 'output', id: 'toolu_b', text: 'hi', subagent: 'toolu_a' }])
  // Its model is said once: a second message of the subagent's names it again and changes nothing.
  assert.deepEqual(p.push(assistant('toolu_a', [{ type: 'text', text: 'It printed hi.' }], { model: 'claude-haiku-5-5' })), [{ type: 'text', text: 'It printed hi.', subagent: 'toolu_a' }])
  // What it is writing is not the agent's message being written, nor is its thinking the agent's.
  assert.deepEqual(p.push(within('toolu_a', { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } })), [])
  assert.deepEqual(p.push(within('toolu_a', { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'It pr' } } })), [])

  // How far it got, as its task says: on its row.
  assert.deepEqual(p.push(task('task_progress', { tool_use_id: 'toolu_a', usage: { total_tokens: 15379, tool_uses: 1 } })), [{ ...named, status: 'working', task: 'a9c8', model: 'claude-haiku-5-5', tokens: 15379, toolUses: 1 }])
  // Its task is over: the row ends, with all it carried.
  assert.deepEqual(p.push(task('task_notification', { task_id: 'a9c8', tool_use_id: 'toolu_a', status: 'completed' })), [{ ...named, status: 'ended', task: 'a9c8', model: 'claude-haiku-5-5', tokens: 15379, toolUses: 1 }])
  // The agent sends it a message: it goes on, on the same row, and ends again, now under the message's call.
  const again = { ...named, status: 'working', task: 'a9c8', model: 'claude-haiku-5-5', tokens: 15379, toolUses: 1 }
  assert.deepEqual(p.push(task('task_started', { task_id: 'a9c8', tool_use_id: 'toolu_m', is_backgrounded: true })), [again])
  assert.deepEqual(p.push(result(null, [{ type: 'tool_result', tool_use_id: 'toolu_m', content: 'Message sent.' }])), [{ type: 'output', id: 'toolu_m', text: 'Message sent.' }])
  assert.deepEqual(p.push(task('task_notification', { task_id: 'a9c8', tool_use_id: 'toolu_m', status: 'completed' })), [{ ...again, status: 'ended' }])
  // A task of a subagent that is no row of this turn ends nothing.
  assert.deepEqual(p.push(task('task_notification', { task_id: 'zz', tool_use_id: 'toolu_gone', status: 'completed' })), [])

  // One a subagent started is a subagent too, whose row its call's answer ends.
  assert.deepEqual(p.push(assistant('toolu_a', [{ type: 'tool_use', id: 'toolu_n', name: 'Agent', input: { description: 'Count' } }])).slice(-2), [
    { type: 'action', label: 'Agent', detail: 'Count', id: 'toolu_n', subagent: 'toolu_a' },
    { type: 'subagent', id: 'toolu_n', name: 'Count', status: 'working' },
  ])
  assert.deepEqual(p.push(assistant('toolu_n', [{ type: 'text', text: 'Three.' }])), [{ type: 'text', text: 'Three.', subagent: 'toolu_n' }])
  assert.deepEqual(p.push(result('toolu_a', [{ type: 'tool_result', tool_use_id: 'toolu_n', content: 'Three.' }])).at(-1), { type: 'subagent', id: 'toolu_n', name: 'Count', status: 'ended' })

  // A report handed back is the subagent's text, when it said none of its own.
  p.push(assistant(null, [{ type: 'tool_use', id: 'toolu_h', name: 'Agent', input: { description: 'Hand back' } }]))
  p.push(task('task_started', { tool_use_id: 'toolu_h', is_backgrounded: true }))
  assert.deepEqual(p.push(task('task_notification', { tool_use_id: 'toolu_h', status: 'completed', handback_report: { text: 'PINEAPPLE' } })), [{ type: 'text', text: 'PINEAPPLE', subagent: 'toolu_h' }, { type: 'subagent', id: 'toolu_h', name: 'Hand back', status: 'ended' }])
  // And a subagent run in the foreground hands its report back in its call's answer.
  p.push(assistant(null, [{ type: 'tool_use', id: 'toolu_f', name: 'Agent', input: { description: 'In front' } }]))
  assert.deepEqual(p.push(result(null, [{ type: 'tool_result', tool_use_id: 'toolu_f', content: '[Subagent hand-back] The text below is it. The report follows:\n  29 files.\n  All listed.\nagentId: a1 (use SendMessage)\n<usage>x</usage>' }])).filter(e => e.type !== 'output'), [{ type: 'text', text: '29 files.\nAll listed.', subagent: 'toolu_f' }, { type: 'subagent', id: 'toolu_f', name: 'In front', status: 'ended' }])

  // Its report may come in the call's answer after its task said it was over.
  p.push(assistant(null, [{ type: 'tool_use', id: 'toolu_l', name: 'Agent', input: { description: 'Late' } }]))
  p.push(task('task_started', { tool_use_id: 'toolu_l', is_backgrounded: true }))
  p.push(task('task_notification', { tool_use_id: 'toolu_l', status: 'completed' }))
  assert.deepEqual(p.push(result(null, [{ type: 'tool_result', tool_use_id: 'toolu_l', content: '[Subagent hand-back] Framed. The report follows:\n  28 files.\nagentId: a2' }])).filter(e => e.type !== 'output'), [{ type: 'text', text: '28 files.', subagent: 'toolu_l' }])

  // One in the background that did not finish failed.
  p.push(assistant(null, [{ type: 'tool_use', id: 'toolu_c', name: 'Agent', input: { description: 'Doomed' } }]))
  p.push(task('task_started', { tool_use_id: 'toolu_c', is_backgrounded: true }))
  assert.deepEqual(p.push(task('task_notification', { tool_use_id: 'toolu_c', status: 'failed' })), [{ type: 'subagent', id: 'toolu_c', name: 'Doomed', status: 'failed' }])

  // The agent's own reply and how full its own conversation is: nothing of the subagent's in either.
  p.push(assistant(null, [{ type: 'text', text: 'done' }], { usage: { input_tokens: 100, cache_read_input_tokens: 2_000, output_tokens: 5 } }))
  // A subagent in the background may still be talking after the agent's last message.
  p.push(assistant('toolu_a', [{ type: 'text', text: 'One more thing.' }], { usage: { input_tokens: 9_000, cache_read_input_tokens: 0, output_tokens: 10 } }))
  p.push(JSON.stringify({ type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 9_100, output_tokens: 15, cache_read_input_tokens: 2_000, cache_creation_input_tokens: 0 } }))
  assert.equal(p.result().text, 'done')
  assert.equal(p.result().usage?.contextTokens, 2_105)
})

test('StreamJsonParser passes the message and the thought being written as the text so far, each block from empty', () => {
  const p = new StreamJsonParser()
  const piece = (event: object): string => JSON.stringify({ type: 'stream_event', event })
  const text = (t: string): object => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })
  assert.deepEqual(p.push(piece({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })), [])
  assert.deepEqual(p.push(piece(text('Rivers car'))), [{ type: 'partial', text: 'Rivers car' }])
  assert.deepEqual(p.push(piece(text('ve valleys.'))), [{ type: 'partial', text: 'Rivers carve valleys.' }])
  // That the agent began to think is said as it begins; what it thinks, as its pieces come, as far
  // as they have got, without the blank lines the summary's bursts end on.
  const thinking = (t: string): object => ({ type: 'content_block_delta', index: 1, delta: { type: 'thinking_delta', thinking: t } })
  assert.deepEqual(p.push(piece({ type: 'content_block_start', index: 1, content_block: { type: 'thinking', thinking: '' } })), [{ type: 'thinking' }])
  assert.deepEqual(p.push(piece(thinking('\n\n'))), [])
  assert.deepEqual(p.push(piece(thinking("I'm checking the tools."))), [{ type: 'partial', text: "I'm checking the tools.", thought: true }])
  assert.deepEqual(p.push(piece(thinking('\n\n'))), [])
  assert.deepEqual(p.push(piece(thinking('Then the docs.'))), [{ type: 'partial', text: "I'm checking the tools.\n\nThen the docs.", thought: true }])
  assert.deepEqual(p.push(piece({ type: 'content_block_delta', index: 1, delta: { type: 'signature_delta', signature: 'x' } })), [])
  // Tool input comes in pieces too; it is said once whole, not as it comes.
  assert.deepEqual(p.push(piece({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't', name: 'Bash', input: {} } })), [])
  assert.deepEqual(p.push(piece({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"a' } })), [])
  assert.deepEqual(p.push(piece({ type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } })), [])
  assert.deepEqual(p.push(piece(text('Next'))), [{ type: 'partial', text: 'Next' }])
})

test('ClaudeCodeDriver asks for thinking text, then sends the prompt, both as stream-json input', async () => {
  let written = ''
  const spawn: SpawnLike = () => {
    const child = {
      stdout: Readable.from([JSON.stringify({ type: 'result', subtype: 'success', result: 'ok' }) + '\n']),
      stderr: Readable.from([]),
      stdin: new Writable({ write: (c, _e, cb) => { written += String(c); cb() } }),
      pid: 1,
      kill: () => true,
      on(event: string, cb: (...a: unknown[]) => void) {
        if (event === 'close') setTimeout(() => cb(0, null), 5)
        return child
      },
    }
    return child as unknown as SpawnedProcess
  }
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: process.cwd() })
  await session.prompt('Fix the bug')
  const [control, message] = written.trim().split('\n').map(l => JSON.parse(l))
  assert.deepEqual(control.request, { subtype: 'set_max_thinking_tokens', max_thinking_tokens: null, thinking_display: 'summarized' })
  assert.deepEqual(message, { type: 'user', message: { role: 'user', content: 'Fix the bug' } })

  // A sentence added after the prompt goes to the agent with it, and the start event names it apart.
  written = ''
  const events: DriverEvent[] = []
  const told = await new ClaudeCodeDriver({ spawn }).start({ cwd: process.cwd(), onEvent: e => events.push(e) })
  await told.prompt('Fix the bug', { added: 'Commit your work.' })
  assert.deepEqual(JSON.parse(written.trim().split('\n')[1]!).message, { role: 'user', content: 'Fix the bug\n\nCommit your work.' })
  assert.deepEqual(events.find(e => e.type === 'start'), { type: 'start', prompt: 'Fix the bug', added: 'Commit your work.' })

  // A text attached to the prompt goes between the two, and the start event names it apart too.
  written = ''
  const handed: DriverEvent[] = []
  const given = await new ClaudeCodeDriver({ spawn }).start({ cwd: process.cwd(), onEvent: e => handed.push(e) })
  await given.prompt('/answer-comments', { attached: [{ text: 'Found:\n[1]', plugin: '@openagt/automations' }, { text: 'Brings comments.' }], found: 'Found:\n[1]', added: 'Commit your work.' })
  assert.deepEqual(JSON.parse(written.trim().split('\n')[1]!).message, { role: 'user', content: '/answer-comments\n\nFound:\n[1]\n\nBrings comments.\n\nCommit your work.' })
  // What the scheduler's check found, named apart as well: the agent reads it only in the attached text.
  assert.deepEqual(handed.find(e => e.type === 'start'), { type: 'start', prompt: '/answer-comments', attached: 'Found:\n[1]\n\nBrings comments.', attachedParts: [{ length: 10, plugin: '@openagt/automations' }, { length: 16 }], found: 'Found:\n[1]', added: 'Commit your work.' })
})

test('a prompt with images goes as image blocks, then its words; the start event names the images, and one no longer kept is said in words', async () => {
  const home = mkdtempSync(join(tmpdir(), 'claude-images-'))
  const was = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = home
  try {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const kept = await keepImage('image/png', png)
    assert.ok(kept.ok)
    const gone = `${'e'.repeat(64)}.jpg`
    let written = ''
    const spawn: SpawnLike = () => {
      const child = {
        stdout: Readable.from([JSON.stringify({ type: 'result', subtype: 'success', result: 'It says hello.' }) + '\n']),
        stderr: Readable.from([]),
        stdin: new Writable({ write: (c, _e, cb) => { written += String(c); cb() } }),
        pid: 1,
        kill: () => true,
        on(event: string, cb: (...a: unknown[]) => void) {
          if (event === 'close') setTimeout(() => cb(0, null), 5)
          return child
        },
      }
      return child as unknown as SpawnedProcess
    }
    const events: DriverEvent[] = []
    const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: process.cwd(), onEvent: e => events.push(e) })
    await session.prompt('What word is in it?', { images: [kept.name, gone], added: 'Commit your work.' })
    assert.deepEqual(JSON.parse(written.trim().split('\n')[1]!).message, {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } },
        { type: 'text', text: '(An image sent with this message is no longer on this computer.)' },
        { type: 'text', text: 'What word is in it?\n\nCommit your work.' },
      ],
    })
    assert.deepEqual(events.find(e => e.type === 'start'), { type: 'start', prompt: 'What word is in it?', added: 'Commit your work.', images: [kept.name, gone] })

    // Handed over mid-turn, a message's images go in its own user line, and its landing names them.
    const parser = new StreamJsonParser()
    const lines: Record<string, unknown>[] = []
    parser.talk({ write: line => void lines.push(JSON.parse(line) as Record<string, unknown>), end: () => {} })
    parser.steer({ id: 'm1', text: 'And this?', words: 'And this?', images: [kept.name] })
    assert.deepEqual((lines[0]!['message'] as { content: unknown }).content, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } }, { type: 'text', text: 'And this?' }])
    assert.deepEqual(parser.push(JSON.stringify({ type: 'user', isReplay: true, uuid: lines[0]!['uuid'], message: { role: 'user', content: 'And this?' }, session_id: 's1' })).filter(e => e.type !== 'agent-provider-session'), [{ type: 'steered', text: 'And this?', id: 'm1', images: [kept.name] }])

    // With no words, the images go alone: the model's API refuses an empty text.
    parser.steer({ id: 'm2', text: '', words: '', images: [kept.name] })
    assert.deepEqual((lines[1]!['message'] as { content: unknown }).content, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } }])
  } finally {
    if (was === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = was
    rmSync(home, { recursive: true, force: true })
  }
})

test('StreamJsonParser pulls token + cost usage off the result line (#322)', () => {
  const p = new StreamJsonParser()
  p.push(
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      result: 'done',
      session_id: 's',
      total_cost_usd: 0.1234,
      usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 900, cache_creation_input_tokens: 50 },
    }),
  )
  assert.deepEqual(p.result(), {
    text: 'done',
    agentProviderSessionId: 's',
    usage: { costUsd: 0.1234, costSoFar: true, inputTokens: 100, outputTokens: 40, cacheReadTokens: 900, cacheCreationTokens: 50 },
  })
})

test('how full the conversation is comes from the last model call, not from the turn\'s total', () => {
  const p = new StreamJsonParser()
  const call = (input: number, cacheRead: number, output: number) =>
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: input, cache_read_input_tokens: cacheRead, output_tokens: output } } })
  // Two calls of one turn, over one growing conversation: the second is how full it is now.
  p.push(call(100, 20_000, 500))
  p.push(call(100, 40_000, 300))
  p.push(JSON.stringify({ type: 'result', subtype: 'success', result: 'done', session_id: 's', usage: { input_tokens: 200, output_tokens: 800, cache_read_input_tokens: 60_000, cache_creation_input_tokens: 0 } }))
  // The turn's own totals are what it cost; 40_400 is what the window holds, not 61_000.
  assert.equal(p.result().usage?.contextTokens, 40_400)
  assert.equal(p.result().usage?.cacheReadTokens, 60_000)
})

test('how full the conversation is, said after each model call while the turn goes on; a subagent\'s calls and a call said again say nothing', () => {
  const p = new StreamJsonParser()
  const call = (id: string, cacheRead: number, parent: string | null = null) =>
    JSON.stringify({ type: 'assistant', parent_tool_use_id: parent, message: { id, content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 100, cache_read_input_tokens: cacheRead, output_tokens: 300 } } })
  const context = (line: string) => p.push(line).filter(e => e.type === 'context')
  assert.deepEqual(context(call('m1', 20_000)), [{ type: 'context', tokens: 20_400 }])
  // A call's next block repeats its usage: nothing new to say.
  assert.deepEqual(context(call('m1', 20_000)), [])
  assert.deepEqual(context(call('s1', 90_000, 'toolu_a')), [])
  assert.deepEqual(context(call('m2', 40_000)), [{ type: 'context', tokens: 40_400 }])
})

test('the tokens a turn went through are what its model calls wrote, its subagents\' too, not what each read again', () => {
  const p = new StreamJsonParser()
  const call = (id: string, cacheRead: number, output: number, parent: string | null = null) =>
    JSON.stringify({ type: 'assistant', parent_tool_use_id: parent, message: { id, content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 100, cache_read_input_tokens: cacheRead, output_tokens: output } } })
  const tokens = (line: string) => p.push(line).filter(e => e.type === 'tokens')
  assert.deepEqual(tokens(call('m1', 120_000, 300)), [{ type: 'tokens', tokens: 300 }])
  // A call's next block repeats its usage: nothing new to say.
  assert.deepEqual(tokens(call('m1', 120_000, 300)), [])
  assert.deepEqual(tokens(call('s1', 30_000, 200, 'toolu_a')), [{ type: 'tokens', tokens: 500 }])
  // Not 270_600: the conversation each call read is the context, not work done.
  assert.deepEqual(tokens(call('m2', 121_000, 450)), [{ type: 'tokens', tokens: 950 }])
})

test('StreamJsonParser leaves usage off when the result line reports none (#322)', () => {
  const p = new StreamJsonParser()
  p.push(JSON.stringify({ type: 'result', subtype: 'success', result: 'done', session_id: 's' }))
  assert.deepEqual(p.result(), { text: 'done', agentProviderSessionId: 's' })
})

test('StreamJsonParser omits costUsd (never 0) when tokens report but no price (#540)', () => {
  const p = new StreamJsonParser()
  p.push(
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      result: 'done',
      session_id: 's',
      usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 900, cache_creation_input_tokens: 50 },
    }),
  )
  const { usage } = p.result()
  // Tokens surface; costUsd is absent (unknown), not 0 (which the budget gate reads as free).
  assert.equal(usage?.costUsd, undefined)
  assert.equal(Object.prototype.hasOwnProperty.call(usage, 'costUsd'), false)
  assert.deepEqual(usage, { inputTokens: 100, outputTokens: 40, cacheReadTokens: 900, cacheCreationTokens: 50 })
})

test('StreamJsonParser announces the session id once, re-announcing only a change (#1322)', () => {
  const p = new StreamJsonParser()
  assert.deepEqual(p.push(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'a' })), [{ type: 'agent-provider-session', agentProviderSessionId: 'a' }])
  // Every subsequent line repeats the id; repeating the announcement would be noise.
  assert.deepEqual(p.push(JSON.stringify({ type: 'system', subtype: 'other', session_id: 'a' })), [])
  assert.deepEqual(p.push(JSON.stringify({ type: 'system', subtype: 'other', session_id: 'b' })), [{ type: 'agent-provider-session', agentProviderSessionId: 'b' }])
})

test('StreamJsonParser announces the model the CLI says the turn runs on, off its first line', () => {
  const p = new StreamJsonParser()
  assert.deepEqual(p.push(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'a', model: 'claude-opus-5-5' })), [
    { type: 'agent-provider-session', agentProviderSessionId: 'a' },
    { type: 'model', model: 'claude-opus-5-5' },
  ])
  // Only the init line says it; another line naming a model is not the turn's.
  assert.deepEqual(p.push(JSON.stringify({ type: 'system', subtype: 'other', session_id: 'a', model: 'x' })), [])
})

test('a logged session\'s card names the model Claude Code ran, not the alias it was given; the diary has no line for it', async () => {
  const { mkdtemp, readFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'claude-model-card-'))
  try {
    const spawn: SpawnLike = fakeSpawn([
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5' }),
      JSON.stringify({ type: 'result', result: 'ok', session_id: 's1' }),
    ])
    const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: dir, log: { dir, card: { id: 'r1', model: 'opus' } } })
    await session.prompt('go', { model: 'opus' })
    await session.log!.settled()
    assert.equal(JSON.parse(await readFile(join(dir, 'r1.json'), 'utf8')).model, 'claude-opus-5-5')
    const kinds = (await readFile(join(dir, 'r1.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line).kind)
    assert.ok(!kinds.includes('model'), kinds.join(' '))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a logged session's card says how hard the model thinks: the effort picked, else the one Claude Code's settings set, the copy's before the person's, whose own are left out with skills off; none when no file sets one", async () => {
  const { mkdtemp, mkdir, readFile, rm, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = await mkdtemp(join(tmpdir(), 'claude-effort-'))
  const cwd = join(root, 'ws')
  const home = join(root, 'home')
  const settings = async (dir: string, file: string, level: string) => {
    await mkdir(join(dir, '.claude'), { recursive: true })
    await writeFile(join(dir, '.claude', file), JSON.stringify({ effortLevel: level }))
  }
  try {
    assert.equal((await claudeSaved({ cwd, home, user: true })).effort('claude-opus-5-5'), undefined, 'no file sets one: Claude Code does not say its default')
    await settings(home, 'settings.json', 'high')
    assert.equal((await claudeSaved({ cwd, home, user: true })).effort('claude-opus-5-5'), 'high')
    assert.equal((await claudeSaved({ cwd, home, user: false })).effort('claude-opus-5-5'), undefined, "skills off leaves the person's own settings out")
    await settings(cwd, 'settings.json', 'low')
    assert.equal((await claudeSaved({ cwd, home, user: true })).effort('claude-opus-5-5'), 'low', "the project's before the person's")
    await settings(cwd, 'settings.local.json', 'max')
    assert.equal((await claudeSaved({ cwd, home, user: false })).effort('claude-opus-5-5'), 'max', 'the local before the project')

    // A model's own level goes before the one for every model, and `default` is no model.
    await writeFile(join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ model: 'default', effortLevel: 'low', modelSettings: { 'claude-opus-5-5': { effortLevel: 'max' } } }))
    const saved = await claudeSaved({ cwd, home, user: true })
    assert.deepEqual([saved.effort('claude-opus-5-5'), saved.effort('claude-fable-5-2'), saved.model], ['max', 'low', undefined])
    await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'opus' }))
    await writeFile(join(cwd, '.claude', 'settings.json'), 'not json')
    assert.equal((await claudeSaved({ home, user: true })).model, 'opus')
    assert.equal((await claudeSaved({ cwd, home, user: true })).effort('claude-opus-5-5'), 'max', 'a file that is not settings is passed over')

    const lines = [JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5' }), JSON.stringify({ type: 'result', result: 'ok', session_id: 's1' })]
    const logged = async (id: string, effort?: string) => {
      const session = await new ClaudeCodeDriver({ spawn: fakeSpawn(lines), env: { HOME: home } }).start({ cwd, log: { dir: root, card: { id } } })
      await session.prompt('go', effort !== undefined ? { effort } : {})
      await session.log!.settled()
      return JSON.parse(await readFile(join(root, `${id}.json`), 'utf8')).effort as string | undefined
    }
    assert.equal(await logged('r1'), 'max', 'none picked: the settings')
    assert.equal(await logged('r2', 'medium'), 'medium', 'the one picked')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('StreamJsonParser ignores non-JSON noise and falls back to assistant text', () => {
  const p = new StreamJsonParser()
  assert.deepEqual(p.push('some banner line'), [])
  // `null` is valid JSON, so it survives the parse and used to throw on the first field read —
  // inside a readline handler, which takes OpenAgent and every live agent with it.
  assert.deepEqual(p.push('null'), [])
  p.push(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'partial' }] } }))
  assert.deepEqual(p.result(), { text: 'partial' })
})

// A fake process that streams the given stream-json lines then closes.
function fakeSpawn(lines: string[], code = 0, stderr = ''): SpawnLike {
  return () => {
    const stdout = Readable.from([lines.map(l => l + '\n').join('')])
    const stderrStream = Readable.from(stderr ? [stderr] : [])
    const stdin = new Writable({ write: (_c, _e, cb) => cb() })
    const proc: SpawnedProcess = {
      stdout,
      stderr: stderrStream,
      stdin,
      on(event, listener) {
        if (event === 'close') stdout.on('end', () => (listener as (c: number | null) => void)(code))
        return proc
      },
      kill: () => undefined,
    }
    return proc
  }
}

test('runAgentProviderTurn with the Claude parser drives a fake process and returns the final turn', async () => {
  const events: DriverEvent[] = []
  const lines = [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 's9' }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } }),
    JSON.stringify({ type: 'result', subtype: 'success', result: 'built it', session_id: 's9' }),
  ]
  const turn = await runAgentProviderTurn({
    bin: 'claude',
    args: ['-p'],
    cwd: '/ws',
    env: {},
    prompt: 'build',
    spawn: fakeSpawn(lines),
    emit: e => events.push(e),
    signals: [],
    parser: new StreamJsonParser(),
    driver: 'claude-code',
  })
  assert.deepEqual(turn, { text: 'built it', agentProviderSessionId: 's9' })
  assert.equal(events[0]!.type, 'start')
  assert.ok(events.some(e => e.type === 'action' && e.label === 'Bash'))
  assert.equal(events.at(-1)!.type, 'result')
})

test('runAgentProviderTurn with the Claude parser rejects on a non-zero exit with no result text', async () => {
  await assert.rejects(
    () =>
      runAgentProviderTurn({
        bin: 'claude',
        args: [],
        cwd: '/ws',
        env: {},
        prompt: 'x',
        spawn: fakeSpawn([], 1, 'boom'),
        emit: () => {},
        signals: [],
        parser: new StreamJsonParser(),
        driver: 'claude-code',
      }),
    /boom/,
  )
})

test('runAgentProviderTurn with the Claude parser rejects on a non-zero exit even when the agent streamed text', async () => {
  const events: DriverEvent[] = []
  const lines = [JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'started building' }] } })]
  await assert.rejects(
    () =>
      runAgentProviderTurn({
        bin: 'claude',
        args: [],
        cwd: '/ws',
        env: {},
        prompt: 'x',
        spawn: fakeSpawn(lines, 1),
        emit: e => events.push(e),
        signals: [],
        parser: new StreamJsonParser(),
        driver: 'claude-code',
      }),
    /exited \(1\): started building/,
  )
  assert.equal(events.at(-1)!.type, 'error')
  assert.ok(!events.some(e => e.type === 'result'))
})

test('a turn Claude Code says failed gives its reason, not what a hook printed nor the last thing the agent said', async () => {
  const why = async (result: Record<string, unknown>, stderr = '') => {
    const lines = [JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Now I update the README.' }] } }), JSON.stringify({ type: 'result', ...result })]
    const session = await new ClaudeCodeDriver({ spawn: fakeSpawn(lines, 1, stderr) }).start({ cwd: '/ws' })
    return session.prompt('x').then(() => assert.fail('it failed'), (err: unknown) => (err as { reason: string }).reason)
  }
  const hook = 'SessionEnd hook [notify-send done] failed: notify-send: command not found'
  assert.equal(await why({ subtype: 'success', is_error: true, result: 'API Error: 500 Internal server error' }, hook), 'API Error: 500 Internal server error')
  assert.equal(await why({ subtype: 'error_during_execution', is_error: true, errors: ['[ede_diagnostic] result_type=user', 'Tool execution failed: EACCES'] }), 'Tool execution failed: EACCES')
  // It says no reason: what it printed is one.
  assert.equal(await why({ subtype: 'error_during_execution', is_error: true, errors: ['[ede_diagnostic] result_type=user'] }, 'Out of space.'), 'Out of space.')
})

test('an answer that comes only with the turn’s end is said: the one of a skill its command runs in a subagent', () => {
  const p = new StreamJsonParser()
  const done = (result: string, fields: object = {}) => p.push(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, ...fields }))
  assert.deepEqual(done('29 files.'), [{ type: 'text', text: '29 files.' }])
  // Said already, or none, or why it failed, which the turn's error says.
  p.push(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'All done.' }] } }))
  assert.deepEqual(done('All done.'), [])
  assert.deepEqual(done(''), [])
  assert.deepEqual(done('API Error: 500', { is_error: true }), [])
})

test('ClaudeCodeDriver builds correct CLI args (permission mode, system, model)', async () => {
  let captured: string[] = []
  const spawn: SpawnLike = (_cmd, args) => {
    captured = [...args]
    return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(_cmd, args, { cwd: '/ws', env: {} })
  }
  const driver = new ClaudeCodeDriver({ spawn })
  const session = await driver.start({ cwd: '/ws', system: 'You are a Vike expert' })
  await session.prompt('go', { model: 'claude-haiku-4-5-20251001' })
  assert.deepEqual(captured.slice(0, 7), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'])
  assert.ok(captured.includes('--permission-mode'))
  assert.ok(captured.includes('acceptEdits'))
  assert.ok(captured.includes('--append-system-prompt'))
  assert.ok(captured.includes('You are a Vike expert'))
  assert.ok(captured.includes('--model'))
  assert.ok(captured.includes('claude-haiku-4-5-20251001'))
})

test("each prompt's process runs on that prompt's model and effort: a resumed conversation goes on with another (#3004)", async () => {
  const spawned: string[][] = []
  const spawn: SpawnLike = (_cmd, args) => {
    spawned.push([...args])
    return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok', session_id: 's1' })])(_cmd, args, { cwd: '/ws', env: {} })
  }
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws' })
  await session.prompt('build it', { model: 'opus', effort: 'high' })
  await session.prompt('go on', { resume: true, model: 'fable' })
  const said = (args: string[], flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
  assert.deepEqual(spawned.map(args => [said(args, '--model'), said(args, '--effort'), said(args, '--resume')]), [
    ['opus', 'high', undefined],
    ['fable', undefined, 's1'],
  ])
})

test("ClaudeCodeDriver gives the CLI the folder of a session's skills, in every conversation, and none when they are where it starts", async () => {
  const captured: string[][] = []
  const spawn: SpawnLike = (cmd, args) => {
    captured.push([...args])
    return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok', session_id: 's-1' })])(cmd, args, { cwd: '/ws', env: {} })
  }
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws', skillsFolder: '/ws/.branches/agent-r1' })
  await session.prompt('go')
  await session.prompt('go on', { resume: true })
  for (const args of captured) assert.equal(args[args.indexOf('--add-dir') + 1], '/ws/.branches/agent-r1')
  assert.equal(captured.length, 2)
  await (await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws' })).prompt('go')
  assert.ok(!captured[2]!.includes('--add-dir'))
})

test('ClaudeCodeDriver tells the CLI how hard to think when the caller asked, and says nothing when it did not', async () => {
  const run = async (effort?: string): Promise<string[]> => {
    let captured: string[] = []
    const spawn: SpawnLike = (_cmd, args) => {
      captured = [...args]
      return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(_cmd, args, { cwd: '/ws', env: {} })
    }
    const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws' })
    await session.prompt('go', effort !== undefined ? { effort } : {})
    return captured
  }
  const asked = await run('high')
  assert.deepEqual(asked.slice(asked.indexOf('--effort'), asked.indexOf('--effort') + 2), ['--effort', 'high'])
  assert.ok(!(await run()).includes('--effort'), 'the CLI thinks as it does by default')
})

test("ClaudeCodeDriver caps a session's context as Claude Code's auto-compact window, prompt by prompt; a model known to hold no more, and no cap, are left to the CLI", async () => {
  const run = async (model: string | undefined, ...caps: (number | undefined)[]): Promise<string[][]> => {
    const captured: string[][] = []
    const spawn: SpawnLike = (_cmd, args) => {
      captured.push([...args])
      return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(_cmd, args, { cwd: '/ws', env: {} })
    }
    const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws' })
    for (const cap of caps) await session.prompt('go', { ...(model !== undefined ? { model } : {}), ...(cap !== undefined ? { contextCap: cap } : {}) })
    return captured.map(args => {
      const at = args.indexOf('--autocompact')
      return at === -1 ? [] : args.slice(at, at + 2)
    })
  }
  assert.deepEqual(await run('claude-opus-5-5', 500_000), [['--autocompact', '500000']])
  assert.deepEqual(await run(undefined, 500_000), [['--autocompact', '500000']], 'the CLI’s default model')
  assert.deepEqual(await run('claude-sonnet-4-5-20250929', 500_000), [[]], 'a 200k model')
  assert.deepEqual(await run('claude-opus-5-5', undefined), [[]], 'the full window')
  assert.deepEqual(await run('claude-opus-5-5', 500_000, 200_000, undefined), [['--autocompact', '500000'], ['--autocompact', '200000'], []], 'each prompt’s process with the cap it goes with')
})

test('a session with nothing to do in its folder is started with no tools, no MCP servers and no CLAUDE.md', async () => {
  const run = async (noTools?: boolean): Promise<{ args: string[]; env: NodeJS.ProcessEnv }> => {
    let captured: { args: string[]; env: NodeJS.ProcessEnv } = { args: [], env: {} }
    const spawn: SpawnLike = (_cmd, args, opts) => {
      captured = { args: [...args], env: opts.env ?? {} }
      return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(_cmd, args, { cwd: '/ws', env: {} })
    }
    const driver = new ClaudeCodeDriver({ spawn, env: { HOME: '/home/me' }, mcpServers: { memory: { command: 'memory-server' } } })
    const session = await driver.start({ cwd: '/ws', ...(noTools !== undefined ? { noTools } : {}) })
    await session.prompt('go')
    return captured
  }
  // The tools and the servers behind them are most of what such a turn sends, and a model with no
  // tool cannot go looking for the files the words it is naming happen to mention.
  const bare = await run(true)
  assert.deepEqual(bare.args.slice(bare.args.indexOf('--tools'), bare.args.indexOf('--tools') + 2), ['--tools', ''])
  assert.ok(bare.args.includes('--strict-mcp-config'))
  assert.ok(!bare.args.includes('--mcp-config'), 'no servers either, so none are written')
  assert.ok(bare.args.includes('--no-session-persistence'), 'and nobody goes back to it, so it is not saved')
  // Nor the person's instructions: a small model naming a session answered from them ("Ubuntu dev box
  // pnpm") rather than from the words it was given.
  assert.equal(bare.env['CLAUDE_CODE_DISABLE_CLAUDE_MDS'], '1')
  assert.equal(bare.env['HOME'], '/home/me', 'the rest of its environment is the driver’s')
  // Every other session is started as it always was.
  const usual = await run()
  assert.ok(!usual.args.includes('--tools'))
  assert.ok(!usual.args.includes('--strict-mcp-config'))
  assert.ok(!usual.args.includes('--no-session-persistence'))
  assert.ok(usual.args.includes('--mcp-config'))
  assert.equal(usual.env['CLAUDE_CODE_DISABLE_CLAUDE_MDS'], undefined)
})

test("a turn on an added account has the MCP servers the person set up for themselves, which Claude Code keeps with their own login; one on that login is handed none", async () => {
  const home = mkdtempSync(join(tmpdir(), 'claude-own-servers-'))
  try {
    const servers = { 'chrome-devtools': { command: 'chrome-devtools-mcp' } }
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'u' }, mcpServers: servers }))
    const env = { HOME: home }
    const given: unknown[] = []
    const spawn: SpawnLike = (cmd, args, opts) => {
      const at = args.indexOf('--mcp-config')
      given.push(at < 0 ? undefined : JSON.parse(readFileSync(args[at + 1]!, 'utf8')))
      return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(cmd, args, opts)
    }
    for (const account of [{ name: 'Work', login: 'acct-000000000000a0b1' }, { name: 'You' }]) {
      const session = await new ClaudeCodeDriver({ spawn, env: accountEnv(account, env) }).start({ cwd: '/ws' })
      await session.prompt('go')
      await session.dispose?.()
    }
    assert.deepEqual(given, [{ mcpServers: servers }, undefined])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('ClaudeCodeDriver omits --mcp-config when no mcpServers are configured', async () => {
  let captured: string[] = []
  const spawn: SpawnLike = (_cmd, args) => {
    captured = [...args]
    return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(_cmd, args, { cwd: '/ws', env: {} })
  }
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws' })
  await session.prompt('go')
  assert.ok(!captured.includes('--mcp-config'))
})

test('ClaudeCodeDriver writes an --mcp-config file for mcpServers and cleans it up on dispose', async () => {
  let captured: string[] = []
  const spawn: SpawnLike = (_cmd, args) => {
    captured = [...args]
    return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(_cmd, args, { cwd: '/ws', env: {} })
  }
  const mcpServers = { 'chrome-devtools': { command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] } }
  const session = await new ClaudeCodeDriver({ spawn, mcpServers }).start({ cwd: '/ws' })
  await session.prompt('go')
  const idx = captured.indexOf('--mcp-config')
  assert.ok(idx >= 0)
  const configPath = captured[idx + 1]!
  assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')), { mcpServers })
  // The path is stable across prompts in the same session (written once).
  const first = [...captured]
  await session.prompt('again')
  assert.equal(captured[captured.indexOf('--mcp-config') + 1], first[first.indexOf('--mcp-config') + 1])
  await session.dispose()
  assert.ok(!existsSync(configPath))
})

test('ClaudeCodeSession resumes the same session for a chat turn (#714)', async () => {
  let captured: string[] = []
  const spawn: SpawnLike = (_cmd, args) => {
    captured = [...args]
    // The turn reports its session id, which the session retains for a later --resume.
    return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok', session_id: 'sess-1' })])(_cmd, args, { cwd: '/ws', env: {} })
  }
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws', system: 'You are a Vike expert' })
  // A normal turn: fresh, appends the system prompt, no --resume yet.
  await session.prompt('go')
  assert.ok(!captured.includes('--resume'))
  assert.ok(captured.includes('--append-system-prompt'))
  // A chat message resumes the captured session and skips the redundant system append.
  await session.prompt('also add dark mode', { resume: true })
  assert.equal(captured[captured.indexOf('--resume') + 1], 'sess-1')
  assert.ok(!captured.includes('--append-system-prompt'))
})

test('a first turn that fails has begun a conversation, which the next message goes on with', async () => {
  const seen: string[][] = []
  const spawn: SpawnLike = (cmd, args, opts) => {
    seen.push([...args])
    return fakeSpawn([JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' }), JSON.stringify({ type: 'result', subtype: 'success', is_error: seen.length === 1, result: 'API Error: 529' })], seen.length === 1 ? 1 : 0)(cmd, args, opts)
  }
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws' })
  await assert.rejects(session.prompt('go'), /529/)
  await session.prompt('go on', { resume: true })
  assert.equal(seen[1]![seen[1]!.indexOf('--resume') + 1], 'sess-1')
})

test('ClaudeCodeSession seeds a given session id so the opening prompt resumes it (#720)', async () => {
  let captured: string[] = []
  const spawn: SpawnLike = (_cmd, args) => {
    captured = [...args]
    return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok', session_id: 'sess-42' })])(_cmd, args, { cwd: '/ws', env: {} })
  }
  // A finished agent's session id is threaded in at start; the very first `resume` prompt continues it.
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws', system: 'framing', resumeAgentProviderSessionId: 'sess-42' })
  await session.prompt('keep going', { resume: true })
  assert.equal(captured[captured.indexOf('--resume') + 1], 'sess-42')
  assert.ok(!captured.includes('--append-system-prompt')) // the resumed transcript already carries its framing
})

test('ClaudeCodeSession says a conversation the CLI no longer has is gone, and sends nothing of the refused turn (#778)', async () => {
  const calls: string[][] = []
  const spawn: SpawnLike = (_cmd, args, options) => {
    calls.push([...args])
    // The CLI's own answer, as claude 2.1.304 gives it: the line on stderr, an error result on stdout.
    return fakeSpawn([JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, session_id: 'sess-42' })], 1, 'No conversation found with session ID: sess-42')(_cmd, args, options)
  }
  const events: DriverEvent[] = []
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws', system: 'framing', resumeAgentProviderSessionId: 'sess-42', onEvent: e => events.push(e) })

  await assert.rejects(session.prompt('keep going', { resume: true }), (err: unknown) => err instanceof ConversationGoneError && err.agentProviderSessionId === 'sess-42')
  assert.equal(calls.length, 1, 'no second try: going on without the conversation is the caller\'s')
  assert.equal(events.length, 0, 'not the message, not the dead id, not the error')
})

test('ClaudeCodeSession does not retry a turn that failed for any other reason (#778)', async () => {
  const calls: string[][] = []
  const spawn: SpawnLike = (_cmd, args, options) => {
    calls.push([...args])
    return fakeSpawn([], 1, 'boom')(_cmd, args, options)
  }
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws', system: 'framing', resumeAgentProviderSessionId: 'sess-42' })
  await assert.rejects(session.prompt('keep going', { resume: true }), /boom/)
  assert.equal(calls.length, 1)
})

test('ClaudeCodeSession runs a fresh turn when resume is asked with no prior session (#714)', async () => {
  let captured: string[] = []
  const spawn: SpawnLike = (_cmd, args) => {
    captured = [...args]
    return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(_cmd, args, { cwd: '/ws', env: {} })
  }
  const session = await new ClaudeCodeDriver({ spawn }).start({ cwd: '/ws', system: 'framing' })
  await session.prompt('hi', { resume: true })
  assert.ok(!captured.includes('--resume'))
  assert.ok(captured.includes('--append-system-prompt'))
})

test('StreamJsonParser surfaces the rate-limit telemetry the agent emits per turn (#517)', () => {
  const p = new StreamJsonParser()
  // Real payload shape, captured from `claude -p --output-format stream-json`.
  const events = p.push(
    JSON.stringify({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        resetsAt: 1784079000,
        rateLimitType: 'five_hour',
        overageStatus: 'rejected',
        isUsingOverage: false,
      },
      session_id: 'sess-1',
    }),
  )
  assert.deepEqual(events, [
    // The first sighting of the id announces it (#1322)…
    { type: 'agent-provider-session', agentProviderSessionId: 'sess-1' },
    // …and the telemetry converts, seconds in, millis out.
    { type: 'rate-limit', limit: { status: 'allowed', window: 'five_hour', resetsAt: 1784079000_000 } },
  ])
  // Telemetry must not disturb the turn itself.
  assert.deepEqual(p.result(), { text: '', agentProviderSessionId: 'sess-1' })
})

test('StreamJsonParser passes through rate-limit values it has never seen (#517)', () => {
  const p = new StreamJsonParser()
  // We have only ever observed status=allowed / window=five_hour. An unknown
  // value is the signal we are capturing for, so it must not be dropped.
  const events = p.push(
    JSON.stringify({
      type: 'rate_limit_event',
      rate_limit_info: { status: 'allowed_warning', resetsAt: 1784079000, rateLimitType: 'seven_day_opus' },
    }),
  )
  assert.deepEqual(events, [
    { type: 'rate-limit', limit: { status: 'allowed_warning', window: 'seven_day_opus', resetsAt: 1784079000_000 } },
  ])
})

test("a message that says the limit was hit says when it frees, with no rate_limit_event beside it", () => {
  const p = new StreamJsonParser()
  p.push(JSON.stringify({ type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: "You've hit your limit" }] }, api_error_params: { rate_limit_info: { status: 'rejected', resetsAt: 1_795_000_000 } } }))
  const { limited, resetsAt } = p.accountReading(true)
  assert.deepEqual({ limited, resetsAt }, { limited: true, resetsAt: 1_795_000_000_000 })
})

test('StreamJsonParser stays silent on a malformed rate_limit_event (#517)', () => {
  const p = new StreamJsonParser()
  // Reporting a bogus reset time is worse than reporting nothing.
  assert.deepEqual(p.push(JSON.stringify({ type: 'rate_limit_event' })), [])
  assert.deepEqual(p.push(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: null })), [])
  assert.deepEqual(
    p.push(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour' } })),
    [],
  )
  assert.deepEqual(
    p.push(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: 'soon' } })),
    [],
  )
})

test('a session that keeps a log names its diary in the agent environment; one without does not', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'claude-diary-env-'))
  try {
    const seen: NodeJS.ProcessEnv[] = []
    const spawn: SpawnLike = (cmd, args, opts) => {
      seen.push(opts.env)
      return fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(cmd, args, opts)
    }
    const driver = new ClaudeCodeDriver({ spawn, env: { KEEP: '1' } })
    const logged = await driver.start({ cwd: dir, log: { dir, card: { id: 'r1' } } })
    await logged.prompt('go')
    await logged.log!.settled()
    await (await driver.start({ cwd: dir })).prompt('go')
    assert.deepEqual(seen[0], { KEEP: '1', AGENT_DIARY: join(dir, 'r1.jsonl') })
    assert.deepEqual(seen[1], { KEEP: '1' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/** Runs one turn on a Claude Code driver with `opts`, and answers the arguments and the environment Claude Code was spawned with. */
async function spawnedWith(opts: ConstructorParameters<typeof ClaudeCodeDriver>[0], env?: Record<string, string>): Promise<{ args: string[]; env: NodeJS.ProcessEnv }> {
  let seen: { args: string[]; env: NodeJS.ProcessEnv } | undefined
  const spawn: SpawnLike = (cmd, args, spawnOpts) => ((seen = { args: [...args], env: spawnOpts.env ?? {} }), fakeSpawn([JSON.stringify({ type: 'result', result: 'ok' })])(cmd, args, spawnOpts))
  const session = await new ClaudeCodeDriver({ ...opts, spawn }).start({ cwd: '/ws', ...(env !== undefined ? { env } : {}) })
  await session.prompt('go')
  return seen!
}

test("a session's agent gets the session's own variables on top of the driver's environment, and the person's setup still applies", async () => {
  const seen = await spawnedWith({ env: { KEEP: 'yes', GH_TOKEN: 'the-person' }, personal: { memory: false, connectors: true, skills: true } }, { GH_TOKEN: 'the-session' })
  assert.equal(seen.env['GH_TOKEN'], 'the-session')
  assert.equal(seen.env['KEEP'], 'yes')
  assert.equal(seen.env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'], '1')
})

test('ClaudeCodeDriver turns each part of the person\'s setup that is off into Claude Code\'s own switch, and only those', async () => {
  const none = await spawnedWith({ env: {} })
  assert.equal(none.env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'], undefined, 'no setup given: Claude Code as it is')
  assert.ok(!none.args.includes('--setting-sources'))
  const off = await spawnedWith({ env: { KEEP: 'yes' }, extraArgs: ['--x'], personal: { memory: false, connectors: false, skills: false } })
  assert.equal(off.env['KEEP'], 'yes', 'the caller\'s environment kept')
  assert.equal(off.env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'], '1')
  assert.equal(off.env['ENABLE_CLAUDEAI_MCP_SERVERS'], 'false')
  assert.deepEqual(off.args.slice(-3), ['--setting-sources', 'project,local', '--x'], 'the caller\'s own extra args kept')
  const memory = await spawnedWith({ env: {}, personal: { memory: true, connectors: false, skills: false } })
  assert.equal(memory.env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'], undefined)
  assert.equal(memory.env['ENABLE_CLAUDEAI_MCP_SERVERS'], 'false')
  const connectors = await spawnedWith({ env: {}, personal: { memory: false, connectors: true, skills: false } })
  assert.equal(connectors.env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'], '1')
  assert.equal(connectors.env['ENABLE_CLAUDEAI_MCP_SERVERS'], undefined)
  const skills = await spawnedWith({ env: {}, personal: { memory: false, connectors: false, skills: true } })
  assert.ok(!skills.args.includes('--setting-sources'))
})

test('claudeCodeReady asks claude: its JSON login flag, the login command, the install page', async () => {
  const answer = (auth: string) => (_bin: string, args: readonly string[]) => Promise.resolve({ ok: true, output: args[0] === '--version' ? '2.1.283' : auth })
  assert.deepEqual(await claudeCodeReady({ isRoot: () => false, probe: answer('{"loggedIn": true}') }), { problems: [], warnings: [] })
  assert.match((await claudeCodeReady({ isRoot: () => false, probe: answer('{"loggedIn": false}') })).problems[0]!, /claude auth login/)
  const missing = await claudeCodeReady({ isRoot: () => false, probe: () => Promise.resolve({ ok: false, output: '' }) })
  assert.match(missing.problems[0]!, /`claude` not found.*claude\.com\/claude-code/)
})

test('ClaudeCodeDriver reads the usage with the personal setup\'s environment switches', async () => {
  let env: NodeJS.ProcessEnv = {}
  const spawn: SpawnLike = (cmd, args, spawnOpts) => ((env = spawnOpts.env ?? {}), fakeSpawn(['{}'])(cmd, args, spawnOpts))
  await new ClaudeCodeDriver({ spawn, env: {}, personal: { memory: false, connectors: false, skills: false } }).readAccountUsage()
  assert.equal(env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'], '1')
  assert.equal(env['ENABLE_CLAUDEAI_MCP_SERVERS'], 'false')
})

// A fake `claude` started before its words: it answers once the user's message reaches its stdin,
// and does not exit after it, as the real one takes most of a second to. `said`: how it answers
// what it loaded (`get_context_usage`), then, once the model answers, what its MCP servers are
// (`mcp_status`); its turn is over after those answers, or before it names the servers when none are given.
function waitingClaude(written: string[], spawned: { args: string[]; env: NodeJS.ProcessEnv }[], said?: { context: object; servers?: object }): SpawnLike {
  return (_cmd, args, opts) => {
    spawned.push({ args: [...args], env: opts.env })
    const stdout = new PassThrough()
    const stdin = new Writable({
      write(chunk, _e, cb) {
        for (const line of String(chunk).split('\n').filter(Boolean)) {
          written.push(line)
          const sent = JSON.parse(line) as { type?: string; request_id?: string; request?: { subtype?: string } }
          const asked = sent.request?.subtype
          const answer = asked === 'get_context_usage' ? said?.context : asked === 'mcp_status' ? said?.servers : undefined
          if (answer) stdout.write(JSON.stringify({ type: 'control_response', response: { request_id: sent.request_id, ...answer } }) + '\n')
          if (said ? asked === 'get_context_usage' : sent.type === 'user') {
            stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'n1' }) + '\n')
            if (said) stdout.write(JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Fix flaky login test' }] }, session_id: 'n1' }) + '\n')
          }
          if (said ? asked === (said.servers ? 'mcp_status' : 'get_context_usage') : sent.type === 'user') {
            stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Fix flaky login test', session_id: 'n1' }) + '\n')
          }
        }
        cb()
      },
    })
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from([]),
      stdin,
      on(event, listener) {
        if (event === 'close') stdout.on('end', () => (listener as (c: number | null) => void)(0))
        return proc
      },
      kill: () => {
        stdout.end()
        return true
      },
    }
    return proc
  }
}

test('a ready prompt starts claude before its words, writes them when sent, and is over at its result line', async () => {
  const written: string[] = []
  const spawned: { args: string[]; env: NodeJS.ProcessEnv }[] = []
  const driver = new ClaudeCodeDriver({ spawn: waitingClaude(written, spawned) })
  const session = await driver.start({ cwd: '/empty', system: 'You name coding sessions.', noTools: true })
  const ready = session.ready!({ model: 'haiku' })
  assert.equal(spawned.length, 1, 'the process is started now')
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(!written.some(line => line.includes('"type":"user"')), 'no words before they are sent')
  assert.equal(ready.waiting, true)
  // The process never exits on its own here: the turn is over at the answer all the same.
  const turn = await ready.prompt('Name this: fix the flaky login test')
  assert.equal(turn.text, 'Fix flaky login test')
  const user = written.map(line => JSON.parse(line) as { type?: string; message?: { content?: string } }).find(line => line.type === 'user')
  assert.equal(user?.message?.content, 'Name this: fix the flaky login test')
  const args = spawned[0]!.args
  assert.deepEqual(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2), ['--model', 'haiku'])
  assert.ok(args.includes('--append-system-prompt'))
  assert.deepEqual(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2), ['--tools', ''])
  assert.equal(spawned[0]!.env['CLAUDE_CODE_DISABLE_CLAUDE_MDS'], '1', 'no CLAUDE.md for a session with no tools')
  ready.cancel()
})

test('a session with a log says what claude loaded for it: the instruction files, its MCP servers with what the agent read of their instructions, the skills with what their SKILL.md says, and the words put in its system prompt', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'claude-loaded-'))
  try {
    mkdirSync(join(cwd, '.claude', 'skills', 'deploy'), { recursive: true })
    const text = '---\nname: deploy\ndescription: Deploy the shop.\n---\n\n# Deploy\n'
    writeFileSync(join(cwd, '.claude', 'skills', 'deploy', 'SKILL.md'), text)
    const home = join(cwd, 'home')
    const loadedWith = async (said: { context: object; servers?: object } | undefined, log: boolean): Promise<{ events: DriverEvent[]; asked: boolean }> => {
      const written: string[] = []
      const events: DriverEvent[] = []
      const waiting = waitingClaude(written, [], said)
      // It exits once its stdin is closed.
      const spawn: SpawnLike = (...of) => {
        const proc = waiting(...of)
        ;(proc.stdin as Writable).on('finish', () => proc.kill())
        return proc
      }
      const session = await new ClaudeCodeDriver({ spawn, env: { HOME: home } }).start({ cwd, system: 'Give every wait a time limit.', onEvent: e => void events.push(e), ...(log ? { log: { dir: join(cwd, '.log'), card: { id: 'r1' } } } : {}) })
      assert.equal((await session.prompt('go')).text, 'Fix flaky login test')
      return { events: events.filter(e => e.type === 'loaded').slice(-1), asked: written.some(line => line.includes('get_context_usage') || line.includes('mcp_status')) }
    }
    const context = {
      subtype: 'success',
      response: {
        memoryFiles: [{ path: join(cwd, 'AGENTS.md'), type: 'Project', tokens: 12 }],
        skills: { skillFrontmatter: [{ name: 'deploy', source: 'projectSettings', path: join(cwd, '.claude', 'skills', 'deploy', 'SKILL.md'), tokens: 9 }, { name: 'init', source: 'built-in', tokens: 4 }] },
      },
    }
    const refused = { subtype: 'error', error: 'Unsupported control request subtype' }
    const servers = { subtype: 'success', response: { mcpServers: [{ name: 'docs', status: 'connected' }, { name: 'slow', status: 'pending' }, { name: 'linear', status: 'needs-auth' }, { name: 'db', status: 'failed', error: 'ENOENT' }, { name: 'off', status: 'disabled' }] } }
    const loaded = (servers: object = { items: [] }) => ({
      type: 'loaded',
      given: [
        { label: 'Files', items: [{ name: 'AGENTS.md', note: 'agent always reads it' }] },
        { label: 'MCP servers', ...servers },
        { label: 'Skills', note: 'agent always reads the following skill descriptions', items: [{ name: 'deploy', text: 'Deploy the shop.', items: [{ name: 'SKILL.md', note: 'agent reads it only when it uses the skill', kept: `${createHash('sha256').update(text).digest('hex')}.md` }] }, { name: 'init' }] },
      ],
      system: 'Give every wait a time limit.',
    })
    const conversations = join(home, '.claude', 'projects', '-ws')
    mkdirSync(conversations, { recursive: true })
    writeFileSync(join(conversations, 'n1.jsonl'), JSON.stringify({ type: 'attachment', attachment: { type: 'mcp_instructions_delta', addedNames: ['docs'], addedBlocks: ['## docs\nSearch first.'], removedNames: [] } }) + '\n')
    assert.deepEqual(await loadedWith({ context, servers }, true), { events: [loaded({ note: 'agent always reads the following MCP descriptions', items: [{ name: 'db', note: 'it failed to connect' }, { name: 'docs', text: 'Search first.' }, { name: 'linear', note: 'not connected: it needs a login' }, { name: 'slow' }] })], asked: true })
    assert.deepEqual(await loadedWith({ context, servers: refused }, true), { events: [loaded()], asked: true }, 'its servers not said: the rest is')
    assert.deepEqual(await loadedWith({ context }, true), { events: [loaded()], asked: true }, 'a turn over before they were')
    assert.deepEqual(await loadedWith({ context: refused }, true), { events: [], asked: true }, 'one too old to say it: nothing said, and the turn goes on')
    assert.deepEqual(await loadedWith(undefined, false), { events: [], asked: false }, 'no log to keep it in: not asked')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('a ready prompt goes on the account a turn would take first', async () => {
  const spawned: { args: string[]; env: NodeJS.ProcessEnv }[] = []
  const home = mkdtempSync(join(tmpdir(), 'claude-ready-'))
  const accounts = { first: () => ({ name: 'work', login: 'acct-00000000000000aa' }), turn: () => Promise.reject(new Error('not used')) }
  const driver = new ClaudeCodeDriver({ spawn: waitingClaude([], spawned), env: { HOME: home }, accounts })
  const session = await driver.start({ cwd: '/empty', noTools: true })
  const ready = session.ready!()
  await ready.prompt('words')
  assert.equal(spawned[0]!.env['CLAUDE_CONFIG_DIR'], join(home, '.local', 'state', 'agent-driver', 'claude-accounts', 'acct-00000000000000aa'))
  ready.cancel()
  rmSync(home, { recursive: true, force: true })
})

// A fake `claude` whose agent starts a server in the background and ends its turn on it, as
// Claude Code 2.1.330 does: it says a result each time the agent goes idle, stops a task asked to
// (`stop_task`), and exits only once its stdin is closed and nothing runs in the background.
function claudeLeavingAServer(written: string[]): SpawnLike {
  return () => {
    const stdout = new PassThrough()
    const say = (line: object): void => void stdout.write(JSON.stringify({ ...line, session_id: 'bg1' }) + '\n')
    let running = true
    let closed = false
    const exitIfDone = (): void => {
      if (closed && !running) stdout.end()
    }
    const stdin = new Writable({
      write(chunk, _e, cb) {
        for (const line of String(chunk).split('\n').filter(Boolean)) {
          written.push(line)
          const sent = JSON.parse(line) as { type?: string; request?: { subtype?: string; task_id?: string } }
          if (sent.type === 'user') {
            say({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' })
            say({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'node dist/bin.js', description: 'Start the dashboard', run_in_background: true } }] } })
            say({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'Start the dashboard' }] })
            say({ type: 'system', subtype: 'task_started', task_id: 'b1', tool_use_id: 'toolu_1', is_backgrounded: true, task_type: 'local_bash' })
            say({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Command running in background with ID: b1.' }] } })
            say({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'It runs at http://127.0.0.1:4317.' }] } })
            say({ type: 'result', subtype: 'success', is_error: false, result: 'It runs at http://127.0.0.1:4317.' })
          }
          if (sent.type === 'control_request' && sent.request?.subtype === 'stop_task' && sent.request.task_id === 'b1') {
            running = false
            say({ type: 'system', subtype: 'task_updated', task_id: 'b1', patch: { status: 'killed' } })
            say({ type: 'system', subtype: 'task_notification', task_id: 'b1', tool_use_id: 'toolu_1', status: 'stopped' })
            say({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })
            exitIfDone()
          }
        }
        cb()
      },
      final(cb) {
        closed = true
        exitIfDone()
        cb()
      },
    })
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from([]),
      stdin,
      on(event, listener) {
        if (event === 'close') stdout.on('end', () => (listener as (c: number | null) => void)(0))
        return proc
      },
      kill: () => {
        stdout.end()
        return true
      },
    }
    return proc
  }
}

test('a turn the agent ends with a server still running in the background ends once the wait is over, done on its answer', async () => {
  const written: string[] = []
  const events: DriverEvent[] = []
  const driver = new ClaudeCodeDriver({ spawn: claudeLeavingAServer(written), backgroundWaitMs: 50 })
  const session = await driver.start({ cwd: '/empty', onEvent: e => void events.push(e) })
  const turn = await session.prompt('Start the dashboard for me.')
  assert.equal(turn.text, 'It runs at http://127.0.0.1:4317.')
  assert.equal(turn.stopped, undefined)
  assert.ok(written.some(line => line.includes('"stop_task"')), 'the server was stopped')
  const waits = events.filter(e => e.type === 'background')
  // Idle on it, then none once the wait's stop ended it: said as it goes.
  assert.deepEqual(waits.map(e => (e.type === 'background' ? e.tasks.map(task => task.command) : [])), [['node dist/bin.js'], []])
  assert.ok(events.some(e => e.type === 'notice' && e.message.includes('`node dist/bin.js` still ran')), JSON.stringify(events))
  assert.equal(events.at(-1)?.type, 'result')
})

test("StreamJsonParser reads how much the agent's model holds off the turn's result, its own model's and not a subagent's", () => {
  const p = new StreamJsonParser()
  p.push(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', model: 'claude-opus-5-5' }))
  p.push(JSON.stringify({ type: 'assistant', session_id: 's', message: { id: 'm1', content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 4, cache_read_input_tokens: 224_000, output_tokens: 6 } } }))
  p.push(
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      session_id: 's',
      usage: { input_tokens: 4, output_tokens: 6, cache_read_input_tokens: 224_000, cache_creation_input_tokens: 0 },
      modelUsage: { 'claude-haiku-4-5-20251001': { contextWindow: 200_000 }, 'claude-opus-5-5': { contextWindow: 1_000_000, maxOutputTokens: 128_000 } },
    }),
  )
  assert.equal(p.result().usage?.contextTokens, 224_010)
  assert.equal(p.result().usage?.contextWindow, 1_000_000)
})
