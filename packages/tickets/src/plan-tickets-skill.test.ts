import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const SKILL = new URL('../commands/plan-tickets/SKILL.md', import.meta.url)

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

/** What the check prints, run through `sh` as the scheduler does, against these tickets and this queue; with no queue (`null`), on a PATH where Queue's command isn't, as where the Queue plugin is off. */
async function printed(tickets: object[], queue: string[] | null): Promise<string> {
  const bin = await mkdtemp(join(tmpdir(), 'plan-tickets-when-'))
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
    const { stdout } = await promisify(execFile)('sh', ['-c', await whenCheck()], { env: { ...process.env, PATH: [bin, '/usr/local/bin', '/usr/bin', '/bin'].join(delimiter) } })
    return stdout
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
}

const ticket = (file: string, over: object = {}) => ({ file, planned: false, pr: null, locked: false, ...over })

test('a ticket with no plan, or an outdated one, is due unless it is queued already; with the Queue plugin off nothing is: all the row does is queue plans (#3003)', async () => {
  const tickets = [ticket('2026-08-01_login.md'), ticket('2026-08-02_cart.md', { planned: true, outdated: true }), ticket('2026-08-03_menu.md', { planned: true }), ticket('2026-08-04_search.md')]
  assert.deepEqual(JSON.parse(await printed(tickets, ['Create tickets/2026-08-04_search.plan.md'])), ['tickets/2026-08-01_login.md', 'tickets/2026-08-02_cart.md'])
  assert.equal(await printed(tickets, null), '')
})
