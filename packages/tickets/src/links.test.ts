import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { ticketLink, ticketPage } from './links.js'

test("a ticket's page is under its project's address on the dashboard, its folder's name; its link opens it (#3003)", () => {
  const url = ticketPage('https://box.ts.net', '/home/rom/My Project', '2026-12-23_a b.md')
  assert.equal(url, 'https://box.ts.net/my-project/tickets/2026-12-23_a%20b.md')
  assert.equal(ticketLink(url), `[Ticket](${url})`)
})

test("its skill has an agent write a ticket's link where it names the ticket on the git host, and the linked Closes line in a pull request: nothing else links one (#3003)", async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /write the ticket's `link` there, on a line of its own: `\[Ticket\]\(<url>\)`, which opens its page\./)
  assert.match(skill, /A pull request that closes a ticket has its line `Closes \[tickets\/<file>\]\(<url>\)`/)
  assert.match(skill, /nothing else links a ticket for you/)
})

test("its skill says how an agent answering or working on an issue uses the issue's ticket, which the reply skill no longer says (#3071)", async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /^## An issue's ticket$/m)
  assert.match(skill, /^An issue's ticket is the open ticket whose `Issue:` line links the issue \(`tickets list`, its `issue`\)\. Before you answer on an issue, or work on it, read its ticket with its plan/m)
  assert.match(skill, /^- its ticket is held by someone else, or in review \(its `PR:` line\) with a pull request not yours: it is being worked; say so where you were asked/m)
  assert.match(skill, /^- else claim it before you start, [^\n]*If the work fails, release your claim\.$/m)
  assert.match(skill, /^A new issue you answer gets a ticket from you before you answer, when it has none: its `Issue:` line linking the issue, with no plan\. Any other issue with no ticket: write none for it\.$/m)
  assert.match(skill, /^When someone with write access settles a choice a ticket's plan names, [^\n]*claim the ticket, write into the plan who settled what and where, rate it again, and release your claim\.$/m)
  // A merged pull request closes its tickets as Tickets is told of it, not at an update from the tracker.
  assert.doesNotMatch(skill, /update from the issue tracker/)
})
