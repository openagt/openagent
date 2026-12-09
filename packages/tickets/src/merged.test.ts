import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { projectDataDir, writeFileWhole } from '@openagt/store-filesystem'
import { closeMergedTickets, ticketsClosedBy } from './merged.js'
import type { Ticket } from './tickets.js'

// The tickets a pull request closes close the moment it merges, not at the next update from the
// tracker: ticket clean-event-urls-without-random-suffix stayed In review after its PR #11 was
// merged from the session's page (2026-12-03).

const git = nodeGitRunner()
const PR = { number: 11, url: 'https://github.com/suleimansh/ticket-platform/pull/11' }

const row = (file: string, pr?: Ticket['pr']): Ticket => ({ file, title: file, summary: '', date: '2026-12-03', planned: false, ...(pr ? { pr } : {}) }) as Ticket

test("a merged request closes the tickets whose PR: line links it, and the ones its body names; no other", () => {
  const tickets = [
    row('2026-12-03_clean-event-urls-without-random-suffix.md', { label: '#11', url: 'https://github.com/suleimansh/ticket-platform/pull/11/' }),
    row('2026-12-03_bare.md', { label: '#11' }),
    row('2026-12-03_named.md'),
    row('2026-12-03_other-pr.md', { label: '#12', url: 'https://github.com/suleimansh/ticket-platform/pull/12' }),
    row('2026-12-03_no-pr.md'),
  ]
  const body = 'Fixes the URLs.\n\nCloses tickets/2026-12-03_named.md\nCloses #4'
  assert.deepEqual(ticketsClosedBy(tickets, { ...PR, body }), ['2026-12-03_clean-event-urls-without-random-suffix.md', '2026-12-03_bare.md', '2026-12-03_named.md'])
  assert.deepEqual(ticketsClosedBy(tickets, { number: 12, url: 'https://github.com/suleimansh/ticket-platform/pull/12' }), ['2026-12-03_other-pr.md'])
})

test('the merge closes them in the project\'s data, each with its plan, kept under closed/ naming the request; one someone holds stays open', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tickets-merged-')))
  try {
    await git(['init', '-q', '-b', 'main'], root)
    await git(['config', 'user.email', 's@s'], root)
    await git(['config', 'user.name', 's'], root)
    await writeFile(join(root, 'README.md'), '# t\n')
    await git(['add', '-A'], root)
    await git(['commit', '-q', '-m', 'init'], root)
    const tickets = join(await projectDataDir(root), 'tickets')
    await writeFileWhole(join(tickets, '2026-12-03_clean-event-urls.md'), `PR: [#11](${PR.url})\n\n# Clean event URLs\n`)
    await writeFileWhole(join(tickets, '2026-12-03_clean-event-urls.plan.md'), '# [Plan] Clean event URLs\n')
    await writeFileWhole(join(tickets, '2026-12-03_held.md'), `PR: [#11](${PR.url})\n\n# Held\n`)
    await writeFileWhole(join(tickets, '2026-12-03_held.lock.md'), 'Holder: agent-other\n')
    await writeFileWhole(join(tickets, '2026-12-03_named.md'), 'Priority: 3\n\n# Named in the body\n')
    await writeFileWhole(join(tickets, '2026-12-03_unrelated.md'), '# Unrelated\n')
    assert.deepEqual(await closeMergedTickets(root, { ...PR, body: 'Closes tickets/2026-12-03_named.md' }, git), ['2026-12-03_clean-event-urls.md', '2026-12-03_named.md'])
    assert.deepEqual((await readdir(tickets)).sort(), ['2026-12-03_held.lock.md', '2026-12-03_held.md', '2026-12-03_unrelated.md', 'closed'])
    const closed = join(tickets, 'closed')
    assert.deepEqual((await readdir(closed)).sort(), ['2026-12-03_clean-event-urls.md', '2026-12-03_clean-event-urls.plan.md', '2026-12-03_named.md'])
    // Its own PR: line stands; one the body named gets the request's.
    assert.match(await readFile(join(closed, '2026-12-03_clean-event-urls.md'), 'utf8'), /^Closed: \d{4}-\d{2}-\d{2}\nPR: \[#11\]\(https:\/\/github\.com\/suleimansh\/ticket-platform\/pull\/11\)\n\n# Clean event URLs\n$/)
    assert.match(await readFile(join(closed, '2026-12-03_named.md'), 'utf8'), /^Closed: \d{4}-\d{2}-\d{2}\nPR: \[#11\]\(https:\/\/github\.com\/suleimansh\/ticket-platform\/pull\/11\)\nPriority: 3\n\n# Named in the body\n$/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
