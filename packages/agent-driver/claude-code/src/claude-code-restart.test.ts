import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PassThrough, Readable, Writable } from 'node:stream'
import { FOR_RESTART, restartOf, restartedPrompt } from '@openagt/hooks'
import type { SpawnLike, SpawnedProcess } from '@openagt/agent-driver'
import { ClaudeCodeDriver } from './claude-code.js'

// An OpenAgent restart ends a Claude Code turn idle on a command in the background: the turn names
// that command as cut off, so the line that resumes the run (and the chat's note of it) says it.

/** A fake `claude` whose agent runs a command in the background and idles on it, as Claude Code 2.1.330 does; killed, it exits. */
function claudeIdleOnACommand(idle: () => void): SpawnLike {
  return () => {
    const stdout = new PassThrough()
    const say = (line: object): void => void stdout.write(JSON.stringify({ ...line, session_id: 'r1' }) + '\n')
    const stdin = new Writable({
      write(chunk, _e, cb) {
        for (const line of String(chunk).split('\n').filter(Boolean)) {
          if ((JSON.parse(line) as { type?: string }).type !== 'user') continue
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

test('a restart while the agent idles on a command in the background names that command as cut off, for the line that resumes the run', async () => {
  const stop = new AbortController()
  const driver = new ClaudeCodeDriver({ spawn: claudeIdleOnACommand(() => stop.abort(FOR_RESTART)) })
  const session = await driver.start({ cwd: '/empty', stop: stop.signal })
  const turn = await session.prompt('Run `sleep 150 && echo finished` and tell me what it printed.')
  assert.equal(turn.stopped, true)
  assert.deepEqual(turn.cutOff, ['sleep 150 && echo finished'])
  assert.deepEqual(restartOf(restartedPrompt(turn.cutOff ?? [], true))?.cutOff, ['sleep 150 && echo finished'])
})
