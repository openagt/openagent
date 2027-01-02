import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mock, test } from 'node:test'
import { spawn } from 'node:child_process'
import { PassThrough, Readable, Writable } from 'node:stream'
import { AgentExitError, endedForNextLine, runAgentProviderTurn, type AgentCliParser, type CliIo, type SpawnLike, type SpawnedProcess } from './agent-provider-turn.js'
import type { DriverEvent, DriverTurn } from './agent.js'

test('runAgentProviderTurn streams the parser events and resolves the final turn', async () => {
  const events: DriverEvent[] = []
  const parser: AgentCliParser = {
    push: line => (line === 'hi' ? [{ type: 'text', text: 'hi' }] : []),
    result: () => ({ text: 'done', agentProviderSessionId: 's1' }),
  }
  const stdout = Readable.from(['hi\n'])
  const spawn: SpawnLike = () => {
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from([]),
      stdin: new Writable({ write: (_c, _e, cb) => cb() }),
      on(event, listener) {
        if (event === 'close') stdout.on('end', () => (listener as (c: number | null) => void)(0))
        return proc
      },
      kill: () => undefined,
    }
    return proc
  }
  const turn = await runAgentProviderTurn({
    bin: 'agent',
    args: [],
    cwd: '/ws',
    env: {},
    prompt: 'go',
    spawn,
    emit: e => events.push(e),
    signals: [],
    driver: 'agent',
    parser,
  })
  assert.deepEqual(turn, { text: 'done', agentProviderSessionId: 's1' })
  assert.equal(events[0]!.type, 'start')
  assert.ok(events.some(e => e.type === 'text'))
  assert.equal(events.at(-1)!.type, 'result')
})

test('an stdin write error fails the turn cleanly, not as an uncaught exception (#943)', async () => {
  // stdin that errors asynchronously, the shape a pipe takes when the CLI exited before reading.
  const stdin = new Writable({ write: (_c, _e, cb) => cb(new Error('EPIPE: broken pipe')) })
  let fireClose: (code: number | null) => void = () => {}
  const spawn: SpawnLike = () => {
    const proc: SpawnedProcess = {
      stdout: Readable.from([]),
      stderr: Readable.from([]),
      stdin,
      on(event, listener) {
        if (event === 'close') fireClose = listener as (c: number | null) => void
        return proc
      },
      kill: () => undefined,
    }
    return proc
  }
  const promise = runAgentProviderTurn({
    bin: 'agent',
    args: [],
    cwd: '/ws',
    env: {},
    prompt: 'go',
    spawn,
    emit: () => {},
    signals: [],
    driver: 'agent',
    parser: { push: () => [], result: () => ({ text: '' }) },
  })
  // Let the stream's async 'error' emission land; with no listener it is an uncaught exception.
  await new Promise(resolvePromise => setImmediate(resolvePromise))
  fireClose(1) // the crashed CLI reports its non-zero exit
  await assert.rejects(promise, /exited/)
})

test('a real CLI that exits before reading stdin does not crash the process (#943)', async () => {
  // A prompt larger than the pipe buffer, so the write is still pending when the child dies
  // and the kernel answers with a real EPIPE.
  const turn = await runAgentProviderTurn({
    bin: process.execPath,
    args: ['-e', 'process.exit(0)'],
    cwd: process.cwd(),
    env: process.env,
    prompt: 'x'.repeat(1024 * 1024),
    spawn: spawn as unknown as SpawnLike,
    emit: () => {},
    signals: [],
    driver: 'agent',
    parser: { push: () => [], result: () => ({ text: 'ok' }) },
  })
  assert.equal(turn.text, 'ok')
  // Give the late EPIPE its window inside this test, so an unswallowed one fails here, not elsewhere.
  await new Promise(resolvePromise => setTimeout(resolvePromise, 100))
})

test('a turn whose program is gone, or whose folder is, says which: Node says the same of both', async () => {
  const start = (bin: string, cwd: string) =>
    runAgentProviderTurn({ bin, args: ['-e', ''], cwd, env: process.env, prompt: 'go', spawn: spawn as unknown as SpawnLike, emit: () => {}, signals: [], driver: 'agent', parser: { push: () => [], result: () => ({ text: 'ok' }) } })
  await assert.rejects(start('agent-not-here', process.cwd()), { message: '`agent-not-here` not found. Install it, or put it back on your PATH, then send your message again.' })
  await assert.rejects(start(process.execPath, '/not/here'), { message: 'The folder this session works in is gone: /not/here' })
})

test('runAgentProviderTurn emits no telemetry when the process closes after an abort', async () => {
  const events: DriverEvent[] = []
  const controller = new AbortController()
  // A process whose `close` fires only when the test triggers it, so we can order
  // the abort strictly before the (killed) process's late exit.
  let fireClose: (code: number | null) => void = () => {}
  const spawn: SpawnLike = () => {
    const proc: SpawnedProcess = {
      stdout: Readable.from([]),
      stderr: Readable.from([]),
      stdin: new Writable({ write: (_c, _e, cb) => cb() }),
      on(event, listener) {
        if (event === 'close') fireClose = listener as (c: number | null) => void
        return proc
      },
      kill: () => undefined,
    }
    return proc
  }
  const promise = runAgentProviderTurn({
    bin: 'agent',
    args: [],
    cwd: '/ws',
    env: {},
    prompt: 'go',
    spawn,
    emit: e => events.push(e),
    signals: [controller.signal],
    driver: 'agent',
    parser: { push: () => [], result: () => ({ text: '' }) },
  })
  controller.abort()
  fireClose(null) // the killed process reports its exit after the abort already rejected
  await assert.rejects(promise, /aborted/)
  assert.ok(!events.some(e => e.type === 'error'), 'no error event after abort')
  assert.ok(!events.some(e => e.type === 'result'), 'no result event after abort')
})

test('a non-zero exit sends the reason as an error event, and fails the turn with the same reason kept apart', async () => {
  const stdout = Readable.from([])
  const proc: SpawnedProcess = {
    stdout,
    stderr: Readable.from([]),
    stdin: new Writable({ write: (_c, _e, cb) => cb() }),
    on(event, listener) {
      if (event === 'close') stdout.on('end', () => (listener as (c: number | null) => void)(1))
      return proc
    },
    kill: () => undefined,
  }
  const events: DriverEvent[] = []
  const promise = runAgentProviderTurn({
    bin: 'agent',
    args: [],
    cwd: '/ws',
    env: {},
    prompt: 'go',
    spawn: () => proc,
    emit: event => events.push(event),
    signals: [],
    driver: 'agent',
    parser: { push: () => [], result: () => ({ text: '' }), failure: () => "You've hit your usage limit." },
  })
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(err instanceof AgentExitError)
    assert.equal(err.message, "agent exited (1): You've hit your usage limit.")
    assert.equal(err.exit, 'agent exited (1)')
    assert.equal(err.reason, "You've hit your usage limit.")
    return true
  })
  assert.deepEqual(events.at(-1), { type: 'error', message: "You've hit your usage limit." })
})

test('a parser that converses writes to the CLI as it reads, and stdin stays open until it ends it', async () => {
  const stdout = new PassThrough()
  const written: string[] = []
  let ended = false
  const stdin = new Writable({
    write: (chunk, _e, cb) => (written.push(String(chunk)), cb()),
    final: cb => ((ended = true), stdout.end(), cb()),
  })
  const proc: SpawnedProcess = {
    stdout,
    stderr: Readable.from([]),
    stdin,
    on(event, listener) {
      if (event === 'close') stdout.on('end', () => setImmediate(() => (listener as (c: number | null) => void)(0)))
      return proc
    },
    kill: () => undefined,
  }
  let io: CliIo | undefined
  const parser: AgentCliParser = {
    converse: given => ((io = given), given.write('hello')),
    push: line => {
      if (line === 'ready') io!.write('go')
      if (line === 'done') io!.end()
      return []
    },
    result: () => ({ text: 'answered' }),
  }
  const promise = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'the prompt', spawn: () => proc, emit: () => {}, signals: [], driver: 'agent', parser })
  stdout.write('ready\n')
  await new Promise(resolve => setImmediate(resolve))
  // Neither the prompt written whole nor stdin closed: the parser speaks for itself.
  assert.deepEqual(written, ['hello\n', 'go\n'])
  assert.equal(ended, false)
  stdout.write('done\n')
  assert.deepEqual(await promise, { text: 'answered' })
  assert.equal(ended, true)
})

test('a turn the parser says failed fails, even when the process exits 0', async () => {
  const run = (failure: string) => {
    const stdout = Readable.from([])
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from([]),
      stdin: new Writable({ write: (_c, _e, cb) => cb() }),
      on(event, listener) {
        if (event === 'close') stdout.on('end', () => (listener as (c: number | null) => void)(0))
        return proc
      },
      kill: () => undefined,
    }
    return runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: () => proc, emit: () => {}, signals: [], driver: 'agent', parser: { push: () => [], result: () => ({ text: 'half an answer' }), failure: () => failure } })
  }
  await assert.rejects(run('The model is not supported.'), (err: unknown) => {
    assert.ok(err instanceof AgentExitError)
    // "failed", not "exited (0)": the process ended fine, the turn did not.
    assert.equal(err.message, 'agent failed: The model is not supported.')
    assert.equal(err.exit, 'agent failed')
    return true
  })
  // Failed without a reason: its output stopped before the turn ended. The partial text is no reason.
  await assert.rejects(run(''), /agent failed: the turn did not finish/)
})

test('a line of output ends at its newline alone: a U+2028 in a message, which JSON holds as it is, does not lose it, nor does a character cut in two', async () => {
  // Its last line, with its newline or without, and no empty one after it.
  for (const end of ['', '\n']) {
    const text = 'The title is\u2028Spring sale\u2029é'
    const bytes = Buffer.from(`${JSON.stringify({ text })}\n{"text":"last"}${end}`)
    const cut = bytes.indexOf(0xc3) + 1
    const stdout = Readable.from([bytes.subarray(0, 5), bytes.subarray(5, cut), bytes.subarray(cut)])
    const proc: SpawnedProcess = {
      stdout,
      stderr: null,
      stdin: new Writable({ write: (_c, _e, cb) => cb() }),
      on: (event, listener) => event === 'close' && stdout.on('end', () => (listener as (c: number | null) => void)(0)),
      kill: () => undefined,
    }
    const lines: string[] = []
    await runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: () => proc, emit: () => {}, signals: [], driver: 'agent', parser: { push: line => (lines.push((JSON.parse(line) as { text: string }).text), []), result: () => ({ text: '' }) } })
    assert.deepEqual(lines, [text, 'last'])
  }
})

test('a turn whose process is killed from outside says so, not the last thing the agent said', async () => {
  const run = (script: string) =>
    runAgentProviderTurn({ bin: process.execPath, args: ['-e', script], cwd: process.cwd(), env: process.env, prompt: '', spawn: spawn as unknown as SpawnLike, emit: () => {}, signals: [], driver: 'agent', parser: { push: () => [], result: () => ({ text: 'All tests pass. Now I update the README.' }) } })
  await assert.rejects(run("process.kill(process.pid, 'SIGKILL')"), /agent exited \(null\): Its process was ended from outside \(SIGKILL\): the computer may have run out of memory\.$/)
  // What it printed is still the better reason; long, it is cut.
  await assert.rejects(run("process.stderr.write('x'.repeat(9000) + 'Out of space.', () => process.exit(1))"), (err: unknown) => err instanceof AgentExitError && err.reason.length < 5000 && err.reason.endsWith('Out of space.'))
})

/** A process whose output and end the test drives: `say` writes a line of output, `exit` closes it. */
function drivenProcess() {
  const stdout = new PassThrough()
  let fireClose: (code: number | null) => void = () => {}
  const killed: string[] = []
  const spawn: SpawnLike = () => {
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from([]),
      stdin: new Writable({ write: (_c, _e, cb) => cb() }),
      on(event, listener) {
        if (event === 'close') fireClose = listener as (c: number | null) => void
        return proc
      },
      kill: signal => {
        killed.push(String(signal))
      },
    }
    return proc
  }
  return {
    spawn,
    killed,
    say: (line: string) => stdout.write(line + '\n'),
    exit: (code: number | null) => {
      stdout.end()
      setImmediate(() => fireClose(code))
    },
  }
}

const tick = (ms = 20) => new Promise(resolvePromise => setTimeout(resolvePromise, ms))

/**
 * Waits until `done` holds, at most `ms`. A turn reads its inbox every 250 ms, later on a busy
 * computer: a test waits for what the read does, never for a fixed time (a CI runner read nothing
 * in 400 ms).
 */
async function until(done: () => boolean, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; !done() && Date.now() < end; ) await tick()
}

test('a stop the agent can be asked for ends the turn as stopped, not failed, and kills nothing', async () => {
  const agent = drivenProcess()
  let asked = 0
  const parser: AgentCliParser = {
    push: () => [],
    result: () => ({ text: '', ...(asked > 0 ? { stopped: true as const } : {}) }),
    stop: () => {
      asked++
      return true
    },
  }
  const stop = new AbortController()
  const turn = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser, stop: stop.signal })
  stop.abort()
  assert.equal(asked, 1, 'the agent is asked to stop')
  // The CLI says its stopped turn failed, and exits so.
  agent.exit(1)
  assert.deepEqual(await turn, { text: '', stopped: true })
  assert.deepEqual(agent.killed, [], 'nothing was killed')
})

test('a stop the agent was asked for, and does not end in time, ends its process, and the work it runs in the background with it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const agent = drivenProcess()
    const parser: AgentCliParser = { push: () => [], result: () => ({ text: '', stopped: true }), stop: () => true }
    const stop = new AbortController()
    const turn = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser, stop: stop.signal })
    stop.abort()
    mock.timers.tick(9_000)
    assert.deepEqual(agent.killed, [], 'given its time to end the turn')
    mock.timers.tick(1_000)
    assert.deepEqual(agent.killed, ['SIGTERM'])
    agent.exit(null)
    assert.deepEqual(await turn, { text: '', stopped: true })
  } finally {
    mock.timers.reset()
  }
})

test('a stop the agent cannot be asked for ends its process instead', async () => {
  const agent = drivenProcess()
  const stop = new AbortController()
  const turn = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser: { push: () => [], result: () => ({ text: '' }), stop: () => false }, stop: stop.signal })
  stop.abort()
  await assert.rejects(turn, /aborted/)
  assert.deepEqual(agent.killed, ['SIGTERM'])
})

test('what the CLI still prints once its turn is over, as it is ended, is not said: it would land after the session\'s end', async () => {
  const agent = drivenProcess()
  const emitted: DriverEvent['type'][] = []
  const parser: AgentCliParser = { push: () => [{ type: 'background', tasks: [] }], result: () => ({ text: '' }), stop: () => false }
  const stop = new AbortController()
  const turn = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: event => void emitted.push(event.type), signals: [], driver: 'agent', parser, stop: stop.signal })
  agent.say('waiting')
  await tick()
  stop.abort()
  await assert.rejects(turn, /aborted/)
  // Killed, it says the task it ends on its way out.
  agent.say('killed')
  await tick()
  assert.deepEqual(emitted, ['start', 'background'])
})

test('the inbox is read while the turn runs: a message goes to the agent at once, one for later and one it never read are held, one taken back is not', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { appendInbox } = await import('./inbox.js')
  const inbox = join(await mkdtemp(join(tmpdir(), 'inbox-read-')), 'inbox.jsonl')
  const agent = drivenProcess()
  const steered: { id: string; text: string; words: string }[] = []
  const withdrawn: string[] = []
  let hurried = 0
  const stoppedTasks: string[] = []
  const parser: AgentCliParser = {
    // The agent reads a message when the CLI repeats its id.
    push: line => (line.startsWith('read ') ? [{ type: 'steered', text: 'Now.', id: line.slice(5) }] : []),
    result: () => ({ text: 'done' }),
    steer: message => {
      steered.push(message)
      return true
    },
    withdraw: id => withdrawn.push(id),
    hurry: () => hurried++,
    stopTask: task => stoppedTasks.push(task),
  }
  const events: DriverEvent[] = []
  const turn = runAgentProviderTurn({
    bin: 'agent',
    args: [],
    cwd: '/ws',
    env: {},
    prompt: 'go',
    spawn: agent.spawn,
    emit: e => events.push(e),
    signals: [],
    driver: 'agent',
    parser,
    inbox,
    steered: async line => ({ words: `${line.text}\n\nCommit your work.`, added: 'Commit your work.' }),
  })
  await appendInbox(inbox, { kind: 'message', text: 'Now.', id: 'a', by: { login: 'brillout', name: 'Rom' } })
  await appendInbox(inbox, { kind: 'message', text: 'Never mind.', id: 'c' })
  await appendInbox(inbox, { kind: 'message', text: 'Unread.', id: 'd' })
  await appendInbox(inbox, { kind: 'cancel', id: 'c' })
  await appendInbox(inbox, { kind: 'now' })
  // Queued after the Send now: nobody asked for it before the turn's end.
  await appendInbox(inbox, { kind: 'message', text: 'After.', id: 'b', later: true })
  await appendInbox(inbox, { kind: 'stop-task', task: 'b6pgvzpj0' })
  // The task's ■ is the inbox's last line: once it went, every line before it was read.
  await until(() => stoppedTasks.length > 0)
  assert.deepEqual(steered.map(m => m.id), ['a', 'c', 'd'], 'every message not for later went to the agent')
  assert.deepEqual(steered[0], { id: 'a', text: 'Now.', words: 'Now.\n\nCommit your work.', added: 'Commit your work.', by: { login: 'brillout', name: 'Rom' } }, 'the sentence after it is named apart, and who sent it, for the parser to say when it landed')
  assert.deepEqual(withdrawn, ['c'])
  assert.equal(hurried, 1)
  assert.deepEqual(stoppedTasks, ['b6pgvzpj0'], 'a task\'s ■ goes to the agent, and is no prompt of its own')
  agent.say('read a')
  await tick()
  agent.exit(0)
  const done = await turn
  assert.deepEqual(done.held?.map(line => (line.kind === 'message' ? line.id : line.kind)), ['d', 'b'], 'what the agent never read is held, in order')
  assert.ok(events.some(e => e.type === 'steered' && e.id === 'a'), 'the landing is said')
})

test('Send now on a message queued for after the turn hands that one to the agent at its next step; another queued, or one taken back, stays back; the log says each as it waits and as it stops waiting', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { appendInbox } = await import('./inbox.js')
  const inbox = join(await mkdtemp(join(tmpdir(), 'inbox-now-')), 'inbox.jsonl')
  const agent = drivenProcess()
  const steered: { id: string; words: string }[] = []
  let hurried = 0
  const parser: AgentCliParser = {
    push: line => (line.startsWith('read ') ? [{ type: 'steered', text: 'x', id: line.slice(5) }] : []),
    result: () => ({ text: 'done' }),
    steer: message => {
      steered.push({ id: message.id, words: message.words })
      return true
    },
    withdraw: () => {},
    hurry: () => hurried++,
  }
  const said: DriverEvent[] = []
  const turn = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: e => said.push(e), signals: [], driver: 'agent', parser, inbox, steered: async line => { assert.equal(line.later, undefined); return { words: `${line.text} (steered)` } } })
  const queue = () => said.flatMap(e => (e.type === 'queued' ? [`queued ${e.id}: ${e.text}`] : e.type === 'unqueued' ? [`unqueued ${e.id}`] : []))
  await appendInbox(inbox, { kind: 'message', text: 'After the turn.', id: 'q', later: true })
  await appendInbox(inbox, { kind: 'message', text: 'Also after.', id: 'r', later: true })
  await appendInbox(inbox, { kind: 'message', text: 'Not this one.', id: 'x', later: true })
  await appendInbox(inbox, { kind: 'cancel', id: 'x' })
  await until(() => queue().length === 4)
  assert.deepEqual(steered, [], 'queued: they wait for the turn to end')
  assert.deepEqual(queue(), ['queued q: After the turn.', 'queued r: Also after.', 'queued x: Not this one.', 'unqueued x'], 'each is said as it is held, and the one taken back as it goes: its page reads them from the log')
  await appendInbox(inbox, { kind: 'now' })
  await until(() => hurried === 1)
  assert.deepEqual(steered, [], 'a Send now of the others hands no queued one over')
  await appendInbox(inbox, { kind: 'now', id: 'q' })
  await appendInbox(inbox, { kind: 'now', id: 'q' })
  await appendInbox(inbox, { kind: 'now', id: 'x' })
  await appendInbox(inbox, { kind: 'message', text: 'Plain Enter.', id: 'enter' })
  // Enter is the last line, and the second message to go: once it went, every Send now before it was read.
  await until(() => steered.length === 2)
  assert.deepEqual(steered, [
    { id: 'q', words: 'After the turn. (steered)' },
    { id: 'enter', words: 'Plain Enter. (steered)' },
  ], 'the promoted message takes the same path as Enter')
  assert.equal(hurried, 1, 'only the separate action on messages already in chat backgrounds tools')
  assert.deepEqual(queue().slice(4), ['unqueued q'], 'sent now, it waits no longer, once; one taken back is not said again')
  agent.say('read q')
  agent.say('read enter')
  await tick()
  agent.exit(0)
  const done = await turn
  assert.deepEqual(done.held?.map(line => (line.kind === 'message' ? line.id : line.kind)), ['r'], 'the other queued one is the prompt after the turn')
})

test('the parser is told the turn is over however it ends, so nothing it holds keeps the process alive', async () => {
  const run = (agent: ReturnType<typeof drivenProcess>, over: () => void, signals: AbortSignal[] = []) =>
    runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals, driver: 'agent', parser: { push: () => [], result: () => ({ text: 'done' }), over } })
  let answered = 0
  const exited = drivenProcess()
  const turn = run(exited, () => answered++)
  exited.exit(0)
  await turn
  assert.equal(answered, 1, 'an answered turn')

  let failed = 0
  const crashed = drivenProcess()
  const crash = run(crashed, () => failed++)
  crashed.exit(1)
  await assert.rejects(crash)
  assert.equal(failed, 1, 'a failed turn')

  let killed = 0
  const kill = new AbortController()
  const turnKilled = run(drivenProcess(), () => killed++, [kill.signal])
  kill.abort()
  await assert.rejects(turnKilled, /aborted/)
  assert.equal(killed, 1, 'a killed turn')
})

test('a message that needs a turn of its own ends the turn under way, as over and not stopped, and waits for the next prompt, with the ones after it; the log says what the turn was running', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { appendInbox } = await import('./inbox.js')
  const inbox = join(await mkdtemp(join(tmpdir(), 'inbox-own-turn-')), 'inbox.jsonl')
  const agent = drivenProcess()
  const steered: string[] = []
  let stopping = false
  const parser: AgentCliParser = {
    push: line => (line.startsWith('read ') ? [{ type: 'steered', text: 'x', id: line.slice(5) }] : []),
    // The CLI says its interrupted turn stopped, as it says the person's Stop.
    result: () => ({ text: 'half', ...(stopping ? { stopped: true as const } : {}) }),
    steer: message => {
      if (stopping) return false
      steered.push(message.id)
      return true
    },
    stop: () => {
      stopping = true
      return true
    },
    running: () => ['pnpm test'],
  }
  const said: DriverEvent[] = []
  const ownTurn = (line: { text: string }): boolean => line.text.startsWith('On Fable:')
  const turn = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: e => said.push(e), signals: [], driver: 'agent', parser, inbox, ownTurn })
  await appendInbox(inbox, { kind: 'message', text: 'Read this now.', id: 'a' })
  await until(() => steered.length === 1)
  agent.say('read a')
  await appendInbox(inbox, { kind: 'message', text: 'On Fable: go on.', id: 'b' })
  await appendInbox(inbox, { kind: 'message', text: 'And this.', id: 'c' })
  await until(() => stopping && said.some(e => e.type === 'notice'))
  assert.deepEqual(steered, ['a'], 'neither it nor the one after it reaches the turn that ends')
  assert.deepEqual(
    said.flatMap(e => (e.type === 'notice' ? [e.message] : [])),
    [endedForNextLine(['pnpm test'])],
  )
  assert.match(endedForNextLine(['pnpm test']), /This was stopped too: pnpm test\.$/)
  agent.exit(1)
  const done = await turn
  assert.equal(done.stopped, undefined, 'over, not stopped: the turns after it go on')
  assert.deepEqual(done.held?.map(line => (line.kind === 'message' ? line.id : line.kind)), ['b', 'c'], 'it goes next, in order')
  assert.deepEqual(agent.killed, [], 'the agent ended its turn itself')
})

test('a message for after the turn that needs a turn of its own waits for the turn to end, which nothing cuts short', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { appendInbox } = await import('./inbox.js')
  const inbox = join(await mkdtemp(join(tmpdir(), 'inbox-own-later-')), 'inbox.jsonl')
  const agent = drivenProcess()
  let stops = 0
  const parser: AgentCliParser = { push: () => [], result: () => ({ text: 'all of it' }), steer: () => true, stop: () => (stops++, true) }
  const said: DriverEvent[] = []
  const turn = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: e => said.push(e), signals: [], driver: 'agent', parser, inbox, ownTurn: () => true })
  await appendInbox(inbox, { kind: 'message', text: 'On Fable, after.', id: 'q', later: true })
  await until(() => said.some(e => e.type === 'queued'))
  assert.equal(stops, 0)
  agent.exit(0)
  const done = await turn
  assert.deepEqual(done.held?.map(line => (line.kind === 'message' ? line.id : line.kind)), ['q'])
  assert.equal(stops, 0, 'the turn went to its end')
})

test('a turn ended for a message that needs a turn of its own, whose agent does not end it in time, is ended by its process, and is over all the same: the message goes next, not lost to a failed session', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { appendInbox } = await import('./inbox.js')
  const inbox = join(await mkdtemp(join(tmpdir(), 'inbox-own-slow-')), 'inbox.jsonl')
  const agent = drivenProcess()
  let stopping = false
  let turned: Promise<DriverTurn> | undefined
  const parser: AgentCliParser = { push: () => [], result: () => ({ text: 'half' }), steer: () => !stopping, stop: () => (stopping = true), running: () => [], failure: () => '' }
  // The grace is a timeout: mocked from the start, the inbox read every 250 ms on its own interval, waited for by turns of the event loop.
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const turn0 = runAgentProviderTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser, inbox, ownTurn: () => true })
    turned = turn0
    await appendInbox(inbox, { kind: 'message', text: 'On Fable: go on.', id: 'b' })
    for (const end = Date.now() + 5000; !stopping && Date.now() < end; ) await new Promise(resolve => setImmediate(resolve))
    assert.equal(stopping, true)
    // Codex's interrupt waits on what the agent runs: past the grace, its process is ended.
    mock.timers.tick(10_000)
    assert.deepEqual(agent.killed, ['SIGTERM'])
  } finally {
    mock.timers.reset()
  }
  const turn = turned!
  agent.exit(null)
  const done = await turn
  assert.equal(done.stopped, undefined)
  assert.deepEqual(done.held?.map(line => (line.kind === 'message' ? line.id : line.kind)), ['b'])
})
