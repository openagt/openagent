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
