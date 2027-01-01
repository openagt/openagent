import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const SKILL = new URL('../commands/update-tickets/SKILL.md', import.meta.url)

/** The skill's schedule check, the `when: |-` block of its front matter, unindented. */
async function whenCheck(): Promise<string> {
  const text = await readFile(SKILL, 'utf8')
  const lines = text.split('\n')
  const start = lines.indexOf('  when: |-')
  assert.ok(start > 0, 'the skill has a schedule check')
  const block: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('    ')) break
    block.push(line.slice(4))
  }
  return block.join('\n')
}

/**
 * Runs the check through `sh`, as the scheduler does, against a tracker where `gh` lists the issues `changed` since the
 * last import (each as GitHub's GraphQL answers it), and tickets with the given meta and list, the issues agents at work are
 * `assigned` to as `tickets assigned` answers (`null`: it fails), and returns what it printed. With no meta, `tickets` fails
 * as a command the shell cannot find does.
 */
async function due(meta: object | undefined, tickets: object[], changed: object[] = [], assigned: object[] | null = []): Promise<string> {
  const bin = await mkdtemp(join(tmpdir(), 'update-tickets-when-'))
  try {
    // The search the check asks for decides what `gh` finds: none since a time that is no time.
    await writeFile(join(bin, 'changed.json'), JSON.stringify({ data: { repository: { issues: { nodes: changed } } } }))
    await writeFile(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n  *'api graphql'*'since=20'*) cat '${join(bin, 'changed.json')}' ;;\n  *) echo '[]' ;;\nesac\n`)
    await chmod(join(bin, 'gh'), 0o755)
    const missing = '#!/bin/sh\necho "sh: 1: tickets: not found" >&2\nexit 127\n'
    await writeFile(join(bin, 'tickets'), meta === undefined ? missing : `#!/bin/sh\ncase "$1" in\n  meta) echo '${JSON.stringify(meta)}' ;;\n  list) echo '${JSON.stringify(tickets)}' ;;\n  assigned) ${assigned === null ? 'echo "tickets: no project" >&2; exit 1' : `echo '${JSON.stringify(assigned)}'`} ;;\n  close-merged) echo '{"ok":true,"closed":[]}' ;;\n  *) exit 2 ;;\nesac\n`)
    await chmod(join(bin, 'tickets'), 0o755)
    const { stdout } = await promisify(execFile)('sh', ['-c', await whenCheck()], { env: { ...process.env, PATH: [bin, process.env.PATH ?? ''].join(delimiter) } })
    return stdout
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
}

const TICKET = { file: '2026-12-03_seat-map.md', title: 'Venues with a seat map', pr: { label: '#4', url: 'https://github.com/o/r/pull/4' } }
const IMPORTED = { lastImportedAt: '2026-12-03T10:00:00Z' }

test('a project whose tickets were never imported is due for an update, whether it has tickets or not', async () => {
  // Sessions wrote tickets, nothing was imported: the tracker search for "since null" finds nothing, yet the tickets
  // must still catch up once, or they never match the tracker.
  assert.equal(await due({}, [TICKET]), 'Nothing was imported yet: this is the first import.\n')
  assert.equal(await due({}, []), 'Nothing was imported yet: this is the first import.\n')
  assert.equal(await due(IMPORTED, [TICKET]), '', 'once imported, an update waits for a change on the tracker')
})

test('an issue changed since the last import is due; a check that cannot read the last import fails, never saying there is no work', async () => {
  assert.equal(await due(IMPORTED, [], [{ number: 27, title: 'Say "hi"', url: 'https://github.com/o/r/issues/27', state: 'OPEN' }]), 'An issue changed: #27, "Say "hi"" (https://github.com/o/r/issues/27).\n')
  // With no `tickets` on its PATH, the check asked the tracker for what changed since no time, which is nothing: three days of new issues went unseen.
  await assert.rejects(due(undefined, []), (err: { code?: number; stderr?: string }) => err.code !== 0 && /tickets/.test(err.stderr ?? ''))
})

test('a closed issue is due only while an open ticket still links it: one whose ticket closed, or that has none, is no work (#2810)', async () => {
  // #2811 merged and closed #2810, whose ticket the merge closed too: an update started only to say so.
  const closed = { number: 2810, title: 'Settings › Updates says Reload', url: 'https://github.com/o/r/issues/2810', state: 'CLOSED' }
  const ticket = { file: '2026-12-14_updates-page.md', title: 'Settings › Updates loads the new build at once', issue: { label: '#2810', url: 'https://github.com/O/r/issues/2810' } }
  assert.equal(await due(IMPORTED, [ticket], [closed]), 'An issue changed: #2810, "Settings › Updates says Reload" (https://github.com/o/r/issues/2810).\n', 'its ticket is still open: it closes')
  assert.equal(await due(IMPORTED, [], [closed]), '')
  assert.equal(await due(IMPORTED, [TICKET], [closed]), '', 'an open ticket that links another issue is not its')
  assert.equal(await due(IMPORTED, [], [{ ...closed, state: 'OPEN' }]), 'An issue changed: #2810, "Settings › Updates says Reload" (https://github.com/o/r/issues/2810).\n', 'an open one may need a ticket')
})

test("the first update over tickets written here matches the tracker to them instead of refusing", async () => {
  const text = await readFile(SKILL, 'utf8')
  assert.doesNotMatch(text, /tickets but no such time, show an error/)
  assert.match(text, /If there are tickets but no such time, [^\n]*first update[^\n]*`Issue:` line links it, else when the two have the same title/)
  assert.match(text, /4\. Record the time you noted as the new import time\./)
})

test('an issue an agent at work is assigned to is no change while it works: it works on it, and updates its ticket (#2804, #2610, #3071)', async () => {
  // Five updates started on #2804 while a session worked on it, one per comment, and each only moved the import time.
  const changed = [
    { number: 2804, title: 'One Esc closes a popup', url: 'https://github.com/o/r/issues/2804', state: 'OPEN' },
    { number: 2805, title: 'Another', url: 'https://github.com/o/r/issues/2805', state: 'OPEN' },
  ]
  const held = { file: '2026-12-14_one-esc.md', title: 'One Esc closes a popup', issue: { label: '#2804', url: 'https://github.com/O/r/issues/2804' }, locked: true, lockedBy: '2026-12-14T15-02-11-000Z' }
  const working = [{ issue: 'https://github.com/O/r/issues/2804', agents: ['2026-12-14T15-02-11-000Z'] }]
  assert.equal(await due(IMPORTED, [held], changed.slice(0, 1), working), '')
  assert.equal(await due(IMPORTED, [held], changed, working), 'An issue changed: #2805, "Another" (https://github.com/o/r/issues/2805).\n')
  // A session answering a new issue has no ticket to hold yet (#2610): it is assigned all the same.
  assert.equal(await due(IMPORTED, [], changed.slice(0, 1), working), '')
  // Once none works on it, held by a session that ended or by nobody, its issue counts again.
  assert.equal(await due(IMPORTED, [held], changed.slice(0, 1)), 'An issue changed: #2804, "One Esc closes a popup" (https://github.com/o/r/issues/2804).\n')
  // A check that cannot learn who works on what fails, never saying there is no work.
  await assert.rejects(due(IMPORTED, [held], changed, null), (err: { code?: number }) => err.code === 1)
})

test('the check and the session ask no other plugin: no github-auto-reply, no github command, no merged pull request; who works on an issue, the plugins answer Tickets (#3071)', async () => {
  const text = await readFile(SKILL, 'utf8')
  assert.doesNotMatch(text, /github-auto-reply|github merged|pr list|merged pull request/)
  assert.match(text, /assigned=\$\(tickets assigned\) \|\| exit/)
  assert.match(text, /an issue whose ticket someone holds, or that an agent at work is assigned to \(`tickets assigned` lists them\), has its ticket updated, or made as above, but never closed by you, nor its work queued: whoever works on it does;/)
})

test("an issue whose only change since the last import is comments of OpenAgent's agents is no change: a person's word, an edit, a closing, a new title count", async () => {
  // #2861's session commented on it, from no session started for it: an update started 14 seconds later, and found nothing to do.
  const agents = (said: string): string => `${said}\n\n<!-- openagent -->`
  const issue = {
    number: 2861,
    title: 'Back and forward in the browser',
    url: 'https://github.com/o/r/issues/2861',
    state: 'OPEN',
    createdAt: '2026-12-02T11:44:12Z',
    updatedAt: '2026-12-03T10:08:54Z',
    lastEditedAt: null,
    timelineItems: { nodes: [] },
    comments: {
      nodes: [
        { body: 'Still nothing.', createdAt: '2026-12-02T12:00:00Z', lastEditedAt: null },
        { body: agents('Does Back still do nothing for you?'), createdAt: '2026-12-03T10:08:54Z', lastEditedAt: null },
      ],
    },
  }
  const said = 'An issue changed: #2861, "Back and forward in the browser" (https://github.com/o/r/issues/2861).\n'
  assert.equal(await due(IMPORTED, [], [issue]), '')
  // An agent edited its own comment from before: still its own words.
  const comments = issue.comments.nodes
  assert.equal(await due(IMPORTED, [], [{ ...issue, comments: { nodes: [comments[0], { ...comments[1], createdAt: '2026-12-03T09:00:00Z', lastEditedAt: '2026-12-03T10:08:54Z' }] } }]), '')
  // A person's comment beside the agent's, or theirs edited since; the issue opened, edited, closed or renamed since: each counts.
  assert.equal(await due(IMPORTED, [], [{ ...issue, comments: { nodes: [...comments, { body: 'It does.', createdAt: '2026-12-03T10:09:30Z', lastEditedAt: null }] } }]), said)
  assert.equal(await due(IMPORTED, [], [{ ...issue, comments: { nodes: [{ ...comments[0], lastEditedAt: '2026-12-03T10:05:00Z' }, comments[1]] } }]), said)
  assert.equal(await due(IMPORTED, [], [{ ...issue, createdAt: '2026-12-03T10:01:00Z' }]), said)
  assert.equal(await due(IMPORTED, [], [{ ...issue, lastEditedAt: '2026-12-03T10:05:00Z' }]), said)
  assert.equal(await due(IMPORTED, [], [{ ...issue, timelineItems: { nodes: [{ __typename: 'RenamedTitleEvent' }] } }]), said)
  // A change no comment explains (a comment deleted) counts, as before.
  assert.equal(await due(IMPORTED, [], [{ ...issue, comments: { nodes: comments.slice(0, 1) } }]), said)
})
