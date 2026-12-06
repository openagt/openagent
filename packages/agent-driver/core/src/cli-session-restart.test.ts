import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough, Readable, Writable } from 'node:stream'
import { test } from 'node:test'
import { FOR_RESTART, restartedPrompt, restartOf } from '@openagt/hooks'
import { runCliSession, type AgentCliParser, type SpawnLike, type SpawnedProcess } from './cli-session.js'
import { takeInbox } from './inbox.js'
import { parkForRestart } from './engine/restart.js'
import { waitingPath } from './engine/run-lock.js'

// What a restart cut off (#2452): the commands the agent was running as OpenAgent paused it, read
// off its CLI as the pause came, end its turn with it, and the line that resumes the run names them.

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
  const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser: workingParser(['pnpm test:changed', 'pnpm dev']), stop: stop.signal })
  stop.abort(FOR_RESTART)
  agent.exit(1)
  assert.deepEqual(await turn, { text: 'Running the tests.', stopped: true, cutOff: ['pnpm test:changed', 'pnpm dev'] })
})

test("the person's Stop cuts nothing off: what runs in the background goes on", async () => {
  const agent = drivenProcess()
  const stop = new AbortController()
  const turn = runCliSession({ bin: 'agent', args: [], cwd: '/ws', env: {}, prompt: 'go', spawn: agent.spawn, emit: () => {}, signals: [], driver: 'agent', parser: workingParser(['pnpm test:changed']), stop: stop.signal })
  stop.abort()
  agent.exit(1)
  assert.deepEqual(await turn, { text: 'Running the tests.', stopped: true })
})

test('the line that resumes a paused run says the restart was an update only when the app said so as it paused the run', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'restart-updated-'))
  try {
    // A restart with no update (the machine started again): a restart alone.
    await parkForRestart(repo, 'run-1', [])
    const [plain] = await takeInbox(waitingPath(repo, 'run-1'))
    assert.deepEqual(plain, { kind: 'message', text: restartedPrompt([]), by: { openagent: 'restart' } })
    assert.doesNotMatch(restartedPrompt([]), /updated/)

    // The app paused it for an update (`pauseRuns`, whole in restart-process.test.ts): said, once.
    await mkdir(dirname(waitingPath(repo, 'run-2')), { recursive: true })
    await writeFile(join(dirname(waitingPath(repo, 'run-2')), 'run-2.updated'), '')
    await parkForRestart(repo, 'run-2', [], ['pnpm dev'])
    const [updated] = await takeInbox(waitingPath(repo, 'run-2'))
    const text = updated?.kind === 'message' ? updated.text : ''
    assert.match(text, /^OpenAgent restarted \(it was updated\)/)
    assert.deepEqual(restartOf(text), { updated: true, cutOff: ['pnpm dev'] })
    assert.deepEqual(updated?.kind === 'message' ? updated.by : undefined, { openagent: 'update' }, "OpenAgent's own line, for its update")
    await parkForRestart(repo, 'run-2', [])
    const [next] = await takeInbox(waitingPath(repo, 'run-2'))
    assert.deepEqual(next, { kind: 'message', text: restartedPrompt([]), by: { openagent: 'restart' } }, 'the reason is read once')
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('the line that resumes a paused run names what the restart cut off, and reads back as OpenAgent’s', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'restart-cut-off-'))
  try {
    await parkForRestart(repo, 'run-1', [{ kind: 'message', text: 'Also update the docs.' }], ['pnpm test:changed'])
    const [restarted, message] = await takeInbox(waitingPath(repo, 'run-1'))
    const text = restarted?.kind === 'message' ? restarted.text : ''
    assert.equal(text, restartedPrompt(['pnpm test:changed']))
    assert.ok(text.startsWith(`${restartedPrompt([])}\n\n`))
    assert.match(text, /cut off before they finished:\n- pnpm test:changed$/)
    assert.deepEqual(restartOf(text), { updated: false, cutOff: ['pnpm test:changed'] })
    assert.deepEqual(message, { kind: 'message', text: 'Also update the docs.' })

    // Nothing running: the line alone.
    await parkForRestart(repo, 'run-2', [])
    const [alone] = await takeInbox(waitingPath(repo, 'run-2'))
    assert.deepEqual(alone, { kind: 'message', text: restartedPrompt([]), by: { openagent: 'restart' } })
    assert.deepEqual(restartOf(restartedPrompt([])), { updated: false, cutOff: [] })
    assert.equal(restartOf('Fix the parser.'), undefined)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})
