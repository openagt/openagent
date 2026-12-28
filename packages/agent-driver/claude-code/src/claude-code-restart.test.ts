import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PassThrough, Readable, Writable } from 'node:stream'
import { restartOf, restartedPrompt } from '@openagt/hooks'
import { type SpawnLike, type SpawnedProcess, FOR_RESTART } from '@openagt/agent-driver'
import { ClaudeCodeDriver } from './claude-code.js'

// An OpenAgent restart ends a Claude Code turn idle on a command in the background, and the command
// with it: the turn names that command as cut off, so the line that resumes the run (and the chat's
// note of it) says it.

/**
 * A fake `claude` whose agent runs a command in the background and idles on it, as Claude Code
 * 2.1.330 does: asked to stop the command's task, it says the task gone; its stdin closed, it exits,
 * as the installed claude does (`claude-code-steer-wire.test.ts`); killed, it exits. What it was
 * asked over stdin, and whether it was killed, are in `seen`.
 */
function claudeIdleOnACommand(idle: () => void, seen: { requests: unknown[]; killed: boolean }): SpawnLike {
  return () => {
    const stdout = new PassThrough()
    const say = (line: object): void => void stdout.write(JSON.stringify({ ...line, session_id: 'r1' }) + '\n')
    const stdin = new Writable({
      write(chunk, _e, cb) {
        for (const line of String(chunk).split('\n').filter(Boolean)) {
          const said = JSON.parse(line) as { type?: string; request?: { subtype?: string; task_id?: string } }
          if (said.type === 'control_request') {
            seen.requests.push(said.request)
            if (said.request?.subtype === 'stop_task') say({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })
            continue
          }
          if (said.type !== 'user') continue
          say({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' })
          say({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 150 && echo finished', run_in_background: true } }] } })
          say({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'Wait 150 seconds' }] })
          say({ type: 'system', subtype: 'task_started', task_id: 'b1', tool_use_id: 'toolu_1', is_backgrounded: true, task_type: 'local_bash' })
          say({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Command running in background with ID: b1.' }] } })
          say({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'It runs in the background now.' }] } })
          say({ type: 'result', subtype: 'success', is_error: false, result: 'It runs in the background now.' })
          setImmediate(idle)
        }
        cb()
      },
      final(cb) {
        stdout.end()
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
        seen.killed = true
        stdout.end()
        return true
      },
    }
    return proc
  }
}

test('a restart while the agent idles on a command in the background ends the command and the turn at once, and names the command as cut off, for the line that resumes the run', async () => {
  const stop = new AbortController()
  const seen = { requests: [] as unknown[], killed: false }
  const driver = new ClaudeCodeDriver({ spawn: claudeIdleOnACommand(() => stop.abort(FOR_RESTART), seen) })
  const session = await driver.start({ cwd: '/empty', stop: stop.signal })
  const started = Date.now()
  const turn = await session.prompt('Run `sleep 150 && echo finished` and tell me what it printed.')
  assert.equal(turn.stopped, true)
  assert.deepEqual(seen.requests.filter(request => (request as { subtype?: string }).subtype?.startsWith('stop')), [{ subtype: 'stop_task', task_id: 'b1' }], 'the command is stopped')
  assert.equal(seen.killed, false, 'the CLI exited on its own, not killed after the grace')
  assert.ok(Date.now() - started < 5_000, `ended in ${Date.now() - started} ms`)
  assert.deepEqual(turn.cutOff, ['sleep 150 && echo finished'])
  assert.deepEqual(restartOf(restartedPrompt(turn.cutOff ?? []))?.cutOff, ['sleep 150 && echo finished'])
})
