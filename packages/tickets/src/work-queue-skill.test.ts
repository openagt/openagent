import '../../../scripts/only-by-test-node.mjs'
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

/** The queue entries the check prints as open to work, run through `sh` as the scheduler does, against this queue and these tickets; `'fails'`, a `tickets` that fails. */
async function open(queue: string[], tickets: object[] | 'fails'): Promise<string[]> {
  const bin = await mkdtemp(join(tmpdir(), 'work-queue-when-'))
  try {
    await writeFile(join(bin, 'queue.json'), JSON.stringify(queue))
    await writeFile(join(bin, 'queue'), `#!/bin/sh\ncat '${join(bin, 'queue.json')}'\n`)
    await chmod(join(bin, 'queue'), 0o755)
    await writeFile(join(bin, 'tickets.json'), JSON.stringify(tickets === 'fails' ? [] : tickets))
    await writeFile(join(bin, 'tickets'), tickets === 'fails' ? '#!/bin/sh\necho "tickets: no project" >&2\nexit 1\n' : `#!/bin/sh\n[ "$1" = list ] && cat '${join(bin, 'tickets.json')}' || exit 2\n`)
    await chmod(join(bin, 'tickets'), 0o755)
    // Only the commands of `bin`, and the system's: not those of the OpenAgent running these tests.
    const { stdout } = await promisify(execFile)('sh', ['-c', await whenCheck()], { env: { ...process.env, PATH: [bin, '/usr/local/bin', '/usr/bin', '/bin'].join(delimiter) } })
    return JSON.parse(stdout) as string[]
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
}

test('an entry whose ticket someone holds is left out, one that names no ticket never is; a tickets command that fails fails the check (#3003)', async () => {
  const queue = ['[Login page](tickets/2026-08-01_login.md)', 'Create tickets/2026-08-02_cart.plan.md', 'Tidy the loader', 'Fix the links of packages/tickets/README.md']
  assert.deepEqual(await open(queue, [{ file: '2026-08-01_login.md', locked: true }]), queue.slice(1))
  await assert.rejects(open(queue, 'fails'))
})

test("work-queue publishes as far as whoever started it said, and says nothing of merging on its own: when an agent may is another skill's to say (#3003)", async () => {
  const skill = await readFile(SKILL, 'utf8')
  assert.match(skill, /Once it is committed, publish it as far as whoever started you said; when they said nothing, publish nothing\./)
  assert.doesNotMatch(skill, /uncertainty|merge on its own/i)
})
