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
 * Runs the check through `sh`, as the scheduler does, against a tracker where `gh` lists `changed`
 * and tickets with the given meta and list, and returns what it printed. With no meta, `tickets`
 * fails as a command the shell cannot find does.
 */
async function due(meta: object | undefined, tickets: object[], changed: object[] = []): Promise<unknown> {
  const bin = await mkdtemp(join(tmpdir(), 'update-tickets-when-'))
  try {
    // The search the check asks for decides what `gh` finds: none since a time that is no time.
    await writeFile(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n  *'updated:>=20'*) echo '${JSON.stringify(changed)}' ;;\n  *) echo '[]' ;;\nesac\n`)
    await chmod(join(bin, 'gh'), 0o755)
    const missing = '#!/bin/sh\necho "sh: 1: tickets: not found" >&2\nexit 127\n'
    await writeFile(join(bin, 'tickets'), meta === undefined ? missing : `#!/bin/sh\ncase "$1" in\n  meta) echo '${JSON.stringify(meta)}' ;;\n  list) echo '${JSON.stringify(tickets)}' ;;\n  *) exit 2 ;;\nesac\n`)
    await chmod(join(bin, 'tickets'), 0o755)
    const { stdout } = await promisify(execFile)('sh', ['-c', await whenCheck()], { env: { ...process.env, PATH: [bin, process.env.PATH].join(delimiter) } })
    return JSON.parse(stdout)
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
}

const TICKET = { file: '2026-12-03_seat-map.md', title: 'Venues with a seat map', pr: { label: '#4', url: 'https://github.com/o/r/pull/4' } }

test('a project whose tickets were never imported is due for an update, whether it has tickets or not', async () => {
  // Sessions wrote tickets, nothing was imported: the tracker search for "since null" finds nothing, yet the tickets
  // must still catch up once, or a merged pull request never closes its ticket.
  assert.notDeepEqual(await due({}, [TICKET]), [])
  assert.notDeepEqual(await due({}, []), [])
  assert.deepEqual(await due({ lastImportedAt: '2026-12-03T10:00:00Z' }, [TICKET]), [], 'once imported, an update waits for a change on the tracker')
})

test('an issue changed since the last import is due; a check that cannot read the last import fails, never saying there is no work', async () => {
  assert.deepEqual(await due({ lastImportedAt: '2026-12-03T10:00:00Z' }, [], [{ number: 27 }]), [{ number: 27 }])
  // With no `tickets` on its PATH, the check asked the tracker for what changed since no time, which is nothing: three days of new issues went unseen.
  await assert.rejects(due(undefined, []), (err: { code?: number; stderr?: string }) => err.code !== 0 && /tickets/.test(err.stderr ?? ''))
})

test("the first update over tickets written here matches the tracker to them instead of refusing", async () => {
  const text = await readFile(SKILL, 'utf8')
  assert.doesNotMatch(text, /tickets but no such time, show an error/)
  assert.match(text, /If there are tickets but no such time, [^\n]*first update[^\n]*`Issue:` line links it, else when the two have the same title/)
  assert.match(text, /each ticket whose `PR:` line links one of them/, 'a ticket in review closes when its pull request merged')
  assert.match(text, /5\. Record the time you noted as the new import time\./)
})

test('an issue an answer-issue run is answering gets no second ticket, nor its work queued (#2610)', async () => {
  // On #2610 an update started 25 seconds after the answer-issue run, read the tickets before that run wrote its own, and made a second one and queued it.
  const text = await readFile(SKILL, 'utf8')
  assert.match(text, /an issue an answer-issue run is answering now, as `github-auto-reply answering` lists them[^\n]*, gets no ticket from you, nor its work queued: that run writes its ticket;/)
})
