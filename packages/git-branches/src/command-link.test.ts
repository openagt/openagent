import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readdir, readFile, lstat, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nodeGitRunner } from '@openagt/git'
import { CLI_BIN_DIR } from './bin-dir.js'
import { createCheckout } from './checkout.js'
import { commandDirs, pathWithCommands } from './command-link.js'
import { OWN_SKILL } from './skill-links.js'

// A session's commands are on its agent's PATH, never in its checkout, whose node_modules the project's
// package manager rewrites on every install; and no skill sends the agent to npm for them.

const git = nodeGitRunner()

test("a checkout holds nothing in node_modules: the project's package manager has nothing of the session's to delete", async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'command-link-')))
  try {
    await git(['init', '-q', '-b', 'main'], repo)
    await writeFile(join(repo, 'README.md'), 'hi\n')
    await git(['add', '-A'], repo)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], repo)
    const { path } = await createCheckout(repo, { sessionId: 'a1' })
    assert.equal(await lstat(join(path, 'node_modules')).then(() => true, () => false), false)
    assert.equal((await git(['status', '--porcelain'], path)).trim(), '')
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("the commands' folders go before the PATH, each once, and the PATH does not grow when a leg sets it again", () => {
  const tickets = { name: '@openagt/tickets', dir: '/pkgs/tickets', bins: { tickets: '/pkgs/tickets/bin/tickets' } }
  assert.deepEqual(commandDirs([OWN_SKILL.package!, tickets, tickets]), [CLI_BIN_DIR.replace(/[\\/]$/, ''), '/pkgs/tickets/bin'])
  const once = pathWithCommands([tickets], ['/usr/bin', '/bin'].join(delimiter))
  assert.equal(once, ['/pkgs/tickets/bin', '/usr/bin', '/bin'].join(delimiter))
  assert.equal(pathWithCommands([tickets], once), once)
})

test('no skill an agent is given sends it to npm for a command of ours: each runs by its name, on its PATH', async () => {
  const packages = join(fileURLToPath(new URL('../../', import.meta.url)))
  const texts: string[] = []
  for (const pkg of await readdir(packages)) {
    for (const file of [join(packages, pkg, 'SKILL.md'), ...(await readdir(join(packages, pkg, 'commands')).catch(() => [])).map(command => join(packages, pkg, 'commands', command, 'SKILL.md'))]) {
      const text = await readFile(file, 'utf8').catch(() => undefined)
      if (text !== undefined) texts.push(`${file}\n${text.replace(/^---\n[\s\S]*?\n---\n/, '')}`)
    }
  }
  assert.ok(texts.length > 5)
  for (const text of texts) assert.doesNotMatch(text, /npx @openagt\//, text.split('\n')[0])
})
