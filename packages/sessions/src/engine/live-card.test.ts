import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hideLiveDir, inboxPath, liveDir } from './live-card.js'

// The folder's name is a contract with the dashboard, which reads a working agent's card and
// diary there by the same name, written in its own package: said here as the literal.
test('a session\'s live files are kept under .openagent/ in its copy, hidden from git there', async () => {
  const copy = await mkdtemp(join(tmpdir(), 'agent-runner-live-'))
  try {
    assert.equal(liveDir(copy), join(copy, '.openagent'))
    assert.equal(inboxPath(copy), join(copy, '.openagent', 'inbox.jsonl'))
    await hideLiveDir(copy)
    assert.equal(await readFile(join(copy, '.openagent', '.gitignore'), 'utf8'), '*\n')
    // A `.gitignore` already there is kept as it is.
    await writeFile(join(copy, '.openagent', '.gitignore'), '*\n!.gitignore\n')
    await hideLiveDir(copy)
    assert.equal(await readFile(join(copy, '.openagent', '.gitignore'), 'utf8'), '*\n!.gitignore\n')
  } finally {
    await rm(copy, { recursive: true, force: true })
  }
})
