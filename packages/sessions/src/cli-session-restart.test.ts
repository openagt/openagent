import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough, Readable, Writable } from 'node:stream'
import { test } from 'node:test'
import { restartedPrompt, restartOf } from './log/go-on.js'
import { runCodingAgentTurn, type AgentCliParser, type SpawnLike, type SpawnedProcess, takeInbox, FOR_RESTART } from '@openagt/agent-driver'
import { parkForRestart } from './engine/restart.js'
import { waitingPath } from './engine/session-lock.js'

// What a restart cut off (#2452): the commands the agent was running as OpenAgent paused it, read
// off its CLI as the pause came, end its turn with it, and the line that resumes the session names them.

/** An agent CLI whose lines and exit the test says. */
function drivenProcess() {
  const stdout = new PassThrough()
  let fireClose: (code: number | null) => void = () => {}
  const spawn: SpawnLike = () => {
    const proc: SpawnedProcess = {
      stdout,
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
  return {
    spawn,
    exit: (code: number | null) => {
      stdout.end()
      setImmediate(() => fireClose(code))
    },
  }
}

/** A parser whose agent runs `running` until it is asked to stop, which ends it all. */
function workingParser(running: string[]): AgentCliParser {
  let now = running
  return {
    push: () => [],
    result: () => ({ text: 'Running the tests.', stopped: true }),
    stop: () => {
      now = []
      return true
    },
    running: () => now,
  }
}

test('a turn a restart ends says what its agent was running as the pause came', async () => {
  const agent = drivenProcess()
  const stop = new AbortController()
  const turn = runCodingAgentTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser: workingParser(['pnpm test:changed', 'pnpm dev']), stop: stop.signal })
  stop.abort(FOR_RESTART)
  agent.exit(1)
  assert.deepEqual(await turn, { text: 'Running the tests.', stopped: true, cutOff: ['pnpm test:changed', 'pnpm dev'] })
})

test("the person's Stop cuts nothing off: what runs in the background goes on", async () => {
  const agent = drivenProcess()
  const stop = new AbortController()
  const turn = runCodingAgentTurn({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser: workingParser(['pnpm test:changed']), stop: stop.signal })
  stop.abort()
  agent.exit(1)
  assert.deepEqual(await turn, { text: 'Running the tests.', stopped: true })
})

test('the line that resumes a paused session names what the restart cut off, and reads back as OpenAgent’s', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'restart-cut-off-'))
  try {
    await parkForRestart(repo, 'session-1', [{ kind: 'message', text: 'Also update the docs.' }], ['pnpm test:changed'])
    const [restarted, message] = await takeInbox(waitingPath(repo, 'session-1'))
    const text = restarted?.kind === 'message' ? restarted.text : ''
    assert.equal(text, restartedPrompt(['pnpm test:changed']))
    assert.ok(text.startsWith(`${restartedPrompt([])}\n\n`))
    assert.match(text, /cut off before they finished:\n- pnpm test:changed$/)
    assert.deepEqual(restartOf(text), { updated: false, cutOff: ['pnpm test:changed'] })
    assert.deepEqual(message, { kind: 'message', text: 'Also update the docs.' })

    // Nothing running: the line alone.
    await parkForRestart(repo, 'session-2', [])
    const [alone] = await takeInbox(waitingPath(repo, 'session-2'))
    assert.deepEqual(alone, { kind: 'message', text: restartedPrompt([]), by: { openagent: 'restart' } })
    assert.deepEqual(restartOf(restartedPrompt([])), { updated: false, cutOff: [] })
    assert.equal(restartOf('Fix the parser.'), undefined)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})
