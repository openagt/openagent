import { strict as assert } from 'node:assert'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkoutStamp, gitFoldersOf, keptGit, refFiles } from './git-kept.js'
import type { GitRunner } from './origin.js'

async function withRepo(run: (dir: string, repo: string, git: (...args: string[]) => string) => Promise<void>): Promise<void> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-git-kept-')))
  try {
    const repo = join(dir, 'shop')
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString()
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first')
    await run(dir, repo, git)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** git as the daemon runs it, counting the times it is asked. */
function countedGit(): { git: GitRunner; asked: () => number } {
  let asked = 0
  const git: GitRunner = (args, cwd) => {
    asked++
    return new Promise((resolve, reject) => execFile('git', args, { cwd }, (err, out) => (err ? reject(err) : resolve(String(out)))))
  }
  return { git, asked: () => asked }
}

const branchOf = (git: GitRunner, cwd: string) => keptGit(git, ['rev-parse', '--abbrev-ref', 'HEAD'], cwd, folders => [join(folders.own, 'HEAD')]).then(out => out.trim())

test("a checkout's branch is asked of git once while its HEAD stays as it is, and again once it changed, a worktree's by its own HEAD", async () => {
  await withRepo(async (dir, repo, git) => {
    const counted = countedGit()
    assert.deepEqual(await Promise.all([branchOf(counted.git, repo), branchOf(counted.git, repo)]), ['main', 'main'])
    assert.equal(await branchOf(counted.git, repo), 'main')
    assert.equal(counted.asked(), 1)
    git('switch', '-q', '-c', 'work')
    assert.equal(await branchOf(counted.git, repo), 'work')
    git('branch', '-q', '-m', 'renamed')
    assert.equal(await branchOf(counted.git, repo), 'renamed')
    assert.equal(counted.asked(), 3)
    const tree = join(dir, 'tree')
    git('worktree', 'add', '-q', '-b', 'agent-x', tree)
    assert.equal(await branchOf(counted.git, tree), 'agent-x')
    assert.equal(await branchOf(counted.git, tree), 'agent-x')
    assert.equal(counted.asked(), 4)
    execFileSync('git', ['switch', '-q', '-c', 'agent-y'], { cwd: tree, stdio: 'pipe' })
    assert.equal(await branchOf(counted.git, tree), 'agent-y')
    // The main checkout's HEAD did not change.
    assert.equal(await branchOf(counted.git, repo), 'renamed')
    assert.equal(counted.asked(), 5)
  })
})

test("a ref's answer is asked again once the ref is written, loose or packed; git's refusal is kept as an answer, a runner's other failure is not", async () => {
  await withRepo(async (_dir, repo, git) => {
    const counted = countedGit()
    const originHead = () => keptGit(counted.git, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], repo, folders => refFiles(folders.common, 'refs/remotes/origin/HEAD')).then(out => out.trim(), () => 'none')
    assert.equal(await originHead(), 'none')
    assert.equal(await originHead(), 'none')
    assert.equal(counted.asked(), 1)
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    assert.equal(await originHead(), 'origin/main')
    git('pack-refs', '--all')
    git('update-ref', 'refs/remotes/origin/trunk', 'HEAD')
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
    assert.equal(await originHead(), 'origin/trunk')
    assert.equal(counted.asked(), 3)

    let failed = 0
    const broken: GitRunner = async () => {
      failed++
      throw new Error('spawn git EAGAIN')
    }
    await assert.rejects(keptGit(broken, ['rev-parse', 'HEAD'], repo, () => []))
    await assert.rejects(keptGit(broken, ['rev-parse', 'HEAD'], repo, () => []))
    assert.equal(failed, 2)
  })
})

test('a folder inside a repository with no .git of its own is asked each time, and each runner keeps its own answers', async () => {
  await withRepo(async (dir, repo) => {
    const counted = countedGit()
    const inside = join(repo, '.git')
    assert.equal(await gitFoldersOf(inside), undefined)
    await keptGit(counted.git, ['rev-parse', '--git-dir'], inside, () => [])
    await keptGit(counted.git, ['rev-parse', '--git-dir'], inside, () => [])
    assert.equal(counted.asked(), 2)
    assert.equal(await gitFoldersOf(dir), undefined)

    const other = countedGit()
    await branchOf(counted.git, repo)
    await branchOf(other.git, repo)
    assert.equal(other.asked(), 1)
  })
})

test('a folder in no repository is answered as none once, and asked again once a repository is made in it', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-git-kept-outside-')))
  try {
    const counted = countedGit()
    const origin = () => keptGit(counted.git, ['remote', 'get-url', 'origin'], dir, folders => [join(folders.common, 'config')]).then(out => out.trim(), () => 'none')
    assert.equal(await origin(), 'none')
    assert.equal(await origin(), 'none')
    assert.equal(counted.asked(), 1)
    execFileSync('git', ['init', '-q', dir])
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/shop.git'], { cwd: dir })
    assert.equal(await origin(), 'https://github.com/acme/shop.git')
    assert.equal(counted.asked(), 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a checkout's stamp stays while another checkout of the repository commits, and changes once something is staged or committed in it", async () => {
  await withRepo(async (dir, repo, git) => {
    const tree = join(dir, 'tree')
    git('worktree', 'add', '-q', '-b', 'agent-x', tree)
    const inTree = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: tree, stdio: 'pipe' })
    const first = await checkoutStamp(tree)
    assert.notEqual(first, undefined)
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'elsewhere')
    assert.equal(await checkoutStamp(tree), first)
    await writeFile(join(tree, 'cart.txt'), 'cart\n')
    inTree('add', '-A')
    const staged = await checkoutStamp(tree)
    assert.notEqual(staged, first)
    inTree('commit', '-q', '-m', 'cart')
    assert.notEqual(await checkoutStamp(tree), staged)
    assert.equal(await checkoutStamp(dir), undefined, 'a folder with no .git of its own has none')
  })
})
