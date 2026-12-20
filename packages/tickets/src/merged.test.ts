import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { projectDataDir, writeFileWhole } from '@openagt/store-filesystem'
import { runCli } from './cli.js'
import { closeLeftTickets, closeMergedTickets, linkClosedTickets, namedInBody, ticketsClosedBy } from './merged.js'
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
  const linked = linkClosedTickets(body, new Map([['2026-12-03_named.md', 'https://box.ts.net/p/tickets/2026-12-03_named.md']]))
  assert.equal(linked, 'Fixes the URLs.\n\nCloses [tickets/2026-12-03_named.md](https://box.ts.net/p/tickets/2026-12-03_named.md)\nCloses #4')
  assert.deepEqual(namedInBody(linked), new Set(['2026-12-03_named.md']), 'a linked path closes its ticket too (#2933)')
  assert.equal(linkClosedTickets(linked, new Map([['2026-12-03_named.md', 'https://other']])), linked, 'linked once')
  assert.equal(linkClosedTickets(body, new Map()), body, 'a ticket with no page stays as it is')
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

// #2879 merged while the session that claimed its two tickets had ended without releasing them: both stayed open for good (2026-12-18).

const SESSION = '2026-12-18T14-18-07-017Z'
const HELD = '2026-12-18_held.md'

/** A project whose one ticket, which pull request 11's body closes, `holder` holds; `card` is the holder's run record, when it is a session. */
async function held(holder: string, card?: object) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tickets-held-')))
  await git(['init', '-q', '-b', 'main'], root)
  const data = await projectDataDir(root)
  const tickets = join(data, 'tickets')
  const record = (card: object) => writeFileWhole(join(data, 'agents', 's@s', `${holder}.json`), JSON.stringify({ id: holder, ...card }))
  await writeFileWhole(join(tickets, HELD), '# Held\n')
  await writeFileWhole(join(tickets, '2026-12-18_held.lock.md'), `CLAIMED: ${holder}\n`)
  if (card) await record(card)
  return {
    root,
    record,
    merge: (openedBy?: (run: string) => Promise<boolean>) => closeMergedTickets(root, { ...PR, body: `Closes tickets/${HELD}` }, git, openedBy),
    /** Whether the ticket closed, with its claim, naming the pull request. */
    closed: async () => {
      const text = await readFile(join(tickets, 'closed', HELD), 'utf8').catch(() => undefined)
      if (text === undefined) return false
      assert.match(text, /^PR: \[#11\]\(https:\/\/github\.com\/suleimansh\/ticket-platform\/pull\/11\)$/m)
      assert.deepEqual(await readdir(tickets), ['closed'])
      return true
    },
    release: async () => {
      const out: string[] = []
      assert.equal(await runCli(['release', HELD, '--force'], { cwd: root, stdin: async () => '', stdout: line => out.push(line), stderr: () => {} }), 0)
      return JSON.parse(out.join('\n')) as object
    },
    cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10 }),
  }
}

for (const status of ['done', 'stopped', 'failed']) {
  test(`a ticket held by a session that ended (${status}) without releasing it closes as its pull request merges`, async () => {
    const ticket = await held(SESSION, { status })
    try {
      assert.deepEqual(await ticket.merge(), [HELD])
      assert.equal(await ticket.closed(), true)
    } finally {
      await ticket.cleanup()
    }
  })
}

test('a ticket held by the session that opened the pull request closes while it works: its record names the request, or the caller says it opened it', async () => {
  const recorded = await held(SESSION, { status: 'running', pr: PR })
  const noted = await held(SESSION, { status: 'running' })
  try {
    assert.deepEqual(await recorded.merge(), [HELD])
    assert.equal(await recorded.closed(), true)
    assert.deepEqual(await noted.merge(async run => run === SESSION), [HELD])
    assert.equal(await noted.closed(), true)
  } finally {
    await recorded.cleanup()
    await noted.cleanup()
  }
})

for (const status of ['running', 'waiting', 'paused']) {
  test(`a ticket held by another session still at work (${status}) stays open, and closes once released`, async () => {
    const ticket = await held(SESSION, { status, pr: { number: 12, url: 'https://github.com/suleimansh/ticket-platform/pull/12' } })
    try {
      assert.deepEqual(await ticket.merge(), [])
      assert.deepEqual(await closeLeftTickets(ticket.root, git), [], 'it still works')
      assert.equal(await ticket.closed(), false)
      assert.deepEqual(await ticket.release(), { ok: true, file: `tickets/${HELD}`, closed: true })
      assert.equal(await ticket.closed(), true)
    } finally {
      await ticket.cleanup()
    }
  })
}

test('a ticket held by another session that then ends without releasing it closes at the next check', async () => {
  const ticket = await held(SESSION, { status: 'running' })
  try {
    assert.deepEqual(await ticket.merge(), [])
    await ticket.record({ status: 'done' })
    assert.deepEqual(await closeLeftTickets(ticket.root, git), [HELD])
    assert.equal(await ticket.closed(), true)
  } finally {
    await ticket.cleanup()
  }
})

test('a ticket a person holds, by their branch, stays open, and closes once released', async () => {
  const ticket = await held('suleiman/seat-map')
  try {
    assert.deepEqual(await ticket.merge(), [])
    assert.deepEqual(await closeLeftTickets(ticket.root, git), [])
    assert.equal(await ticket.closed(), false)
    assert.deepEqual(await ticket.release(), { ok: true, file: `tickets/${HELD}`, closed: true })
    assert.equal(await ticket.closed(), true)
  } finally {
    await ticket.cleanup()
  }
})

test('a session that ended holding a ticket no merged pull request closes keeps its claim', async () => {
  const ticket = await held(SESSION, { status: 'done' })
  try {
    assert.deepEqual(await closeLeftTickets(ticket.root, git), [])
    assert.equal(await ticket.closed(), false)
  } finally {
    await ticket.cleanup()
  }
})
