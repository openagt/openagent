import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { closedContent, prLine, today } from './close.js'
import { readTicket, readTickets, type TicketsFs } from './tickets.js'

// A closed ticket is kept, so a link to it still opens: #2626's first comment linked ticket
// 2026-12-09_agent-session-byline, whose page said "This ticket does not exist." once its pull
// request merged.

test('closing writes the day first, and the pull request where the ticket names none', () => {
  const pr = { url: 'https://github.com/o/r/pull/2627' }
  assert.equal(prLine(pr), 'PR: [#2627](https://github.com/o/r/pull/2627)')
  assert.equal(prLine({ url: 'https://example.com/merge-requests/9' }), 'PR: https://example.com/merge-requests/9')
  assert.equal(closedContent('# A\n', '2026-12-09', pr), 'Closed: 2026-12-09\nPR: [#2627](https://github.com/o/r/pull/2627)\n\n# A\n')
  assert.equal(closedContent('PR: [#1](https://github.com/o/r/pull/1)\n\n# A\n', '2026-12-09', pr), 'Closed: 2026-12-09\nPR: [#1](https://github.com/o/r/pull/1)\n\n# A\n')
  assert.equal(closedContent('Priority: 2\n\n# A\n', '2026-12-09'), 'Closed: 2026-12-09\nPriority: 2\n\n# A\n')
  assert.equal(closedContent('no title\n', '2026-12-09'), 'Closed: 2026-12-09\n\nno title\n')
  assert.equal(today(new Date('2026-12-09T23:59:00Z')), '2026-12-09')
})

test('a closed ticket reads by its name, as closed, with its plan; no list holds it; an open one of that name comes first', async () => {
  const files: Record<string, string> = {
    'tickets/2026-12-09_open.md': '# Open\n',
    'tickets/closed/2026-12-09_byline.md': 'Closed: 2026-12-09\nPR: [#2627](https://github.com/o/r/pull/2627)\n\n# Byline\n',
    'tickets/closed/2026-12-09_byline.plan.md': 'Effort: 1\n\n# [Plan] Byline\n',
    'tickets/closed/2026-12-09_open.md': 'Closed: 2026-12-01\n\n# Open, once\n',
  }
  const fs: TicketsFs = {
    list: async dir => [...new Set(Object.keys(files).filter(path => path.startsWith(`${dir}/`)).map(path => path.slice(dir.length + 1).split('/')[0]!))],
    read: async path => files[path],
  }
  assert.deepEqual((await readTickets('tickets', fs)).map(t => t.file), ['2026-12-09_open.md'])
  const closed = await readTicket('tickets', '2026-12-09_byline.md', fs)
  assert.deepEqual(closed?.closed, { on: '2026-12-09' })
  assert.deepEqual(closed?.pr, { label: '#2627', url: 'https://github.com/o/r/pull/2627' })
  assert.equal(closed?.planned, true)
  assert.equal(closed?.effort, 1)
  assert.equal((await readTicket('tickets', '2026-12-09_open.md', fs))?.closed, undefined)
  assert.equal(await readTicket('tickets', '2026-12-09_gone.md', fs), null)
})
