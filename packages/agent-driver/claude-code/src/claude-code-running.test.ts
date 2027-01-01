import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { StreamJsonParser } from './claude-code-stream.js'

// What the agent runs now and has not finished, read off Claude Code's lines: what an OpenAgent
// restart cuts off (`DriverTurn.cutOff`), the line that resumes the session names it.

const say = (line: object): string => JSON.stringify({ ...line, session_id: 's1' })
const bash = (id: string, command: string, background = false) => say({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Bash', input: { command, ...(background ? { run_in_background: true } : {}) } }] } })
const answer = (id: string, content: string) => say({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })
const tasks = (listed: object[]) => say({ type: 'system', subtype: 'background_tasks_changed', tasks: listed })

test('a command the agent waits on sessions until its call is answered', () => {
  const p = new StreamJsonParser()
  p.push(bash('toolu_t', 'pnpm test:changed'))
  assert.deepEqual(p.running(), ['pnpm test:changed'])
  p.push(answer('toolu_t', 'All 1406 tests pass.'))
  assert.deepEqual(p.running(), [])
})

test('work in the background runs until the CLI no longer lists it: a command by what it runs, a subagent by its name', () => {
  const p = new StreamJsonParser()
  p.push(bash('toolu_b', 'pnpm test:changed > tests.log 2>&1', true))
  p.push(tasks([{ task_id: 'b1', task_type: 'local_bash', description: 'Typecheck and run tests of changed packages' }]))
  p.push(say({ type: 'system', subtype: 'task_started', task_id: 'b1', tool_use_id: 'toolu_b', is_backgrounded: true, task_type: 'local_bash' }))
  p.push(answer('toolu_b', 'Command running in background with ID: b1.'))
  p.push(tasks([
    { task_id: 'b1', task_type: 'local_bash', description: 'Typecheck and run tests of changed packages' },
    { task_id: 'a1', task_type: 'local_agent', description: 'Review the diff' },
  ]))
  p.push(bash('toolu_f', 'git log --oneline -3'))
  assert.deepEqual(p.running(), ['git log --oneline -3', 'pnpm test:changed > tests.log 2>&1', 'Review the diff'])

  p.push(answer('toolu_f', 'c2a04696e Ask git a folder’s origin once'))
  p.push(tasks([{ task_id: 'a1', task_type: 'local_agent', description: 'Review the diff' }]))
  assert.deepEqual(p.running(), ['Review the diff'])
})
