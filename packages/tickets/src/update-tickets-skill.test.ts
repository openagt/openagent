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

/** Runs the check against a tracker with nothing changed (`gh` lists nothing) and tickets with the given meta and list, and returns what it printed. */
async function due(meta: object, tickets: object[]): Promise<unknown> {
  const bin = await mkdtemp(join(tmpdir(), 'update-tickets-when-'))
  try {
    await writeFile(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n')
    await writeFile(join(bin, 'tickets'), `#!/bin/sh\ncase "$1" in\n  meta) echo '${JSON.stringify(meta)}' ;;\n  list) echo '${JSON.stringify(tickets)}' ;;\n  *) exit 2 ;;\nesac\n`)
    await chmod(join(bin, 'gh'), 0o755)
    await chmod(join(bin, 'tickets'), 0o755)
    const { stdout } = await promisify(execFile)('bash', ['-c', await whenCheck()], { env: { ...process.env, PATH: [bin, process.env.PATH].join(delimiter) } })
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

test("the first update over tickets written here matches the tracker to them instead of refusing", async () => {
  const text = await readFile(SKILL, 'utf8')
  assert.doesNotMatch(text, /tickets but no such time, show an error/)
  assert.match(text, /If there are tickets but no such time, [^\n]*first update[^\n]*`Issue:` line links it, else when the two have the same title/)
  assert.match(text, /each ticket whose `PR:` line links one of them/, 'a ticket in review closes when its pull request merged')
  assert.match(text, /5\. Record the time you noted as the new import time\./)
})
