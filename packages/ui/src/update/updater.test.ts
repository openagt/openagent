import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BUILT_MARK, buildFolder, buildsOf, checkoutOf, pointedBuild, runningFolder } from './checkout.js'
import { checkoutUpdater } from './updater.js'

// The update of a git checkout (#2452), on real repositories: an origin, and a checkout of it that
// OpenAgent runs from. The build's commands stand in for pnpm's: a script that writes a file, or fails.

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }).trim()

/** An origin with one commit on main, and a clone of it: the checkout OpenAgent runs from. */
async function repos(): Promise<{ root: string; origin: string; home: string; push: (file: string) => string }> {
  const root = await mkdtemp(join(tmpdir(), 'openagent-update-'))
  const origin = join(root, 'origin')
  const work = join(root, 'work')
  await mkdir(origin)
  git(origin, 'init', '--bare', '-q')
  git(root, 'clone', '-q', origin, work)
  const push = (file: string): string => {
    execFileSync('sh', ['-c', `echo ${file} > ${file}`], { cwd: work })
    git(work, 'add', '.')
    git(work, 'commit', '-q', '-m', file)
    git(work, 'push', '-q', 'origin', 'HEAD:main')
    return git(work, 'rev-parse', 'HEAD')
  }
  await writeFile(join(work, 'pnpm-workspace.yaml'), "packages: ['packages/*']\n")
  push('first')
  const home = join(root, 'home')
  git(root, 'clone', '-q', origin, home)
  // The builds go to this user's state folder: the test's own.
  process.env['XDG_STATE_HOME'] = join(root, 'state')
  return { root, origin, home, push }
}

const BUILDS = [['node', ['-e', "require('fs').writeFileSync('built.txt', 'built')"]]] as const
const FAILS = [['node', ['-e', "console.log('compiling'); console.error('error TS2322: nope'); process.exit(2)"]]] as const

test('origin’s main where the checkout is: up to date, nothing built', async () => {
  const { root, home } = await repos()
  try {
    let restarted = 0
    const updater = checkoutUpdater({ home, running: home, restart: () => restarted++, commands: BUILDS })
    const state = await updater.update()
    assert.equal(state.step, 'current')
    assert.equal(restarted, 0)
    assert.equal(await pointedBuild(home), undefined)
    assert.equal((await updater.read()).commit, git(home, 'rev-parse', 'HEAD'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('origin’s main moved: built in a folder of its own, the checkout points at it, and OpenAgent starts again into it; the checkout itself is untouched', async () => {
  const { root, home, push } = await repos()
  try {
    const before = git(home, 'rev-parse', 'HEAD')
    const next = push('second')
    const restarts: string[] = []
    const updater = checkoutUpdater({ home, running: home, restart: () => restarts.push('restart'), commands: BUILDS })
    const going = updater.update()
    assert.equal((await updater.read()).state.step, 'checking', 'said at once')
    const state = await going
    assert.deepEqual(state, { step: 'restarting', commit: next })
    assert.deepEqual(restarts, ['restart'])
    const folder = buildFolder(await buildsOf(home), next)
    assert.equal(await readFile(join(folder, 'built.txt'), 'utf8'), 'built', 'the build ran in the new folder')
    assert.ok(existsSync(join(folder, BUILT_MARK)))
    assert.equal(git(folder, 'rev-parse', 'HEAD'), next)
    assert.equal(git(home, 'rev-parse', 'HEAD'), before, 'what the running server serves is not touched')
    assert.ok(!existsSync(join(home, 'built.txt')))
    assert.equal(await pointedBuild(home), next)
    assert.equal(await runningFolder(home), folder, 'the next start runs the build')
    assert.equal(checkoutOf(join(folder, 'packages')), folder, 'the build is a checkout too')
    assert.ok(folder.startsWith(join(root, 'state', 'openagent', 'builds')), 'outside the checkout')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a build that fails changes nothing: the checkout runs what it ran, the half-made folder goes, and the failure says the end of the log', async () => {
  const { root, home, push } = await repos()
  try {
    const next = push('second')
    let restarted = 0
    const state = await checkoutUpdater({ home, running: home, restart: () => restarted++, commands: FAILS }).update()
    assert.equal(state.step, 'failed')
    assert.ok(state.step === 'failed')
    assert.match(state.error, /The build of .* failed: `node -e .*` exited with code 2/)
    assert.match(state.log ?? '', /compiling\n.*error TS2322: nope/)
    assert.equal(state.logFile, `${buildFolder(await buildsOf(home), next)}.log`)
    assert.equal(restarted, 0)
    assert.equal(await pointedBuild(home), undefined)
    assert.equal(await runningFolder(home), home)
    assert.ok(!existsSync(buildFolder(await buildsOf(home), next)))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the next update keeps the build that runs, for the sessions it started, and drops the older ones; one built already is not built again', async () => {
  const { root, home, push } = await repos()
  try {
    const second = push('second')
    await checkoutUpdater({ home, running: home, restart: () => {}, commands: BUILDS }).update()
    const builds = await buildsOf(home)
    const third = push('third')
    let runs = 0
    const counting = [['node', ['-e', "require('fs').writeFileSync('built.txt', 'built')"]]] as const
    const exec = async (command: string, args: string[], cwd: string): Promise<void> => {
      runs++
      execFileSync(command, args, { cwd })
    }
    const fromSecond = checkoutUpdater({ home, running: buildFolder(builds, second), restart: () => {}, commands: counting, exec })
    assert.deepEqual(await fromSecond.update(), { step: 'restarting', commit: third })
    assert.ok(existsSync(buildFolder(builds, second)), 'the build that runs stays')
    const fourth = push('fourth')
    await checkoutUpdater({ home, running: buildFolder(builds, third), restart: () => {}, commands: counting, exec }).update()
    assert.ok(!existsSync(buildFolder(builds, second)), 'one no checkout runs goes')
    assert.ok(existsSync(buildFolder(builds, third)) && existsSync(buildFolder(builds, fourth)))
    assert.equal(runs, 2)
    // Pointed back at a build that is whole: nothing is built.
    await rm(join(home, '.git', 'openagent-build'))
    await checkoutUpdater({ home, running: home, restart: () => {}, commands: counting, exec }).update()
    assert.equal(runs, 2)
    assert.equal(await pointedBuild(home), fourth)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a checkout pulled and built by hand past its build runs itself; one with no launcher builds and says the next start runs it', async () => {
  const { root, home, push } = await repos()
  try {
    const second = push('second')
    assert.deepEqual(await checkoutUpdater({ home, running: home, commands: BUILDS }).update(), { step: 'built', commit: second })
    assert.equal(await runningFolder(home), buildFolder(await buildsOf(home), second))
    push('third')
    git(home, 'pull', '-q', '--ff-only')
    assert.equal(await runningFolder(home), home)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('only a folder with the workspace file and git is a checkout: a package installed from npm is none', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-checkout-'))
  try {
    const installed = join(root, 'node_modules', '@openagt', 'dashboard')
    await mkdir(installed, { recursive: true })
    await writeFile(join(root, 'pnpm-workspace.yaml'), '')
    await mkdir(join(root, '.git'))
    assert.equal(checkoutOf(installed), undefined)
    assert.equal(checkoutOf(join(root, 'packages', 'dashboard')), root)
    await rm(join(root, '.git'), { recursive: true })
    assert.equal(checkoutOf(join(root, 'packages', 'dashboard')), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an automatic update does not build again the commit whose build failed, and builds the next; a press builds it again', async () => {
  const { root, home, push } = await repos()
  try {
    const broken = push('second')
    let runs = 0
    let fails = true
    const exec = async (): Promise<void> => {
      runs++
      if (fails) throw new Error('`pnpm build` exited with code 1')
    }
    const updater = checkoutUpdater({ home, running: home, restart: () => {}, commands: BUILDS, exec })
    const failed = await updater.update({ auto: true })
    assert.equal(failed.step === 'failed' && failed.commit, broken)
    assert.deepEqual(await updater.update({ auto: true }), failed, 'the same failure, not built again')
    assert.equal(runs, 1)
    assert.equal((await updater.update()).step, 'failed', 'a press builds it again')
    assert.equal(runs, 2)
    fails = false
    const next = push('third')
    assert.deepEqual(await updater.update({ auto: true }), { step: 'restarting', commit: next })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a look at origin’s main builds nothing: up to date, or a newer main out with how far it is past what runs', async () => {
  const { root, home, push } = await repos()
  try {
    let runs = 0
    const exec = async (): Promise<void> => void runs++
    const updater = checkoutUpdater({ home, running: home, restart: () => {}, commands: BUILDS, exec, now: () => new Date('2026-12-04T09:00:00Z') })
    assert.deepEqual(await updater.check(), { step: 'current', at: '2026-12-04T09:00:00.000Z' })
    push('second')
    const third = push('third')
    assert.deepEqual(await updater.check(), { step: 'available', commit: third, behind: 2, at: '2026-12-04T09:00:00.000Z' })
    assert.deepEqual((await updater.read()).state, { step: 'available', commit: third, behind: 2, at: '2026-12-04T09:00:00.000Z' }, 'said to every reader')
    assert.equal(runs, 0)
    assert.equal(await pointedBuild(home), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a look keeps a failed build of the same main said; an update pressed while one looks waits for it, then builds', async () => {
  const { root, home, push } = await repos()
  try {
    const next = push('second')
    let fails = true
    const exec = async (): Promise<void> => {
      if (fails) throw new Error('`pnpm build` exited with code 1')
    }
    const updater = checkoutUpdater({ home, running: home, restart: () => {}, commands: BUILDS, exec })
    const failed = await updater.update()
    assert.equal(failed.step === 'failed' && failed.commit, next)
    assert.deepEqual(await updater.check(), failed, 'the failure is still news while main has not moved')
    fails = false
    const looking = updater.check()
    const going = updater.update()
    assert.equal((await updater.read()).state.step, 'checking', 'the press is said at once')
    assert.equal((await looking).step, 'checking', 'the look gives way to the update')
    assert.deepEqual(await going, { step: 'restarting', commit: next })
    assert.deepEqual(await updater.check(), { step: 'restarting', commit: next }, 'a look while it restarts changes nothing')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a checkout with commits of its own past origin’s main is up to date: neither a look nor an update goes back to main', async () => {
  const { root, home, push } = await repos()
  try {
    push('second')
    git(home, 'pull', '-q', '--ff-only')
    execFileSync('sh', ['-c', 'echo mine > mine'], { cwd: home })
    git(home, 'add', '.')
    git(home, 'commit', '-q', '-m', 'mine')
    let runs = 0
    const updater = checkoutUpdater({ home, running: home, restart: () => {}, commands: BUILDS, exec: async () => void runs++ })
    assert.equal((await updater.check()).step, 'current')
    assert.equal((await updater.update()).step, 'current')
    assert.equal(runs, 0)
    assert.equal(await pointedBuild(home), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the commits an update brought, newest first, each title's last pull request linked on GitHub; nothing for what is no commit", async () => {
  const { root, home, push } = await repos()
  try {
    const from = git(home, 'rev-parse', 'HEAD')
    const fix = push('fix')
    const updater = checkoutUpdater({ home, running: home })
    git(home, 'fetch', '-q', 'origin')
    // An origin on disk: no pull request is linked.
    assert.deepEqual(await updater.commits(from, fix), [{ hash: fix, title: 'fix' }])
    git(home, 'remote', 'set-url', 'origin', 'git@github.com:openagt/openagent.git')
    const work = join(root, 'work')
    execFileSync('sh', ['-c', 'echo b > b'], { cwd: work })
    git(work, 'add', '.')
    git(work, 'commit', '-q', '-m', 'A closed ticket stays (#2629) (#2632)')
    git(work, 'push', '-q', join(root, 'origin'), 'HEAD:main')
    git(home, 'fetch', '-q', join(root, 'origin'), 'main')
    const merged = git(home, 'rev-parse', 'FETCH_HEAD')
    assert.deepEqual(await updater.commits(from, merged), [
      { hash: merged, title: 'A closed ticket stays (#2629) (#2632)', pr: { number: 2632, url: 'https://github.com/openagt/openagent/pull/2632' } },
      { hash: fix, title: 'fix' },
    ])
    assert.deepEqual(await updater.commits('--all', merged), [])
    assert.deepEqual(await updater.commits(from, 'f'.repeat(40)), [], 'a commit the repository lacks')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
