import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ClaudeCodeDriver } from './claude-code.js'
import { appendInbox, FOR_RESTART, type DriverEvent } from '@openagt/agent-driver'

/** Each turn's model: a quick one, as the wire is what is tried. */
const ON_SONNET = { model: 'claude-sonnet-5-5' }

// How Claude Code takes a message mid-turn (a stream-json user line it queues and repeats under
// `--replay-user-messages` once it read it) and the person's Stop (the `interrupt` request) is no
// documented interface. This runs the `claude` on this computer against a stand-in for Anthropic's
// API whose model runs one shell command, so a CLI that changes either fails here, and costs
// nothing. It starts the real `claude`, which the test runner's stand-in first on PATH hands on only
// when told to: only where a person asks for the tests that reach past this repository,
// `OPENAGENT_NETWORK_TESTS=1`, and `claude` is installed.

/** What the real `claude` is started with: the test runner's stand-in hands it on. */
const REAL = { OPENAGENT_TEST_REAL_AGENT: '1' }
const asked = process.env['OPENAGENT_NETWORK_TESTS'] === '1'
const installed = asked && spawnSync('claude', ['--version'], { encoding: 'utf8', env: { ...process.env, ...REAL } }).status === 0
const skip = !asked ? 'starts the real `claude`: OPENAGENT_NETWORK_TESTS=1' : installed ? false : 'no `claude` on PATH: the wire test of steering did not run'

/**
 * Anthropic's Messages API, as far as `claude` needs it: a call with no tool result in it yet is
 * answered with a Bash call of `command`, run in the background when `background` says so; any
 * other with "Done.". Every call's messages are kept.
 */
function standIn(command: string, asked: unknown[][], background: boolean): Promise<Server> {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => (body += String(chunk)))
    req.on('end', () => {
      if (!req.url?.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
        res.writeHead(req.url?.includes('count_tokens') ? 200 : 404, { 'content-type': 'application/json' })
        res.end(req.url?.includes('count_tokens') ? '{"input_tokens":10}' : '{}')
        return
      }
      const call = JSON.parse(body || '{}') as { model?: string; messages?: unknown[] }
      const messages = call.messages ?? []
      asked.push(messages)
      const run = !JSON.stringify(messages).includes('tool_result')
      const sse = (event: string, data: object): void => void res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      sse('message_start', { message: { id: `msg_${asked.length}`, type: 'message', role: 'assistant', model: call.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } })
      if (run) {
        sse('content_block_start', { index: 0, content_block: { type: 'tool_use', id: `toolu_${asked.length}`, name: 'Bash', input: {} } })
        sse('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command, description: 'Wait', ...(background ? { run_in_background: true } : {}) }) } })
      } else {
        sse('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
        sse('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Done.' } })
      }
      sse('content_block_stop', { index: 0 })
      sse('message_delta', { delta: { stop_reason: run ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 5 } })
      sse('message_stop', {})
      res.end()
    })
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

/** `work`, or a failure that says what most likely changed when `claude` never got that far. */
function within<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`claude did not ${what} within 45s: its stream-json input may have changed`)), 45_000)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** A session of the installed claude against the stand-in, and its clean-up. */
async function wired(command: string, { background = false, backgroundWaitMs }: { background?: boolean; backgroundWaitMs?: number } = {}) {
  const asked: unknown[][] = []
  const server = await standIn(command, asked, background)
  const home = mkdtempSync(join(tmpdir(), 'claude-steer-home-'))
  const cwd = mkdtempSync(join(tmpdir(), 'claude-steer-cwd-'))
  const kill = new AbortController()
  const stop = new AbortController()
  const env = {
    ...REAL,
    PATH: process.env['PATH'],
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ANTHROPIC_API_KEY: 'sk-ant-wire-test',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    // A throwaway home against a stand-in API is a sandbox, and says so: run as root, as in a
    // container, `claude` refuses --dangerously-skip-permissions anywhere else.
    IS_SANDBOX: '1',
  }
  const events: DriverEvent[] = []
  let onAction: () => void = () => {}
  const acted = new Promise<void>(resolve => (onAction = resolve))
  const session = await new ClaudeCodeDriver({ env, permissionMode: 'bypassPermissions', ...(backgroundWaitMs !== undefined ? { backgroundWaitMs } : {}) }).start({
    cwd,
    signal: kill.signal,
    stop: stop.signal,
    onEvent: e => {
      events.push(e)
      if (e.type === 'action') onAction()
    },
  })
  return {
    asked,
    events,
    session,
    stop,
    acted,
    inbox: join(cwd, 'inbox.jsonl'),
    done: () => {
      kill.abort()
      server.close()
      rmSync(home, { recursive: true, force: true })
      rmSync(cwd, { recursive: true, force: true })
    },
  }
}

/** Once the driver said the agent idles on its command in the background. */
function idleOnItsCommand(events: readonly DriverEvent[]): Promise<void> {
  return within(
    new Promise<void>(resolve => {
      const timer = setInterval(() => {
        if (!events.some(e => e.type === 'background' && e.tasks.length > 0)) return
        clearInterval(timer)
        resolve()
      }, 100)
    }),
    'go idle on its command',
  )
}

test('the installed claude reads a message sent mid-turn at its next step, and says so', { skip, timeout: 120_000 }, async () => {
  const wire = await wired('sleep 3')
  try {
    const turn = wire.session.prompt('Go.', { ...ON_SONNET, inbox: wire.inbox })
    await within(wire.acted, 'run the command')
    await appendInbox(wire.inbox, { kind: 'message', text: 'Also the README.', id: 'm1' })
    const done = await within(turn, 'end the turn')
    assert.equal(done.text, 'Done.')
    assert.equal(done.held, undefined, 'nothing waits for after the turn')
    assert.ok(wire.events.some(e => e.type === 'steered' && e.id === 'm1' && e.text === 'Also the README.'), JSON.stringify(wire.events.map(e => e.type)))
    // The model's call after the command has the message in it: read in the same turn.
    assert.equal(wire.asked.length, 2)
    assert.ok(JSON.stringify(wire.asked[1]).includes('Also the README.'), JSON.stringify(wire.asked[1]))
  } finally {
    wire.done()
  }
})

test('the installed claude reads a message sent now at once, mid-command: the command goes on in the background, and a message that comes while the agent idles on it is read at once too', { skip, timeout: 120_000 }, async () => {
  // Its own length, so the processes it leaves running, if any, are this test's alone.
  const command = `sleep ${600 + Math.floor(Math.random() * 1000)}`
  const wire = await wired(command)
  try {
    const turn = wire.session.prompt('Go.', { inbox: wire.inbox })
    await within(wire.acted, 'run the command')
    await appendInbox(wire.inbox, { kind: 'message', text: 'Also the README.', id: 'm1' })
    await appendInbox(wire.inbox, { kind: 'now' })
    await idleOnItsCommand(wire.events)
    assert.ok(wire.events.some(e => e.type === 'steered' && e.id === 'm1'), JSON.stringify(wire.events.map(e => e.type)))
    assert.ok(JSON.stringify(wire.asked[1]).includes('Also the README.'), JSON.stringify(wire.asked[1]))
    assert.equal(spawnSync('pgrep', ['-f', `^${command}$`]).status, 0, 'the command still runs')
    await appendInbox(wire.inbox, { kind: 'message', text: 'And the docs.', id: 'm2' })
    await appendInbox(wire.inbox, { kind: 'now' })
    await within(
      new Promise<void>(resolve => {
        const timer = setInterval(() => {
          if (!wire.events.some(e => e.type === 'steered' && e.id === 'm2')) return
          clearInterval(timer)
          resolve()
        }, 100)
      }),
      'read a message while idle on its command',
    )
    wire.stop.abort()
    await within(turn, 'end the stopped turn')
    assert.ok(!wire.events.some(e => e.type === 'error'), JSON.stringify(wire.events.filter(e => e.type === 'error')))
  } finally {
    wire.done()
    spawnSync('pkill', ['-f', `^${command}$`])
  }
})

test('the installed claude stopped mid-command ends its turn at once, stopped and not failed', { skip, timeout: 120_000 }, async () => {
  const wire = await wired('sleep 30')
  try {
    const turn = wire.session.prompt('Go.', ON_SONNET)
    await within(wire.acted, 'run the command')
    const pressed = Date.now()
    wire.stop.abort()
    const done = await within(turn, 'end the stopped turn')
    assert.equal(done.stopped, true)
    assert.ok(Date.now() - pressed < 8_000, `stopped in ${Date.now() - pressed} ms, not killed after the grace`)
    assert.ok(!wire.events.some(e => e.type === 'error'), JSON.stringify(wire.events.filter(e => e.type === 'error')))
  } finally {
    wire.done()
  }
})

test('the installed claude idle on a command it left running in the background says so, and its turn ends once the wait is over', { skip, timeout: 120_000 }, async () => {
  const wire = await wired('sleep 600', { background: true, backgroundWaitMs: 3_000 })
  try {
    const started = Date.now()
    const done = await within(wire.session.prompt('Go.', ON_SONNET), 'end the turn its command outlasted')
    assert.equal(done.text, 'Done.')
    assert.equal(done.stopped, undefined)
    assert.ok(Date.now() - started < 30_000, `ended in ${Date.now() - started} ms`)
    const waits = wire.events.filter(e => e.type === 'background')
    assert.equal(waits[0]?.type === 'background' && waits[0].tasks[0]?.command, 'sleep 600', JSON.stringify(waits))
    assert.ok(wire.events.some(e => e.type === 'notice' && e.message.includes('`sleep 600` still ran')), JSON.stringify(wire.events.map(e => e.type)))
    assert.ok(!wire.events.some(e => e.type === 'error'), JSON.stringify(wire.events.filter(e => e.type === 'error')))
  } finally {
    wire.done()
  }
})

test("the installed claude idle on a command in the background stops that command on its ■, and its turn goes on to its end", { skip, timeout: 120_000 }, async () => {
  const wire = await wired('sleep 600', { background: true })
  try {
    const turn = wire.session.prompt('Go.', { ...ON_SONNET, inbox: wire.inbox })
    // Idle on it: the driver says the task, by the id its ■ stops it by.
    const task = await within(
      new Promise<string>(resolve => {
        const timer = setInterval(() => {
          const wait = wire.events.find(e => e.type === 'background' && e.tasks.length > 0)
          if (wait?.type === 'background') {
            clearInterval(timer)
            resolve(wait.tasks[0]!.id)
          }
        }, 100)
      }),
      'go idle on its command',
    )
    const pressed = Date.now()
    await appendInbox(wire.inbox, { kind: 'stop-task', task })
    const done = await within(turn, 'end the turn once its command was stopped')
    assert.equal(done.text, 'Done.')
    assert.ok(Date.now() - pressed < 15_000, `ended ${Date.now() - pressed} ms after the ■, not after its wait`)
    assert.ok(!wire.events.some(e => e.type === 'notice' && e.message.includes('still ran')), 'stopped by its ■, not by the wait')
  } finally {
    wire.done()
  }
})

test('the installed claude idle on a command in the background, stopped, ends its turn at once, stopped, and the command with it', { skip, timeout: 120_000 }, async () => {
  // Its own length, so the processes it leaves running, if any, are this test's alone.
  const seconds = 600 + Math.floor(Math.random() * 1000)
  const command = `sleep ${seconds}`
  const wire = await wired(command, { background: true })
  try {
    const turn = wire.session.prompt('Go.', ON_SONNET)
    await idleOnItsCommand(wire.events)
    assert.equal(spawnSync('pgrep', ['-f', `^${command}$`]).status, 0, 'the command runs in the background')
    const pressed = Date.now()
    wire.stop.abort()
    const done = await within(turn, 'end the stopped turn')
    assert.equal(done.stopped, true)
    assert.ok(Date.now() - pressed < 8_000, `stopped in ${Date.now() - pressed} ms, not killed after the grace`)
    assert.notEqual(spawnSync('pgrep', ['-f', `^${command}$`]).status, 0, 'the command in the background ended with the turn')
    assert.ok(!wire.events.some(e => e.type === 'error'), JSON.stringify(wire.events.filter(e => e.type === 'error')))
  } finally {
    wire.done()
    spawnSync('pkill', ['-f', `^${command}$`])
  }
})

test('the installed claude idle on a command in the background, stopped for an OpenAgent restart, ends its turn at once, the command with it, and names it as cut off', { skip, timeout: 120_000 }, async () => {
  const seconds = 600 + Math.floor(Math.random() * 1000)
  const command = `sleep ${seconds}`
  const wire = await wired(command, { background: true })
  try {
    const turn = wire.session.prompt('Go.', ON_SONNET)
    await idleOnItsCommand(wire.events)
    const pressed = Date.now()
    wire.stop.abort(FOR_RESTART)
    const done = await within(turn, 'end the turn stopped for the restart')
    assert.equal(done.stopped, true)
    assert.deepEqual(done.cutOff, [command])
    assert.ok(Date.now() - pressed < 8_000, `stopped in ${Date.now() - pressed} ms, not killed after the grace`)
    assert.notEqual(spawnSync('pgrep', ['-f', `^${command}$`]).status, 0, 'the command in the background ended with the turn')
  } finally {
    wire.done()
    spawnSync('pkill', ['-f', `^${command}$`])
  }
})
