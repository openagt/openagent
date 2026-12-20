import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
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
 * Runs the check through `sh`, as the scheduler does, against a tracker where `gh` lists the issues `changed` (each as
 * GitHub's GraphQL answers it) and the pull requests `merged` since the last import, and tickets with the given meta and list, and returns what it printed.
 * With no meta, `tickets` fails as a command the shell cannot find does. `answering` is what `github-auto-reply answering`
 * lists, or `'fails'` for a command that fails, and `answered` what its `answered` lists; with neither, the project has no
 * such command: one on this machine's PATH is left off it.
 */
async function due(meta: object | undefined, tickets: object[], changed: object[] = [], merged: object[] = [], answering?: object[] | 'fails', answered?: object[]): Promise<string> {
  const bin = await mkdtemp(join(tmpdir(), 'update-tickets-when-'))
  try {
    // The search the check asks for decides what `gh` finds: none since a time that is no time.
    await writeFile(join(bin, 'changed.json'), JSON.stringify({ data: { repository: { issues: { nodes: changed } } } }))
    await writeFile(join(bin, 'merged.json'), JSON.stringify(merged))
    await writeFile(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n  *'api graphql'*'since=20'*) cat '${join(bin, 'changed.json')}' ;;\n  *'pr list'*'merged:>=20'*) cat '${join(bin, 'merged.json')}' ;;\n  *) echo '[]' ;;\nesac\n`)
    await chmod(join(bin, 'gh'), 0o755)
    const missing = '#!/bin/sh\necho "sh: 1: tickets: not found" >&2\nexit 127\n'
    await writeFile(join(bin, 'tickets'), meta === undefined ? missing : `#!/bin/sh\ncase "$1" in\n  meta) echo '${JSON.stringify(meta)}' ;;\n  list) echo '${JSON.stringify(tickets)}' ;;\n  close-merged) echo '{"ok":true,"closed":[]}' ;;\n  *) exit 2 ;;\nesac\n`)
    await chmod(join(bin, 'tickets'), 0o755)
    if (answering !== undefined || answered !== undefined) {
      const listed = answering === 'fails' ? 'echo "the runs could not be read" >&2; exit 1' : `echo '${JSON.stringify(answering ?? [])}'`
      await writeFile(join(bin, 'github-auto-reply'), `#!/bin/sh\ncase "$*" in\n  answering) ${listed} ;;\n  answered) echo '${JSON.stringify(answered ?? [])}' ;;\n  *) exit 2 ;;\nesac\n`)
      await chmod(join(bin, 'github-auto-reply'), 0o755)
    }
    const path = (process.env.PATH ?? '').split(delimiter).filter(dir => !existsSync(join(dir, 'github-auto-reply')))
    const { stdout } = await promisify(execFile)('sh', ['-c', await whenCheck()], { env: { ...process.env, PATH: [bin, ...path].join(delimiter) } })
    return stdout
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
}

const TICKET = { file: '2026-12-03_seat-map.md', title: 'Venues with a seat map', pr: { label: '#4', url: 'https://github.com/o/r/pull/4' } }
const IMPORTED = { lastImportedAt: '2026-12-03T10:00:00Z' }

test('a project whose tickets were never imported is due for an update, whether it has tickets or not', async () => {
  // Sessions wrote tickets, nothing was imported: the tracker search for "since null" finds nothing, yet the tickets
  // must still catch up once, or a merged pull request never closes its ticket.
  assert.equal(await due({}, [TICKET]), 'Nothing was imported yet: this is the first import.\n')
  assert.equal(await due({}, []), 'Nothing was imported yet: this is the first import.\n')
  assert.equal(await due(IMPORTED, [TICKET]), '', 'once imported, an update waits for a change on the tracker')
})

test('an issue changed since the last import is due; a check that cannot read the last import fails, never saying there is no work', async () => {
  assert.equal(await due(IMPORTED, [], [{ number: 27, title: 'Say "hi"', url: 'https://github.com/o/r/issues/27', state: 'OPEN' }]), 'An issue changed: #27, "Say "hi"" (https://github.com/o/r/issues/27).\n')
  // With no `tickets` on its PATH, the check asked the tracker for what changed since no time, which is nothing: three days of new issues went unseen.
  await assert.rejects(due(undefined, []), (err: { code?: number; stderr?: string }) => err.code !== 0 && /tickets/.test(err.stderr ?? ''))
})

test('a pull request merged since the last import is due when it closes an open ticket: its number, title, who merged it, and each open ticket it closes by its title', async () => {
  const merged = [
    { number: 2650, title: 'An open page stays put', url: 'https://github.com/o/r/pull/2650', body: 'Closes tickets/2026-12-09_frontend-deploy-sync.md\r\nCloses tickets/2026-12-01_gone.md', mergedBy: { login: 'suleimansh' } },
    { number: 2651, title: 'Typo', url: 'https://github.com/o/r/pull/2651', body: 'A typo.', mergedBy: { login: 'suleimansh' } },
    { number: 2652, title: 'By a bot', url: 'https://github.com/o/r/pull/2652', body: 'Closes [tickets/2026-12-03_seat-map.md](https://box.ts.net/p/tickets/2026-12-03_seat-map.md)', mergedBy: null },
    // Its ticket closed already, as the merge seen here closes it (#2810): nothing to do.
    { number: 2811, title: 'Settings › Updates loads the new build at once', url: 'https://github.com/o/r/pull/2811', body: 'Closes tickets/2026-12-14_updates-page.md', mergedBy: { login: 'suleimansh' } },
  ]
  const tickets = [TICKET, { file: '2026-12-09_frontend-deploy-sync.md', title: 'Frontend deploy sync' }]
  assert.equal(
    await due(IMPORTED, tickets, [], merged),
    [
      'A pull request merged: #2650, "An open page stays put" (https://github.com/o/r/pull/2650), merged by @suleimansh.',
      // A ticket no longer open is no work: left out.
      '- It closes the ticket "Frontend deploy sync" (tickets/2026-12-09_frontend-deploy-sync.md).',
      'A pull request merged: #2652, "By a bot" (https://github.com/o/r/pull/2652).',
      '- It closes the ticket "Venues with a seat map" (tickets/2026-12-03_seat-map.md).',
      '',
    ].join('\n'),
  )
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
  assert.match(text, /each ticket whose `PR:` line links one of them/, 'a ticket in review closes when its pull request merged')
  assert.match(text, /5\. Record the time you noted as the new import time\./)
})

test('an issue a session is answering or working on gets no second ticket, nor its work queued (#2610, #2861)', async () => {
  // On #2610 an update started 25 seconds after the answer-issue run, read the tickets before that run wrote its own, and made a second one and queued it.
  const text = await readFile(SKILL, 'utf8')
  assert.match(text, /an issue a session is answering or working on now, as `github-auto-reply answering` lists them[^\n]*, gets no ticket from you, nor its work queued: that session writes its ticket, and has what a maintainer writes there;/)
})

test('an issue an answer-issue run is answering is no change: its comments start no update, until the run ends (#2804)', async () => {
  // Five updates started on #2804 while a run answered it, one per comment, and each only moved the import time.
  const changed = [
    { number: 2804, title: 'One Esc closes a popup', url: 'https://github.com/o/r/issues/2804', state: 'OPEN' },
    { number: 2805, title: 'Another', url: 'https://github.com/o/r/issues/2805', state: 'OPEN' },
  ]
  const answering = [{ for: 'https://github.com/o/r/issues/2804', run: '2026-12-14T15-02-11-000Z' }]
  assert.equal(await due(IMPORTED, [], changed.slice(0, 1), [], answering), '')
  assert.equal(await due(IMPORTED, [], changed, [], answering), 'An issue changed: #2805, "Another" (https://github.com/o/r/issues/2805).\n')
  assert.equal(await due(IMPORTED, [], changed.slice(0, 1), [], []), 'An issue changed: #2804, "One Esc closes a popup" (https://github.com/o/r/issues/2804).\n', 'the run ended: the issue counts again')
  // A project without the command counts every issue; one whose command fails is not told there is no work.
  assert.equal(await due(IMPORTED, [], changed.slice(0, 1)), 'An issue changed: #2804, "One Esc closes a popup" (https://github.com/o/r/issues/2804).\n')
  await assert.rejects(due(IMPORTED, [], changed.slice(0, 1), [], 'fails'), (err: { code?: number; stderr?: string }) => err.code !== 0 && /runs could not be read/.test(err.stderr ?? ''))
})

test("an issue an answer-issue run answered counts only once it changed after the run last ended: the run's own last comments start nothing (#2810)", async () => {
  // The run answering #2810 ended at 17:39:07 after its last comments, and an update started 27 seconds later only to move the import time.
  const issue = { number: 2810, title: 'Settings › Updates says Reload', url: 'https://github.com/o/r/issues/2810', state: 'OPEN', updatedAt: '2026-12-14T17:39:05Z' }
  const answered = [{ for: issue.url, run: '2026-12-14T17-33-24-236Z', endedAt: '2026-12-14T17:39:07.287Z' }]
  assert.equal(await due(IMPORTED, [], [issue], [], [], answered), '')
  assert.equal(await due(IMPORTED, [], [{ ...issue, updatedAt: '2026-12-14T17:39:07Z' }], [], [], answered), '', 'in the second it ended: still its own')
  // A person's comment after it counts, as it wakes the run; so does another issue, and one no run answered.
  const said = 'An issue changed: #2810, "Settings › Updates says Reload" (https://github.com/o/r/issues/2810).\n'
  assert.equal(await due(IMPORTED, [], [{ ...issue, updatedAt: '2026-12-14T17:52:00Z' }], [], [], answered), said)
  assert.equal(await due(IMPORTED, [], [issue], [], [], [{ ...answered[0], for: 'https://github.com/o/r/issues/2811' }]), said)
  assert.equal(await due(IMPORTED, [], [issue]), said, 'a project without the command counts every issue')
})

test('a change on an issue an answer-issue run answered that the reply look has not read yet counts at no check: the look hands it to the run, and the run goes on with it (#2828)', async () => {
  // Rom's comments on #2828 came after its run had ended: twice an update started, seconds before the look handed one to the run, to do nothing.
  const issue = { number: 2828, title: 'Secure Mode', url: 'https://github.com/o/r/issues/2828', state: 'OPEN', updatedAt: '2026-12-17T16:48:02Z' }
  const ended = { for: issue.url, run: '2026-12-17T12-18-09-661Z', endedAt: '2026-12-17T16:29:50.706Z' }
  const said = 'An issue changed: #2828, "Secure Mode" (https://github.com/o/r/issues/2828).\n'
  assert.equal(await due(IMPORTED, [], [issue], [], [], [{ ...ended, lookedAt: '2026-12-17T16:47:50.000Z' }]), '', 'the look has not read it yet')
  assert.equal(await due(IMPORTED, [], [issue], [], [], [{ ...ended, lookedAt: '2026-12-17T16:48:02.400Z' }]), '', 'in the second the look read: it may not have had it')
  // Read and handed the run, which goes on with it: answering lists it, as it ends later than the change.
  assert.equal(await due(IMPORTED, [], [issue], [], [{ for: issue.url, run: ended.run }], [{ ...ended, lookedAt: '2026-12-17T16:48:10.000Z' }]), '')
  // Read and handed no run: someone else's words, or the issue closed. It counts.
  assert.equal(await due(IMPORTED, [], [issue], [], [], [{ ...ended, lookedAt: '2026-12-17T16:48:10.000Z' }]), said)
  // No look looks (its row is off): every change after the run ended counts.
  assert.equal(await due(IMPORTED, [], [issue], [], [], [ended]), said)
})

test("an issue whose only change since the last import is comments of OpenAgent's agents is no change: a person's word, an edit, a closing, a new title count", async () => {
  // #2861's session commented on it, from no answer-issue run: an update started 14 seconds later, and found nothing to do.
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
