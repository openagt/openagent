import '../../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { eventsOf } from '../../reads/session-events.js'
import type { AnyDiaryLine } from '../../record.js'
import { doingOf } from './doing.js'

test('what a working session is doing, by its events: the last tool it used with what, or the last thing it said, on one line; the call it is at, the last tool, and how many calls it made', () => {
  const doing = (lines: AnyDiaryLine[]) => doingOf(eventsOf(lines))
  assert.deepEqual(doing([{ kind: 'start', prompt: 'do it' }, { kind: 'action', label: 'Read', detail: 'a.ts' }, { kind: 'action', label: 'Edit', detail: 'src/\n  login.ts' }, { kind: 'cost', usd: 1 }]), { doing: 'Edit src/ login.ts', step: { label: 'Edit', detail: 'src/\n  login.ts' }, tool: 'Edit', calls: 2 })
  // The call with the agent's own words for it, which the chat says it by.
  assert.deepEqual(doing([{ kind: 'action', label: 'Bash', detail: 'cd /work/app && pnpm test --filter web', summary: 'Run the web tests' }])?.step, { label: 'Bash', detail: 'cd /work/app && pnpm test --filter web', summary: 'Run the web tests' })
  assert.deepEqual(doing([{ kind: 'action', label: 'Bash' }, { kind: 'said', text: 'x'.repeat(200) }]), { doing: 'x'.repeat(139) + '…', tool: 'Bash', calls: 1 }, 'the last thing said, cut to a line')
  assert.equal(doing([{ kind: 'start', prompt: 'do it' }]), undefined, 'nothing done yet')
})
