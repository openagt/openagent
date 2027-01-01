import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { issueClaims } from './claimants.js'
import type { TicketsFs } from './tickets.js'

const treeFs = (tree: Record<string, string>): TicketsFs => ({
  list: async dir => Object.keys(tree).filter(p => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map(p => p.slice(dir.length + 1)),
  read: async path => tree[path],
})

test('the agents assigned to each issue an open ticket tracks: who claimed the ticket, its holder now first, then its claims, newest first, each once; a ticket with no issue or no claim is left out', async () => {
  const issue = 'https://github.com/o/r/issues/2861'
  const claims = await issueClaims(
    treeFs({
      'tickets/2026-12-01_a.md': `Issue: [#2861](${issue})\n\n# A\n`,
      'tickets/2026-12-01_a.lock.md': 'CLAIMED: session-3\n',
      'tickets/2026-12-01_a.claims.md': 'session-3\nsession-2\nagent-old-branch\n',
      'tickets/2026-12-02_b.md': 'Issue: [#7](https://github.com/o/r/issues/7)\n\n# B\n',
      'tickets/2026-12-03_c.md': '# C, no issue\n',
      'tickets/2026-12-03_c.claims.md': 'session-9\n',
      'tickets/2026-12-04_d.md': 'Issue: [#8](https://github.com/o/r/issues/8)\n\n# D\n',
      'tickets/2026-12-04_d.lock.md': 'CLAIMED: session-1\n',
      'tickets/closed/2026-11-01_e.md': 'Issue: [#5](https://github.com/o/r/issues/5)\n\n# E\n',
      'tickets/closed/2026-11-01_e.claims.md': 'session-0\n',
    }),
  )
  assert.deepEqual(
    [...claims].sort((a, b) => a.issue.localeCompare(b.issue)),
    [
      { issue, agents: ['session-3', 'session-2', 'agent-old-branch'] },
      { issue: 'https://github.com/o/r/issues/8', agents: ['session-1'] },
    ],
    'a lock from before claims were recorded still names its holder; a closed ticket is no work',
  )
})
