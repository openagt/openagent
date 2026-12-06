import { strict as assert } from 'node:assert'
import { mock, test } from 'node:test'
import { spawn } from 'node:child_process'
import { PassThrough, Readable, Writable } from 'node:stream'
import { AgentExitError, runCliSession, type AgentCliParser, type CliIo, type SpawnLike, type SpawnedProcess } from './cli-session.js'
import type { DriverEvent } from '@openagt/hooks'

test('runCliSession streams the parser events and resolves the final turn', async () => {
  const events: DriverEvent[] = []
  const parser: AgentCliParser = {
    push: line => (line === 'hi' ? [{ type: 'text', text: 'hi' }] : []),
    result: () => ({ text: 'done', sessionId: 's1' }),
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
  const turn = await runCliSession({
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
  assert.deepEqual(turn, { text: 'done', sessionId: 's1' })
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
  const promise = runCliSession({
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
  const turn = await runCliSession({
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

test('runCliSession emits no telemetry when the process closes after an abort', async () => {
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
  const promise = runCliSession({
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
  const promise = runCliSession({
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
  const promise = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'the prompt', spawn: () => proc, emit: () => {}, signals: [], driver: 'agent', parser })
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
    return runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: () => proc, emit: () => {}, signals: [], driver: 'agent', parser: { push: () => [], result: () => ({ text: 'half an answer' }), failure: () => failure } })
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
  const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser, stop: stop.signal })
  stop.abort()
  assert.equal(asked, 1, 'the agent is asked to stop')
  // The CLI says its stopped turn failed, and exits so.
  agent.exit(1)
  assert.deepEqual(await turn, { text: '', stopped: true })
  assert.deepEqual(agent.killed, [], 'nothing was killed')
})

test('a stop the agent heard, its turn ended and its work in the background going on, is never ended by force', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const agent = drivenProcess()
    let landed = false
    const parser: AgentCliParser = {
      push: line => {
        if (line === 'interrupted') landed = true
        return []
      },
      result: () => ({ text: '' }),
      stop: () => true,
      stopLanded: () => landed,
    }
    const stop = new AbortController()
    const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser, stop: stop.signal })
    stop.abort()
    agent.say('interrupted')
    for (let turns = 0; turns < 5; turns++) await new Promise(resolve => setImmediate(resolve))
    mock.timers.tick(60_000)
    assert.deepEqual(agent.killed, [], 'its process, and the commands it runs, go on')
    agent.exit(0)
    assert.deepEqual(await turn, { text: '' })
  } finally {
    mock.timers.reset()
  }
})

test('a stop with no turn going (the agent idle on its work in the background) ends nothing: that work goes on', async () => {
  const agent = drivenProcess()
  const parser: AgentCliParser = { push: () => [], result: () => ({ text: 'Waiting on it.' }), stop: () => 'kept' }
  const stop = new AbortController()
  const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser, stop: stop.signal })
  stop.abort()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(agent.killed, [], 'nothing was killed')
  agent.exit(0)
  assert.deepEqual(await turn, { text: 'Waiting on it.' })
})

test('a stop the agent cannot be asked for ends its process instead', async () => {
  const agent = drivenProcess()
  const stop = new AbortController()
  const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser: { push: () => [], result: () => ({ text: '' }), stop: () => false }, stop: stop.signal })
  stop.abort()
  await assert.rejects(turn, /aborted/)
  assert.deepEqual(agent.killed, ['SIGTERM'])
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
  const turn = runCliSession({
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
    steered: async line => `${line.text}\n\nCommit your work.`,
  })
  await appendInbox(inbox, { kind: 'message', text: 'Now.', id: 'a' })
  await appendInbox(inbox, { kind: 'message', text: 'Never mind.', id: 'c' })
  await appendInbox(inbox, { kind: 'message', text: 'Unread.', id: 'd' })
  await appendInbox(inbox, { kind: 'cancel', id: 'c' })
  await appendInbox(inbox, { kind: 'now' })
  // Queued after the Send now: nobody asked for it before the turn's end.
  await appendInbox(inbox, { kind: 'message', text: 'After.', id: 'b', later: true })
  await appendInbox(inbox, { kind: 'stop-task', task: 'b6pgvzpj0' })
  await tick(400)
  assert.deepEqual(steered.map(m => m.id), ['a', 'c', 'd'], 'every message not for later went to the agent')
  assert.deepEqual(steered[0], { id: 'a', text: 'Now.', words: 'Now.\n\nCommit your work.' })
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
  const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: e => said.push(e), signals: [], driver: 'agent', parser, inbox, steered: async line => { assert.equal(line.later, undefined); return `${line.text} (steered)` } })
  const queue = () => said.flatMap(e => (e.type === 'queued' ? [`queued ${e.id}: ${e.text}`] : e.type === 'unqueued' ? [`unqueued ${e.id}`] : []))
  await appendInbox(inbox, { kind: 'message', text: 'After the turn.', id: 'q', later: true })
  await appendInbox(inbox, { kind: 'message', text: 'Also after.', id: 'r', later: true })
  await appendInbox(inbox, { kind: 'message', text: 'Not this one.', id: 'x', later: true })
  await appendInbox(inbox, { kind: 'cancel', id: 'x' })
  await tick(400)
  assert.deepEqual(steered, [], 'queued: they wait for the turn to end')
  assert.deepEqual(queue(), ['queued q: After the turn.', 'queued r: Also after.', 'queued x: Not this one.', 'unqueued x'], 'each is said as it is held, and the one taken back as it goes: its page reads them from the log')
  await appendInbox(inbox, { kind: 'now' })
  await tick(400)
  assert.deepEqual(steered, [], 'a Send now of the others hands no queued one over')
  await appendInbox(inbox, { kind: 'now', id: 'q' })
  await appendInbox(inbox, { kind: 'now', id: 'q' })
  await appendInbox(inbox, { kind: 'now', id: 'x' })
  await appendInbox(inbox, { kind: 'message', text: 'Plain Enter.', id: 'enter' })
  await tick(400)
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

test('a message for later of a group joins the one of its group still queued, one message, said again whole; once that one was taken back or sent now, the next starts another', async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { appendInbox } = await import('./inbox.js')
  const inbox = join(await mkdtemp(join(tmpdir(), 'inbox-group-')), 'inbox.jsonl')
  const agent = drivenProcess()
  const parser: AgentCliParser = { push: () => [], result: () => ({ text: 'done' }), steer: () => true, withdraw: () => {} }
  const said: DriverEvent[] = []
  const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: e => said.push(e), signals: [], driver: 'agent', parser, inbox })
  const github = (id: string, text: string) => ({ kind: 'message' as const, text, id, later: true as const, group: 'github' })
  const queue = () => said.flatMap(e => (e.type === 'queued' ? [`${e.id}: ${e.text}`] : e.type === 'unqueued' ? [`unqueued ${e.id}`] : []))
  await appendInbox(inbox, github('g1', 'First.'))
  await appendInbox(inbox, { kind: 'message', text: 'Mine.', id: 'p', later: true })
  await tick(400)
  await appendInbox(inbox, github('g2', 'Second.'))
  await tick(400)
  assert.deepEqual(queue(), ['g1: First.', 'p: Mine.', 'g1: First.\n\nSecond.'])
  // Taken back: the next is a message of its own.
  await appendInbox(inbox, { kind: 'cancel', id: 'g1' })
  await appendInbox(inbox, github('g3', 'Third.'))
  await tick(400)
  assert.deepEqual(queue().slice(3), ['unqueued g1', 'g3: Third.'])
  agent.exit(0)
  const done = await turn
  assert.deepEqual(done.held?.map(line => (line.kind === 'message' ? `${line.id}: ${line.text}` : line.kind)), ['p: Mine.', 'g3: Third.'], 'what waits for the turn\'s end: the joined one went with its take-back')
})

test("while the turn works, the parts of a queued GitHub message join by key and a drop takes them out, said again in the log; none left, it is taken back and nothing of it waits; a person's queued message is never touched", async () => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { appendInbox } = await import('./inbox.js')
  const inbox = join(await mkdtemp(join(tmpdir(), 'inbox-parts-')), 'inbox.jsonl')
  const agent = drivenProcess()
  const parser: AgentCliParser = { push: () => [], result: () => ({ text: 'done' }), steer: () => true, withdraw: () => {} }
  const said: DriverEvent[] = []
  const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: e => said.push(e), signals: [], driver: 'agent', parser, inbox })
  const NOTE = 'Answer only what you have not answered yet.'
  const github = (id: string, ...keys: string[]) => ({ kind: 'message' as const, text: [...keys.map(key => `c ${key}`), NOTE].join('\n\n'), id, later: true as const, group: 'github', parts: keys.map(key => ({ key, text: `c ${key}` })), note: NOTE })
  const queue = () => said.flatMap(e => (e.type === 'queued' ? [`${e.id}: ${e.text.replace(/\n\n/g, ' | ')}`] : e.type === 'unqueued' ? [`unqueued ${e.id}`] : []))
  await appendInbox(inbox, github('g1', 'a', 'b'))
  await appendInbox(inbox, { kind: 'message', text: 'c a', id: 'p', later: true })
  await appendInbox(inbox, github('g2', 'b', 'c'))
  await tick(400)
  assert.deepEqual(queue(), [`g1: c a | c b | ${NOTE}`, 'p: c a', `g1: c a | c b | c c | ${NOTE}`], 'a part it has already is not taken twice')
  await appendInbox(inbox, { kind: 'drop', group: 'github', parts: ['a', 'c'] })
  await tick(400)
  assert.deepEqual(queue().slice(3), [`g1: c b | ${NOTE}`])
  await appendInbox(inbox, { kind: 'drop', group: 'github', parts: ['b'] })
  await tick(400)
  assert.deepEqual(queue().slice(4), ['unqueued g1'])
  agent.exit(0)
  const done = await turn
  assert.deepEqual(done.held?.map(line => (line.kind === 'message' ? `${line.id}: ${line.text}` : line.kind)), ['p: c a'], "nothing of the GitHub message waits; the person's does, as it was")
})

test('the parser is told the turn is over however it ends, so nothing it holds keeps the process alive', async () => {
  const run = (agent: ReturnType<typeof drivenProcess>, over: () => void, signals: AbortSignal[] = []) =>
    runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals, driver: 'agent', parser: { push: () => [], result: () => ({ text: 'done' }), over } })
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
