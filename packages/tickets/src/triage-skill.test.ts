import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const SKILL = new URL('../commands/triage/SKILL.md', import.meta.url)

/** The schedule check of the row `word`, its `when: |-` block, unindented. */
async function whenCheck(word: string): Promise<string> {
  const lines = (await readFile(SKILL, 'utf8')).split('\n')
  const row = lines.indexOf(`  - word: ${word}`)
  assert.ok(row > 0, `the skill has a ${word} row`)
  const start = lines.indexOf('    when: |-', row)
  const block: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('      ')) break
    block.push(line.slice(6))
  }
  return block.join('\n')
}

/** The tickets the row `word`'s check prints as due, by their paths, run through `sh` as the scheduler does, against these tickets and this queue. */
async function due(word: string, tickets: object[], queue: string[] = []): Promise<string[]> {
  return JSON.parse(await printed(word, tickets, queue)) as string[]
}

/** What the row `word`'s check prints, against these tickets and this queue; with no queue (`null`), on a PATH where Queue's command isn't, as where the Queue plugin is off. */
async function printed(word: string, tickets: object[], queue: string[] | null): Promise<string> {
  const bin = await mkdtemp(join(tmpdir(), 'triage-when-'))
  try {
    await writeFile(join(bin, 'tickets.json'), JSON.stringify(tickets))
    await writeFile(join(bin, 'tickets'), `#!/bin/sh\n[ "$1" = list ] && cat '${join(bin, 'tickets.json')}' || exit 2\n`)
    await chmod(join(bin, 'tickets'), 0o755)
    if (queue !== null) {
      await writeFile(join(bin, 'queue.json'), JSON.stringify(queue))
      await writeFile(join(bin, 'queue'), `#!/bin/sh\ncat '${join(bin, 'queue.json')}'\n`)
      await chmod(join(bin, 'queue'), 0o755)
    }
    // Only the plugins' commands of `bin`, and the system's: not those of the OpenAgent running these tests.
    const { stdout } = await promisify(execFile)('sh', ['-c', await whenCheck(word)], { env: { ...process.env, PATH: [bin, '/usr/local/bin', '/usr/bin', '/bin'].join(delimiter) } })
    return stdout
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
}

const planned = (file: string, effort: number, uncertainty: number, over: object = {}) => ({ file, planned: true, pr: null, locked: false, effort, uncertainty, ...over })

test('quick queues the quick wins and settled work, uncertainty 1 or less at any effort; consensual takes the rest up to 3, never what quick takes (#2860)', async () => {
  // On #2855 the owner agreed to the plan, its uncertainty fell to 1, and its work still waited for a "do it" because its effort was 3.
  const tickets = [
    planned('quick.md', 2, 2),
    planned('settled.md', 3, 1),
    planned('settled-large.md', 8, 0),
    planned('consensual.md', 3, 2),
    planned('open.md', 5, 3),
    planned('unsure.md', 2, 4),
  ]
  assert.deepEqual(await due('quick', tickets), ['tickets/quick.md', 'tickets/settled.md', 'tickets/settled-large.md'])
  assert.deepEqual(await due('consensual', tickets), ['tickets/consensual.md', 'tickets/open.md'])
})

test('settled work held, in review, waiting, outdated or queued already is not queued again', async () => {
  const tickets = [
    planned('held.md', 3, 1, { locked: true }),
    planned('review.md', 3, 1, { pr: { label: '#1', url: 'https://github.com/o/r/pull/1' } }),
    planned('waiting.md', 3, 1, { waiting: 'a login' }),
    planned('outdated.md', 3, 1, { outdated: true }),
    planned('queued.md', 3, 1),
    planned('free.md', 3, 1),
  ]
  assert.deepEqual(await due('quick', tickets, ['[Queued](tickets/queued.md)']), ['tickets/free.md'])
})

test('with the Queue plugin off, neither row finds work: all it does is put tickets on the queue (#3003)', async () => {
  const tickets = [planned('quick.md', 2, 2), planned('consensual.md', 3, 2)]
  assert.equal(await printed('quick', tickets, null), '')
  assert.equal(await printed('consensual', tickets, null), '')
  assert.deepEqual(await due('quick', tickets), ['tickets/quick.md'], 'with it on, as before')
})
