import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { test } from 'node:test'
import type { DriverEvent } from '@openagt/agent-driver'
import type { AcpAgent } from './acp-agent.js'
import { AcpTurnParser, BACKGROUND_OVER, type AcpTurnRequest, type BackgroundWaits } from './acp-turn.js'
import { object, text, type Json } from './rpc.js'

// One turn of an ACP agent, its messages handed to the parser one by one.

const AGENT: AcpAgent = {
  id: 'opencode',
  label: 'The agent',
  bin: 'agent',
  args: ['acp'],
  signIn: 'log in.',
  argument: call => text(call.input['command']),
  exitCode: call => (typeof call.output['exit'] === 'number' ? call.output['exit'] : undefined),
  leftRunning: call => (typeof call.output['pid'] === 'number' ? { id: 'shell-1', pid: call.output['pid'], command: 'sleep 9' } : undefined),
  startsChild: call => (call.name === 'subagent' ? { name: text(call.input['description'])!, prompt: 'Look around' } : undefined),
  waits: update => text(object(update['_meta'])['waits']),
  childUpdate: (method, params) => (method === 'child' ? { id: params['id'] as string, name: 'Scout', said: params['update'] !== undefined ? { update: object(params['update']) } : { status: params['status'] as 'working' } } : undefined),
}

/** A turn under way: what the parser wrote, and a hand on what the agent says. */
function turnOf(request: Partial<AcpTurnRequest> = {}, { waits, steers = true, agent = AGENT }: { waits?: BackgroundWaits; steers?: boolean; agent?: AcpAgent } = {}) {
  const sent: (Json & { id?: number; method?: string; params: Json })[] = []
  const events: DriverEvent[] = []
  let ended = false
  const parser = new AcpTurnParser(agent, { text: 'go', cwd: '/ws', ...request }, waits)
  const say = (message: Json): void => void events.push(...parser.push(JSON.stringify({ jsonrpc: '2.0', ...message })))
  const last = (method: string) => sent.filter(message => message.method === method).at(-1)!
  const turn = {
    parser,
    sent,
    events,
    say,
    last,
    isOver: () => ended,
    answer: (method: string, result: Json) => say({ id: last(method).id!, result }),
    refuse: (method: string, code: number, message: string) => say({ id: last(method).id!, error: { code, message } }),
    update: (update: Json, sessionId = 's1') => say({ method: 'session/update', params: { sessionId, update } }),
    /** The agent answers, and the prompt with it. */
    replies: (words: string, usage?: Json) => {
      turn.update({ sessionUpdate: 'agent_message_chunk', messageId: words, content: { type: 'text', text: words } })
      turn.answer('session/prompt', { stopReason: 'end_turn', ...(usage ? { usage } : {}) })
    },
    /** The conversation opened, and the prompt sent. */
    opened: () => {
      turn.answer('initialize', steers ? { _meta: { steering: { supported: true } } } : {})
      turn.answer(request.resumeId !== undefined ? 'session/resume' : 'session/new', { sessionId: 's1' })
      events.length = 0
      return turn
    },
  }
  parser.converse({ write: line => void sent.push(JSON.parse(line) as (typeof sent)[number]), end: () => void (ended = true) })
  return turn
}

const said = (words: string) => ({ id: words, text: words, words })
const call = (toolCallId: string, status: string, more: Json = {}): Json => ({ sessionUpdate: 'tool_call_update', toolCallId, status, ...more })
const pieces = (kind: string, id: string, ...texts: string[]): Json[] => texts.map(words => ({ sessionUpdate: kind, messageId: id, content: { type: 'text', text: words } }))

test("a turn's messages, thoughts and tool calls are said in their order, and its last message is its answer", () => {
  const turn = turnOf().opened()
  for (const piece of pieces('agent_thought_chunk', 't1', 'Let me', ' look')) turn.update(piece)
  for (const piece of pieces('agent_message_chunk', 'm1', 'I will', ' look.')) turn.update(piece)
  turn.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'shell', title: 'shell', status: 'pending', rawInput: {} })
  turn.update(call('c1', 'in_progress', { rawInput: { command: 'ls' } }))
  turn.update(call('c1', 'in_progress', { rawOutput: {} }))
  turn.update(call('c1', 'completed', { rawOutput: { exit: 0 }, content: [{ type: 'content', content: { type: 'text', text: 'a.ts\n' } }] }))
  turn.replies('There is a.ts.')
  assert.deepEqual(turn.events, [
    { type: 'thinking' },
    { type: 'partial', text: 'Let me', thought: true },
    { type: 'partial', text: 'Let me look', thought: true },
    { type: 'thought', text: 'Let me look' },
    { type: 'partial', text: 'I will' },
    { type: 'partial', text: 'I will look.' },
    { type: 'text', text: 'I will look.' },
    { type: 'action', label: 'shell', detail: 'ls', id: 'c1' },
    { type: 'output', id: 'c1', text: 'a.ts', exitCode: 0 },
    { type: 'partial', text: 'There is a.ts.' },
    { type: 'text', text: 'There is a.ts.' },
  ])
  assert.equal(turn.isOver(), true, 'stdin is closed, which ends the agent')
  assert.equal(turn.parser.failure(), undefined)
  assert.deepEqual(turn.parser.result(), { text: 'There is a.ts.', agentProviderSessionId: 's1' })
})

test('a call that failed says so with what it printed, and an edit says the lines of each file it changed', () => {
  const turn = turnOf().opened()
  turn.update(call('c1', 'completed', { name: 'shell', rawInput: { command: 'make' }, rawOutput: { exit: 2 }, content: [{ type: 'content', content: { type: 'text', text: 'no rule' } }] }))
  turn.update(call('c2', 'failed', { name: 'read', locations: [{ path: '/ws/gone.ts' }] }))
  turn.update(call('c3', 'completed', { name: 'edit', locations: [{ path: '/ws/a.ts' }], content: [{ type: 'diff', path: '/ws/a.ts', oldText: 'a\nb\n', newText: 'a\nc\nd\n' }, { type: 'diff', path: '/ws/new.ts', newText: 'x\n' }, { type: 'content', content: { type: 'text', text: 'Edited' } }] }))
  turn.update(call('c4', 'completed', { name: 'read', title: 'shot.png', content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'AAAA' } }] }))
  assert.deepEqual(turn.events, [
    { type: 'action', label: 'shell', detail: 'make', id: 'c1' },
    { type: 'output', id: 'c1', text: 'no rule', failed: true, exitCode: 2 },
    { type: 'action', label: 'read', detail: '/ws/gone.ts', id: 'c2' },
    { type: 'output', id: 'c2', text: '', failed: true },
    { type: 'action', label: 'edit', detail: '/ws/a.ts', id: 'c3' },
    { type: 'output', id: 'c3', text: '', changed: [{ path: '/ws/a.ts', added: 2, removed: 1 }, { path: '/ws/new.ts', added: 1, removed: 0, created: true }] },
    { type: 'action', label: 'read', detail: 'shot.png', id: 'c4' },
    { type: 'output', id: 'c4', text: '', seen: [{ mediaType: 'image/png', data: 'AAAA' }] },
  ])
})

test('a turn counts its tokens, how full the conversation is, and what it cost where the model has a price', () => {
  const turn = turnOf().opened()
  turn.update({ sessionUpdate: 'usage_update', used: 900, size: 2_000, cost: { amount: 0.25, currency: 'USD' } })
  turn.replies('Done', { inputTokens: 10, outputTokens: 5, thoughtTokens: 2, cachedReadTokens: 800, cachedWriteTokens: 3 })
  assert.deepEqual(turn.events[0], { type: 'context', tokens: 900 })
  assert.deepEqual(turn.parser.result().usage, { inputTokens: 10, outputTokens: 7, cacheReadTokens: 800, cacheCreationTokens: 3, contextTokens: 900, contextWindow: 2_000, costUsd: 0.25, costSoFar: true })

  const free = turnOf().opened()
  free.update({ sessionUpdate: 'usage_update', used: 900, size: 2_000, cost: { amount: 0, currency: 'USD' } })
  free.replies('Done')
  assert.equal(free.parser.result().usage?.costUsd, undefined, "a plan's model has no price: it is not said as free")
})

test("a refusal fails the turn with the agent's reason; one for want of a login says what to do", () => {
  const turn = turnOf().opened()
  turn.refuse('session/prompt', -32003, 'You are out of credits')
  assert.deepEqual([turn.parser.failure(), turn.isOver()], ['You are out of credits', true])

  const signedOut = turnOf().opened()
  signedOut.refuse('session/prompt', -32000, 'Authentication required')
  assert.equal(signedOut.parser.failure(), 'The agent has no login for this model: log in.')

  for (const [stopReason, why] of [['refusal', 'The model refused to answer'], ['cancelled', "The agent's turn was cancelled"]] as const) {
    const stopped = turnOf().opened()
    stopped.answer('session/prompt', { stopReason })
    assert.equal(stopped.parser.failure(), why)
  }
})

test('an answer cut at its limit is the answer, with a notice', () => {
  const turn = turnOf().opened()
  turn.answer('session/prompt', { stopReason: 'max_tokens' })
  assert.deepEqual([turn.events[0]?.type, turn.parser.failure()], ['notice', undefined])
})

test('an agent gone before its turn ended failed, for the reason its process gives', () => {
  assert.equal(turnOf().opened().parser.failure(), '')
})

test('a permission is given this once, never for always where once is offered; a request the driver has no answer for is refused', () => {
  const turn = turnOf().opened()
  const asked = (options: Json[]): unknown => {
    turn.say({ id: 'p', method: 'session/request_permission', params: { options } })
    return object(turn.sent.at(-1)!['result'])['outcome']
  }
  const [always, once, never] = [{ optionId: 'a', kind: 'allow_always' }, { optionId: 'o', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }]
  assert.deepEqual(asked([always, once, never]), { outcome: 'selected', optionId: 'o' })
  assert.deepEqual(asked([never, always]), { outcome: 'selected', optionId: 'a' })
  assert.deepEqual(asked([never]), { outcome: 'cancelled' })
  turn.say({ id: 7, method: 'terminal/create', params: {} })
  assert.deepEqual([turn.sent.at(-1)!.id, object(turn.sent.at(-1)!['error'])['code']], [7, -32601])
  assert.equal(turn.isOver(), false)
})

test('with no tools, each one asked for is refused', () => {
  const turn = turnOf({ noTools: true }).opened()
  const asked = (options: Json[]): unknown => {
    turn.say({ id: 'p', method: 'session/request_permission', params: { options } })
    return object(turn.sent.at(-1)!['result'])['outcome']
  }
  assert.deepEqual(asked([{ optionId: 'o', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }]), { outcome: 'selected', optionId: 'n' })
  assert.deepEqual(asked([{ optionId: 'o', kind: 'allow_once' }]), { outcome: 'cancelled' })
})

test('why the agent waits is said once, however often it tries again', () => {
  const turn = turnOf().opened()
  const waits = (why: string) => turn.update({ sessionUpdate: 'session_info_update', _meta: { waits: why } })
  waits('Overloaded')
  waits('Overloaded')
  waits('Rate limited')
  assert.deepEqual(turn.events, [{ type: 'notice', message: 'Overloaded' }, { type: 'notice', message: 'Rate limited' }])
})

test('a message handed over mid-turn is steered in, and has landed once the agent took it', () => {
  const turn = turnOf().opened()
  assert.equal(turn.parser.steer(said('in blue')), true)
  assert.deepEqual(turn.last('_session/steering').params, { sessionId: 's1', prompt: [{ type: 'text', text: 'in blue' }] })
  assert.deepEqual(turn.events, [])
  turn.answer('_session/steering', { outcome: 'injected' })
  assert.deepEqual(turn.events, [{ type: 'steered', id: 'in blue', text: 'in blue' }])

  turn.parser.steer(said('late'))
  turn.answer('_session/steering', { outcome: 'promptRequired' })
  turn.parser.steer(said('later'))
  turn.refuse('_session/steering', -32602, 'no turn')
  assert.deepEqual([turn.events.length, turn.parser.failure()], [1, ''], "one it did not take waits for the turn's end, and fails nothing")
})

test('an agent that takes no message while it works is handed none', () => {
  assert.equal(turnOf({}, { steers: false }).opened().parser.steer(said('x')), false)
  assert.equal(turnOf().parser.steer(said('x')), false, 'nor before its conversation opened')
})

test("the person's Stop cancels the prompt, and the turn is stopped, not failed", () => {
  const turn = turnOf().opened()
  assert.equal(turn.parser.stop(), true)
  assert.deepEqual(turn.last('session/cancel').params, { sessionId: 's1' })
  turn.answer('session/prompt', { stopReason: 'cancelled' })
  assert.deepEqual([turn.parser.failure(), turn.parser.result().stopped, turn.isOver()], [undefined, true, true])
  assert.equal(turnOf().parser.stop(), false, 'before its conversation opened, there is nothing to cancel: the process is ended')
})

const child = (id: string, more: Json): Json => ({ method: 'child', params: { id, ...more } })

test('a subagent is a row of its own from the call that started it, its steps said as its, and its end joins the turn it wakes', () => {
  const turn = turnOf().opened()
  turn.update(call('c1', 'in_progress', { name: 'subagent', rawInput: { description: 'Scout' } }))
  turn.say(child('k1', { status: 'working' }))
  turn.say(child('k1', { status: 'working' }))
  turn.update(call('c1', 'completed'))
  const row = { type: 'subagent', id: 'k1', call: 'c1', name: 'Scout', prompt: 'Look around' }
  assert.deepEqual(turn.events, [{ type: 'action', label: 'subagent', id: 'c1' }, { ...row, status: 'working' }])
  assert.deepEqual(turn.parser.running(), ['the sub agent Scout'])

  turn.replies('Waiting for it.')
  const idle = turn.events.at(-1)!
  assert.ok(idle.type === 'background' && idle.tasks[0]?.description === 'Scout')
  assert.equal(turn.isOver(), false, 'the session goes on while its work does')

  turn.events.length = 0
  turn.say(child('k1', { update: { sessionUpdate: 'agent_message_chunk', messageId: 'm', content: { text: 'Found it' } } }))
  turn.say(child('k1', { status: 'ended' }))
  assert.deepEqual(turn.events, [{ type: 'text', text: 'Found it', subagent: 'k1' }, { ...row, status: 'ended' }, { type: 'background', tasks: [] }])
  assert.deepEqual(turn.last('session/prompt').params['prompt'], [{ type: 'text', text: BACKGROUND_OVER }])
  turn.replies('It found it.')
  assert.deepEqual([turn.parser.result().text, turn.isOver()], ['It found it.', true])
  assert.equal(turn.events.filter(event => event.type === 'background').length, 1, 'joined once, however soon it answers')
})

test('an agent that answered already as it is told its work is over says nothing twice', () => {
  const turn = turnOf().opened()
  turn.say(child('k1', { status: 'working' }))
  turn.replies('Waiting.')
  turn.say(child('k1', { status: 'ended' }))
  turn.update(pieces('agent_message_chunk', 'm2', 'All done.')[0]!)
  turn.events.length = 0
  for (const piece of pieces('agent_message_chunk', 'm3', '[answ', 'ered]')) turn.update(piece)
  turn.answer('session/prompt', { stopReason: 'end_turn' })
  assert.deepEqual(turn.events, [{ type: 'text', text: 'All done.' }])
  assert.equal(turn.parser.result().text, 'All done.')
})

test('work that ended just as the turn did may be unread: the agent is asked to go on with it', () => {
  const turn = turnOf().opened()
  turn.say(child('k1', { status: 'working' }))
  turn.say(child('k1', { status: 'ended' }))
  turn.replies('Waiting.')
  assert.equal(turn.isOver(), false)
  assert.deepEqual(turn.last('session/prompt').params['prompt'], [{ type: 'text', text: BACKGROUND_OVER }])
})

test('a command left running is over once its process is', async () => {
  const process = spawn('sleep', ['60'])
  const turn = turnOf({}, { waits: { lookMs: 5 } }).opened()
  try {
    turn.update(call('c1', 'completed', { name: 'shell', rawInput: { command: 'sleep 9 &' }, rawOutput: { pid: process.pid! } }))
    turn.replies('Waiting.')
    assert.deepEqual(turn.parser.running(), ['sleep 9'])
    const asked = () => turn.sent.filter(message => message.method === 'session/prompt').length
    await new Promise(done => setTimeout(done, 30))
    assert.equal(asked(), 1)
    process.kill('SIGKILL')
    await once(process, 'exit')
    while (asked() === 1) await new Promise(done => setTimeout(done, 5))
    turn.replies('It is over.')
    assert.deepEqual([turn.parser.result().text, turn.isOver()], ['It is over.', true])
  } finally {
    process.kill('SIGKILL')
    turn.parser.over()
  }
})

test('idle on its background work, a message wakes the agent, a Stop ends the turn, and it is waited on only so long', async () => {
  const idle = (waits?: BackgroundWaits) => {
    const turn = turnOf({}, waits !== undefined ? { waits } : {}).opened()
    turn.say(child('k1', { status: 'working' }))
    turn.replies('Waiting.')
    return turn
  }
  const woken = idle()
  assert.equal(woken.parser.steer(said('and?')), true)
  assert.deepEqual(woken.last('session/prompt').params['prompt'], [{ type: 'text', text: 'and?' }])
  woken.events.length = 0
  woken.replies('Still waiting.')
  assert.deepEqual(woken.events.slice(0, 2), [{ type: 'steered', id: 'and?', text: 'and?' }, { type: 'background', tasks: [] }])
  assert.equal(woken.isOver(), false, 'its work still goes on')
  woken.parser.over()

  const stopped = idle()
  assert.equal(stopped.parser.stop(), true)
  assert.deepEqual([stopped.isOver(), stopped.parser.result().stopped], [true, true])

  const left = idle({ waitMs: 5 })
  while (!left.isOver()) await new Promise(done => setTimeout(done, 5))
  assert.deepEqual([left.parser.failure(), left.parser.result().text], [undefined, 'Waiting.'])
})

test('what another session says is no part of the turn, nor is a line that is no message', () => {
  const turn = turnOf().opened()
  turn.update(pieces('agent_message_chunk', 'm', 'not yours')[0]!, 'another')
  assert.deepEqual(turn.parser.push('starting up…'), [])
  assert.deepEqual(turn.events, [])
})
