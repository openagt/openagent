import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ghInstalled, keepVerified, listedAccounts } from './accounts.js'
import type { GhRunner } from './gh.js'
import { tokenOf } from './working-account.js'

test("gh found on this computer is not asked again; gh not found is, so one installed meanwhile is found", async () => {
  let asked = 0
  let there = false
  const gh: GhRunner = async args => {
    asked++
    if (!there) throw new Error('spawn gh ENOENT')
    return args.join(' ')
  }
  assert.equal(await ghInstalled(gh, '/'), false)
  assert.equal(await ghInstalled(gh, '/'), false)
  assert.equal(asked, 2)
  there = true
  assert.equal(await ghInstalled(gh, '/'), true)
  assert.equal(await ghInstalled(gh, '/'), true)
  assert.deepEqual(await listedAccounts('/no/accounts/here', '/', gh), [])
  assert.equal(asked, 3)
})

test("an account's token is asked of gh once while the file gh keeps it in stays as it is, and again once gh wrote it", async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-kept-gh-'))
  try {
    const dir = join(root, 'acme-agent')
    await mkdir(dir)
    await writeFile(join(dir, 'hosts.yml'), 'github.com:\n  user: acme-agent\n')
    let token = 'first'
    const asked: string[] = []
    const gh: GhRunner = async args => {
      asked.push(args.join(' '))
      if (args[0] === 'auth') return `${token}\n`
      throw new Error(`unexpected gh ${args.join(' ')}`)
    }
    keepVerified(dir, 'first', 'acme-agent')
    assert.equal(await tokenOf('acme-agent', dir, '/', gh), 'first')
    assert.equal(await tokenOf('acme-agent', dir, '/', gh), 'first')
    assert.equal(asked.length, 1)
    // gh signs in again: a new token, written to its file anew.
    token = 'second'
    keepVerified(dir, 'second', 'acme-agent')
    await rm(join(dir, 'hosts.yml'))
    await writeFile(join(dir, 'hosts.yml'), 'github.com:\n  user: acme-agent\n  oauth_token: second\n')
    assert.equal(await tokenOf('acme-agent', dir, '/', gh), 'second')
    assert.equal(asked.length, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
