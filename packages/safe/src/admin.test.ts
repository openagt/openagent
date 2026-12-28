import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WrongPassword, withPassword } from './admin.js'

/** A `sudo` that takes `secret` on its input, then runs what it is given as this user. */
async function withSudo(check: (sudo: string, dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sudo-'))
  try {
    const sudo = join(dir, 'sudo')
    await writeFile(
      sudo,
      `#!/bin/sh
printf '%s\\n' "$@" > "${join(dir, 'args')}"
read -r password
[ "$password" = secret ] || { echo 'Sorry, try again.' >&2; exit 1; }
shift 4
exec "$@"
`,
    )
    await chmod(sudo, 0o755)
    await check(sudo, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("the password goes to sudo on its input, never among its arguments, and a wrong one is told from a step that failed", async () => {
  await withSudo(async (sudo, dir) => {
    await withPassword(`echo done > '${join(dir, 'done')}'`, 'secret', sudo)
    assert.equal(await readFile(join(dir, 'done'), 'utf8'), 'done\n')
    assert.doesNotMatch(await readFile(join(dir, 'args'), 'utf8'), /secret/)
    await assert.rejects(withPassword('true', 'wrong', sudo), WrongPassword)
    await assert.rejects(withPassword("echo 'E: Unable to locate package passt' >&2; exit 100", 'secret', sudo), /^Error: E: Unable to locate package passt$/)
  })
})

test('with no password asked, sudo is told to ask none, and a password it took before stands', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sudo-'))
  try {
    const sudo = join(dir, 'sudo')
    await writeFile(sudo, `#!/bin/sh\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`)
    await chmod(sudo, 0o755)
    await withPassword(`echo done > '${join(dir, 'done')}'`, undefined, sudo)
    assert.equal(await readFile(join(dir, 'done'), 'utf8'), 'done\n')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
