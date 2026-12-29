import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GitRunner } from '@openagt/git'
import { MAX_BEHIND, standingOf } from './standing.js'
import { git, servedAs, skillsRepo } from '@openagt/skills/testing'

// Where an installed skill's commit stands on its branch, read from a repository git serves as GitHub would.

async function setUp() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-standing-')))
  const { work, bare } = await skillsRepo(base, { 'style/SKILL.md': '---\nname: style\ndescription: Style.\n---\n' })
  const asked: string[] = []
  const served = servedAs(base, 'skills')
  const counting: GitRunner = (args, cwd) => (asked.push(args[0]!), served(args, cwd))
  const head = async () => (await git(work, 'rev-parse', 'HEAD')).trim()
  /** `count` commits more on the branch `work` is on, pushed as `to`. */
  const more = async (count: number, to: string) => {
    for (let n = 0; n < count; n++) await git(work, 'commit', '-q', '--allow-empty', '-m', `${to} ${n}`)
    await git(work, 'push', '-q', 'origin', `HEAD:${to}`)
  }
  return { work, bare, asked, head, more, git: counting, done: () => rm(base, { recursive: true, force: true }) }
}

const MAIN = 'https://github.com/me/skills/tree/main/style'

test("the newest commit of its branch is the branch's name, read with one listing of the refs; behind, the count after it", async () => {
  const { asked, head, more, git, done } = await setUp()
  try {
    const commit = await head()
    assert.deepEqual(await standingOf({ address: MAIN, commit }, git), { name: 'main', branch: 'main', newest: true })
    assert.deepEqual(asked, ['ls-remote'], 'nothing fetched for it')
    await more(3, 'main')
    assert.deepEqual(await standingOf({ address: MAIN, commit }, git), { name: 'main~3', branch: 'main', newest: false })
    // Another branch by its own name, which holds a slash; the repository's own address is its default branch.
    assert.deepEqual(await standingOf({ address: 'https://github.com/me/skills/blob/feature/x/style/SKILL.md', commit }, git), { name: 'feature/x', branch: 'feature/x', newest: true })
    assert.deepEqual(await standingOf({ address: 'https://github.com/me/skills', commit }, git), { name: 'main~3', branch: 'main', newest: false })
  } finally {
    await done()
  }
})

test('an address that names a commit stands on the default branch, which Update follows; a commit that branch does not hold has no name there', async () => {
  const { work, head, more, git: served, done } = await setUp()
  try {
    const commit = await head()
    await more(1, 'main')
    assert.deepEqual(await standingOf({ address: `https://github.com/me/skills/tree/${commit}/style`, commit }, served), { name: 'main~1', branch: 'main', newest: false })
    await git(work, 'checkout', '-q', '-b', 'side', commit)
    await more(1, 'side')
    const side = await head()
    assert.deepEqual(await standingOf({ address: `https://github.com/me/skills/tree/${side}/style`, commit: side }, served), { branch: 'main', newest: false })
    // Merged, main holds it, but by no place of its own on it: `main~1` is another commit.
    await git(work, 'checkout', '-q', 'main')
    await git(work, 'merge', '-q', '--no-ff', '-m', 'merge', 'side')
    await git(work, 'push', '-q', 'origin', 'main')
    assert.deepEqual(await standingOf({ address: `https://github.com/me/skills/tree/${side}/style`, commit: side }, served), { branch: 'main', newest: false })
    // A merge counts as one commit, as `main~2` does.
    assert.deepEqual(await standingOf({ address: MAIN, commit }, served), { name: 'main~2', branch: 'main', newest: false })
  } finally {
    await done()
  }
})

test(`more than ${MAX_BEHIND} commits behind is not counted further`, async () => {
  const { head, more, git, done } = await setUp()
  try {
    const commit = await head()
    await more(MAX_BEHIND, 'main')
    assert.deepEqual(await standingOf({ address: MAIN, commit }, git), { name: `main~${MAX_BEHIND}`, branch: 'main', newest: false })
    await more(1, 'main')
    assert.deepEqual(await standingOf({ address: MAIN, commit }, git), { name: `main~${MAX_BEHIND}+`, branch: 'main', newest: false })
  } finally {
    await done()
  }
})

test('a tag is named by itself, with no branch to follow; a branch that is gone, or a pasted address, stands nowhere; a repository that cannot be read throws', async () => {
  const { work, head, git: served, done } = await setUp()
  try {
    const commit = await head()
    await git(work, 'tag', 'v1')
    await git(work, 'push', '-q', 'origin', 'v1')
    assert.deepEqual(await standingOf({ address: 'https://github.com/me/skills/tree/v1/style', commit }, served), { name: 'v1', newest: false })
    assert.equal(await standingOf({ address: 'https://github.com/me/skills/tree/gone/style', commit }, served), undefined)
    assert.equal(await standingOf({ address: 'not an address', commit }, served), undefined)
    await assert.rejects(standingOf({ address: MAIN, commit }, async () => Promise.reject(new Error('offline'))), /https:\/\/github\.com\/me\/skills could not be read: offline/)
  } finally {
    await done()
  }
})
