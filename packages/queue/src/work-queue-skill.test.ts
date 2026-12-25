import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const SKILL = new URL('../commands/work-queue/SKILL.md', import.meta.url)

/** The skill's schedule check, the `when: |-` block of its front matter, unindented. */
async function whenCheck(): Promise<string> {
  const lines = (await readFile(SKILL, 'utf8')).split('\n')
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
 * The queue entries the check prints as open to work, run through `sh` as the scheduler does, against this queue and these
 * tickets; with no tickets (`null`), on a PATH where Tickets' command isn't, as where the Tickets plugin is off; `'fails'`, a
 * `tickets` that fails.
 */
async function open(queue: string[], tickets: object[] | null | 'fails'): Promise<string[]> {
  const bin = await mkdtemp(join(tmpdir(), 'work-queue-when-'))
  try {
    await writeFile(join(bin, 'queue.json'), JSON.stringify(queue))
    await writeFile(join(bin, 'queue'), `#!/bin/sh\ncat '${join(bin, 'queue.json')}'\n`)
    await chmod(join(bin, 'queue'), 0o755)
    if (tickets !== null) {
      await writeFile(join(bin, 'tickets.json'), JSON.stringify(tickets === 'fails' ? [] : tickets))
      await writeFile(join(bin, 'tickets'), tickets === 'fails' ? '#!/bin/sh\necho "tickets: no project" >&2\nexit 1\n' : `#!/bin/sh\n[ "$1" = list ] && cat '${join(bin, 'tickets.json')}' || exit 2\n`)
      await chmod(join(bin, 'tickets'), 0o755)
    }
    // Only the plugins' commands of `bin`, and the system's: not those of the OpenAgent running these tests.
    const { stdout } = await promisify(execFile)('sh', ['-c', await whenCheck()], { env: { ...process.env, PATH: [bin, '/usr/local/bin', '/usr/bin', '/bin'].join(delimiter) } })
    return JSON.parse(stdout) as string[]
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
}

test("an entry whose ticket someone holds is left out; with the Tickets plugin off, every entry that names a ticket is left out, its plan's too, since no run can claim it (#3137); a tickets command that fails fails the check (#3003)", async () => {
  const queue = ['[Login page](tickets/2026-08-01_login.md)', 'Create tickets/2026-08-02_cart.plan.md', 'Tidy the loader', 'Fix the links of packages/tickets/README.md']
  assert.deepEqual(await open(queue, [{ file: '2026-08-01_login.md', locked: true }]), queue.slice(1))
  assert.deepEqual(await open(queue, null), queue.slice(2))
  assert.deepEqual(await open(queue.slice(0, 2), null), [])
  await assert.rejects(open(queue, 'fails'))
})
