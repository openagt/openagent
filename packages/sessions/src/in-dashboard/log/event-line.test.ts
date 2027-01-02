import '../../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { formatSessionEvent } from './event-line.js'
import { pickedIds } from '../../browser.js'

test('pickedIds normalizes a single id or a subset to a list (#332)', () => {
  assert.deepEqual(pickedIds('proceed'), ['proceed'])
  assert.deepEqual(pickedIds(['p0', 'p2']), ['p0', 'p2'])
  assert.deepEqual(pickedIds([]), [])
  assert.deepEqual(pickedIds(''), [])
})

test('formatSessionEvent renders a multi-select choice as a checklist (#332)', () => {
  const line = formatSessionEvent({
    kind: 'choice',
    id: 'ms',
    title: 'Pick problems to deep-dive',
    multi: true,
    options: [
      { id: 'p0', label: 'auth flow', default: true },
      { id: 'p1', label: 'routing' },
    ],
  })
  assert.equal(line, '? Pick problems to deep-dive\n    [x] auth flow\n    [ ] routing')
})

test('formatSessionEvent shows what a tool call did beside its name, and a thought as its own line', () => {
  assert.equal(formatSessionEvent({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'git status --short' } }), '    · Bash  git status --short')
  assert.equal(formatSessionEvent({ kind: 'driver', event: { type: 'action', label: 'Bash' } }), '    · Bash')
  assert.equal(formatSessionEvent({ kind: 'driver', event: { type: 'output', id: 't1', text: '12 passed\nall good' } }), '      → 12 passed all good')
  assert.equal(formatSessionEvent({ kind: 'driver', event: { type: 'output', id: 't1', text: 'boom', failed: true } }), '      ✗ boom')
  assert.equal(formatSessionEvent({ kind: 'driver', event: { type: 'thought', text: 'The test\nfails first.' } }), '    💭 The test fails first.')
})

test('formatSessionEvent renders a single-select choice with the recommended mark (#304)', () => {
  const line = formatSessionEvent({
    kind: 'choice',
    id: 'plan',
    title: 'Approve this plan?',
    recommended: 'proceed',
    options: [
      { id: 'proceed', label: 'Proceed: Vike' },
      { id: 'alt:0', label: 'Use Next.js instead' },
    ],
  })
  assert.equal(line, '? Approve this plan?\n    ● Proceed: Vike\n    ○ Use Next.js instead')
})

test('formatSessionEvent renders a resolved subset, and (none) when empty (#332)', () => {
  assert.equal(
    formatSessionEvent({ kind: 'choice-resolved', id: 'ms', picked: ['p0', 'p2'], by: 'user' }),
    '  ✓ chose p0, p2 (user)',
  )
  assert.equal(
    formatSessionEvent({ kind: 'choice-resolved', id: 'ms', picked: [], by: 'auto' }),
    '  ✓ chose (none) (auto)',
  )
  assert.equal(
    formatSessionEvent({ kind: 'choice-resolved', id: 'plan', picked: 'proceed', by: 'user' }),
    '  ✓ chose proceed (user)',
  )
})

test('formatSessionEvent renders an agent-provider-session line', () => {
  assert.equal(formatSessionEvent({ kind: 'agent-provider-session', agentProviderSessionId: 'abc123' }), '  agent provider session abc123')
  assert.equal(
    formatSessionEvent({ kind: 'agent-provider-session', agentProviderSessionId: 'abc123', agentProviderSessionLink: 'https://x.dev/s/abc123' }),
    '  agent provider session abc123 — https://x.dev/s/abc123',
  )
})

test('formatSessionEvent shows a preview of the driver prompt, not just "prompt sent" (#476)', () => {
  assert.equal(
    formatSessionEvent({ kind: 'driver', event: { type: 'start', prompt: 'Build this app end to end' } }),
    '  › prompt: Build this app end to end',
  )
  // Long prompts are truncated for the one-line feed (the dashboard shows the full text).
  const long = 'x'.repeat(300)
  const line = formatSessionEvent({ kind: 'driver', event: { type: 'start', prompt: long } })!
  assert.ok(line.startsWith('  › prompt: '))
  assert.ok(line.length < 160 && line.endsWith('…'))
})

test('formatSessionEvent distinguishes finished / stopped / failed (#218)', () => {
  assert.equal(formatSessionEvent({ kind: 'end', ok: true }), '✓ finished')
  assert.equal(formatSessionEvent({ kind: 'end', ok: false, stopped: true }), '■ stopped')
  assert.equal(formatSessionEvent({ kind: 'end', ok: false, detail: 'boom' }), '✗ failed: boom')
})

test('formatSessionEvent renders a usage spend line: the price of one turn (#322)', () => {
  assert.equal(formatSessionEvent({ kind: 'usage', costUsd: 0.04 }), '  spend: $0.0400')
})

test('formats the rate-limit line by how much the usage limit actually matters (#517)', () => {
  const at = Date.UTC(2026, 6, 15, 4, 30)
  const line = (status: string) => formatSessionEvent({ kind: 'driver', event: { type: 'rate-limit', limit: { status, window: 'five_hour', resetsAt: at } } })!
  assert.match(line('allowed'), /^\s+· usage limit allowed \(five_hour\)/)
  assert.match(line('allowed_warning'), /^\s+! usage limit almost reached \(five_hour\)/)
  assert.match(line('rejected'), /^\s+✗ usage limit reached \(five_hour\)/)
  // An unseen status still renders rather than blowing up or vanishing.
  assert.match(line('some_new_status'), /usage limit some_new_status/)
  assert.ok(line('allowed').includes(new Date(at).toISOString()))
})
