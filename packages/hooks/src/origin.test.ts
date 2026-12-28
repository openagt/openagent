import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { originUrl, projectNameOf, repositoryAddress } from './origin.js'

test('repositoryAddress reads origin, and a repository with none has no address', async () => {
  const asked: string[][] = []
  const withOrigin = async (args: string[]) => {
    asked.push(args)
    return 'git@github.com:acme/shop.git\n'
  }
  assert.equal(await repositoryAddress('/repo', withOrigin), 'github.com/acme/shop')
  assert.deepEqual(asked, [['remote', 'get-url', 'origin']])
  const none = async (): Promise<string> => {
    throw new Error("error: No such remote 'origin'")
  }
  assert.equal(await repositoryAddress('/repo', none), undefined)
})

test("a project is named as its repository is, in the letters origin writes it with, so it reads the same on every computer; one with no address by its folder", async () => {
  assert.equal(await projectNameOf('/Users/me/Projects/gemstack', async () => 'https://github.com/openagt/OpenAgent.git\n'), 'OpenAgent')
  assert.equal(await projectNameOf('/home/openagent/projects/openagent', async () => 'git@github.com:openagt/OpenAgent.git\n'), 'OpenAgent')
  assert.equal(await projectNameOf('/Users/me/notes', async () => Promise.reject(new Error("error: No such remote 'origin'"))), 'notes')
  assert.equal(await projectNameOf('/Users/me/mirror', async () => '/srv/git/shop.git\n'), 'mirror')
})

test("a folder's origin is asked of git once while its config stays as it is: a remote changed, or a worktree's main checkout's, is asked again", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-origin-')))
  try {
    const repo = join(dir, 'shop')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString()
    execFileSync('git', ['init', '-q', repo])
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first')
    git('remote', 'add', 'origin', 'https://github.com/acme/shop.git')
    git('worktree', 'add', '-q', join(dir, 'tree'))
    let asked = 0
    const counted = async (args: string[], cwd: string) => {
      asked++
      return execFileSync('git', args, { cwd, stdio: 'pipe' }).toString()
    }
    assert.deepEqual(await Promise.all([originUrl(repo, counted), originUrl(repo, counted)]), ['https://github.com/acme/shop.git', 'https://github.com/acme/shop.git'])
    assert.equal(await originUrl(repo, counted), 'https://github.com/acme/shop.git')
    assert.equal(asked, 1)
    // A worktree reads its main checkout's config.
    assert.equal(await originUrl(join(dir, 'tree'), counted), 'https://github.com/acme/shop.git')
    assert.equal(await originUrl(join(dir, 'tree'), counted), 'https://github.com/acme/shop.git')
    assert.equal(asked, 2)
    git('remote', 'set-url', 'origin', 'https://github.com/acme/store.git')
    assert.equal(await originUrl(repo, counted), 'https://github.com/acme/store.git')
    assert.equal(await originUrl(join(dir, 'tree'), counted), 'https://github.com/acme/store.git')
    git('remote', 'remove', 'origin')
    assert.equal(await originUrl(repo, counted), undefined)
    // A folder inside a repository has no config of its own to go by: git is asked each time.
    const before = asked
    await originUrl(join(repo, '.git'), counted)
    await originUrl(join(repo, '.git'), counted)
    assert.equal(asked, before + 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
