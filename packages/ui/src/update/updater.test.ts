import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildFolder, buildsOf, checkoutOf, checkoutSource, pointedBuild, runningFolder, type CheckoutSourceOptions } from './checkout.js'
import { execLogged, READY_MARK } from './source.js'
import { updater } from './updater.js'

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

/** The update of the checkout `home`, its builds run by `commands`. */
function checkoutUpdater(opts: CheckoutSourceOptions & { restart?: () => void; now?: () => Date }) {
  return updater({ source: checkoutSource(opts), ...(opts.restart ? { restart: opts.restart } : {}), ...(opts.now ? { now: opts.now } : {}) })
}

const BUILDS = [['node', ['-e', "require('fs').writeFileSync('built.txt', 'built')"]]] as const
const FAILS = [['node', ['-e', "console.log('compiling'); console.error('error TS2322: nope'); process.exit(2)"]]] as const

test('origin’s main where the checkout is: up to date, nothing built; what runs is named by its place under main', async () => {
  const { root, home, push } = await repos()
  try {
    let restarted = 0
    const updater = checkoutUpdater({ home, running: home, restart: () => restarted++, commands: BUILDS })
    const state = await updater.update()
    assert.equal(state.step, 'current')
    assert.equal(restarted, 0)
    assert.equal(await pointedBuild(home), undefined)
    assert.equal((await updater.read()).running, git(home, 'rev-parse', 'HEAD'))
    assert.equal((await updater.read()).name, 'main')
    push('second')
    push('third')
    assert.equal((await updater.read()).name, 'main', 'as of the last look')
    await updater.check()
    assert.equal((await updater.read()).name, 'main~2', 'two commits behind main')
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
    assert.deepEqual(state, { step: 'restarting', to: next })
    assert.deepEqual(restarts, ['restart'])
    const folder = buildFolder(await buildsOf(home), next)
    assert.equal(await readFile(join(folder, 'built.txt'), 'utf8'), 'built', 'the build ran in the new folder')
    assert.ok(existsSync(join(folder, READY_MARK)))
    assert.equal(git(folder, 'rev-parse', 'HEAD'), next)
    assert.equal(git(home, 'rev-parse', 'HEAD'), before, 'what the running server serves is not touched')
    assert.ok(!existsSync(join(home, 'built.txt')))
    assert.deepEqual(await pointedBuild(home), { commit: next })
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
    assert.match(state.error, /The build of [0-9a-f]{7} failed: `node -e .*` exited with code 2/)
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
    assert.deepEqual(await fromSecond.update(), { step: 'restarting', to: third })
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
    assert.deepEqual(await pointedBuild(home), { commit: fourth })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a build a session at work was started from stays through later updates, and goes with the first update after the session ends (#3244)', async () => {
  const { root, home, push } = await repos()
  const second = push('second')
  let session: ReturnType<typeof spawn> | undefined
  try {
    const update = async (running: string): Promise<void> => void (await checkoutUpdater({ home, running, restart: () => {}, commands: BUILDS }).update())
    await update(home)
    const builds = await buildsOf(home)
    const inUse = buildFolder(builds, second)
    await writeFile(join(inUse, 'runner.mjs'), 'setInterval(() => {}, 1000)')
    session = spawn(process.execPath, [join(inUse, 'runner.mjs')], { stdio: 'ignore' })
    await new Promise(resolve => session!.once('spawn', resolve))
    const third = push('third')
    await update(inUse)
    const fourth = push('fourth')
    await update(buildFolder(builds, third))
    const fifth = push('fifth')
    await update(buildFolder(builds, fourth))
    assert.ok(existsSync(inUse), 'the session still runs from it')
    assert.ok(!existsSync(buildFolder(builds, third)), 'one nothing runs goes')
    const ended = new Promise(resolve => session!.once('exit', resolve))
    session.kill()
    await ended
    push('sixth')
    await update(buildFolder(builds, fifth))
    assert.ok(!existsSync(inUse), 'gone once the session ended')
  } finally {
    session?.kill()
    await rm(root, { recursive: true, force: true })
  }
})

test('a checkout pulled and built by hand past its build runs itself; one with no launcher builds and says the next start runs it', async () => {
  const { root, home, push } = await repos()
  try {
    const second = push('second')
    assert.deepEqual(await checkoutUpdater({ home, running: home, commands: BUILDS }).update(), { step: 'built', to: second })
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
    assert.equal(failed.step === 'failed' && failed.to, broken)
    assert.deepEqual(await updater.update({ auto: true }), failed, 'the same failure, not built again')
    assert.equal(runs, 1)
    assert.equal((await updater.update()).step, 'failed', 'a press builds it again')
    assert.equal(runs, 2)
    fails = false
    const next = push('third')
    assert.deepEqual(await updater.update({ auto: true }), { step: 'restarting', to: next })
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
    assert.deepEqual(await updater.check(), { step: 'available', to: third, behind: 2, at: '2026-12-04T09:00:00.000Z' })
    assert.deepEqual((await updater.read()).state, { step: 'available', to: third, behind: 2, at: '2026-12-04T09:00:00.000Z' }, 'said to every reader')
    assert.equal('next' in (await updater.read()), false, 'no automatic update is planned')
    updater.plan({ at: '2026-12-04T09:05:00.000Z' })
    assert.deepEqual((await updater.read()).next, { at: '2026-12-04T09:05:00.000Z' }, 'the next automatic one, once planned')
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
    assert.equal(failed.step === 'failed' && failed.to, next)
    assert.deepEqual(await updater.check(), failed, 'the failure is still news while main has not moved')
    fails = false
    const looking = updater.check()
    const going = updater.update()
    assert.equal((await updater.read()).state.step, 'checking', 'the press is said at once')
    assert.equal((await looking).step, 'checking', 'the look gives way to the update')
    assert.deepEqual(await going, { step: 'restarting', to: next })
    assert.deepEqual(await updater.check(), { step: 'restarting', to: next }, 'a look while it restarts changes nothing')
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

test('a checkout with commits of its own that main lacks, main moved on: an update, pressed or automatic, says it is out and builds nothing, as its launcher would start the checkout again and not the build', async () => {
  const { root, home, push } = await repos()
  try {
    execFileSync('sh', ['-c', 'echo mine > mine'], { cwd: home })
    git(home, 'add', '.')
    git(home, 'commit', '-q', '-m', 'mine')
    const second = push('second')
    let runs = 0
    let restarted = 0
    const updater = checkoutUpdater({ home, running: home, restart: () => restarted++, commands: BUILDS, exec: async () => void runs++, now: () => new Date('2026-12-04T09:00:00Z') })
    const out = { step: 'available', to: second, behind: 1, at: '2026-12-04T09:00:00.000Z', diverged: true }
    assert.deepEqual(await updater.update({ auto: true }), out)
    assert.deepEqual(await updater.update(), out)
    assert.deepEqual(await updater.check(), out, 'a look says it too')
    assert.equal(runs, 0)
    assert.equal(restarted, 0, 'else it would start again at every look, into what it ran')
    assert.equal(await pointedBuild(home), undefined)
    assert.equal(await runningFolder(home), home)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the commits an update brought, newest first, each linked on GitHub to the pull request its title names last, else to itself; nothing for what is no commit", async () => {
  const { root, home, push } = await repos()
  try {
    const from = git(home, 'rev-parse', 'HEAD')
    const fix = push('fix')
    const update = checkoutUpdater({ home, running: home })
    git(home, 'fetch', '-q', 'origin')
    const at = (hash: string): string => new Date(git(home, 'show', '-s', '--format=%cI', hash)).toISOString()
    // An origin on disk: nothing is linked. Main's newest is named so.
    assert.deepEqual(await update.changes(from, fix), [{ id: fix, name: 'main', title: 'fix', at: at(fix) }])
    git(home, 'remote', 'set-url', 'origin', 'git@github.com:openagt/openagent.git')
    const work = join(root, 'work')
    execFileSync('sh', ['-c', 'echo b > b'], { cwd: work })
    git(work, 'add', '.')
    git(work, 'commit', '-q', '-m', 'A closed ticket stays (#2629) (#2632)')
    git(work, 'push', '-q', join(root, 'origin'), 'HEAD:main')
    git(home, 'fetch', '-q', join(root, 'origin'), 'main')
    const merged = git(home, 'rev-parse', 'FETCH_HEAD')
    // A commit origin's main does not hold has no name.
    assert.deepEqual(await update.changes(from, merged), [
      { id: merged, title: 'A closed ticket stays (#2629) (#2632)', at: at(merged), url: 'https://github.com/openagt/openagent/pull/2632', commitUrl: `https://github.com/openagt/openagent/commit/${merged}` },
      { id: fix, name: 'main', title: 'fix', at: at(fix), url: `https://github.com/openagt/openagent/commit/${fix}`, commitUrl: `https://github.com/openagt/openagent/commit/${fix}` },
    ])
    assert.deepEqual(await update.changes('--all', merged), [])
    assert.deepEqual(await update.changes(from, 'f'.repeat(40)), [], 'a commit the repository lacks')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Settings lists the last commits up to what runs, then, once a newer main is out, those coming in it; all of them on GitHub; each, and what runs, by its place under main; what runs linked to its commit, and main’s commits as where the newest is', async () => {
  const { root, home, push } = await repos()
  try {
    git(home, 'remote', 'set-url', 'origin', 'git@github.com:openagt/openagent.git')
    const origin = join(root, 'origin')
    const first = git(home, 'rev-parse', 'HEAD')
    const update = updater({ source: checkoutSource({ home, running: home }) })
    const recent = await update.list()
    const commits = 'https://github.com/openagt/openagent/commits/main'
    assert.deepEqual(
      { ...recent, running: [recent.running.id, recent.running.name, recent.running.url], changes: recent.changes.map(change => change.id) },
      { running: [first, 'main', `https://github.com/openagt/openagent/commit/${first}`], coming: false, changes: [first], all: commits, newest: commits },
    )
    const second = push('second')
    const third = push('third')
    git(home, 'remote', 'set-url', 'origin', origin)
    await update.check()
    git(home, 'remote', 'set-url', 'origin', 'git@github.com:openagt/openagent.git')
    const coming = await update.list()
    assert.deepEqual(
      { ...coming, running: [coming.running.id, coming.running.name, coming.running.title], changes: coming.changes.map(change => [change.name, change.title]) },
      {
        running: [first, 'main~2', 'first'],
        coming: true,
        changes: [
          ['main', 'third'],
          ['main~1', 'second'],
        ],
        all: `https://github.com/openagt/openagent/compare/${first}...${third}`,
        newest: commits,
      },
    )
    assert.ok(coming.running.at, 'when what runs landed')
    assert.equal(coming.changes[1]?.id, second)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/** A branch of origin with one commit of its own on `base`, as a pull request's is: its commit's hash, and a push of one more. */
function branchOff(root: string, branch: string, base: string): { first: string; push: (file: string) => string } {
  const work = join(root, 'work')
  git(work, 'checkout', '-q', '-b', branch, base)
  const push = (file: string): string => {
    execFileSync('sh', ['-c', `echo ${file} > ${file}`], { cwd: work })
    git(work, 'add', '.')
    git(work, 'commit', '-q', '-m', file)
    git(work, 'push', '-q', 'origin', `HEAD:${branch}`)
    return git(work, 'rev-parse', 'HEAD')
  }
  return { first: push(`${branch}-1`), push }
}

test('a branch the owner picks (#2855): built and run though it lacks the checkout’s commit, its new pushes updated to automatically, its commits on GitHub; main again goes back', async () => {
  const { root, home, push } = await repos()
  try {
    const base = git(home, 'rev-parse', 'HEAD')
    const second = push('second')
    git(home, 'pull', '-q', '--ff-only')
    const pr = branchOff(root, 'agent-secure-mode', base)
    const builds = await buildsOf(home)
    let restarted = 0
    const launcherRunsBranches = true
    const updater = checkoutUpdater({ home, running: home, restart: () => restarted++, commands: BUILDS, launcherRunsBranches })
    assert.equal((await updater.read()).branch, 'main')
    await updater.follow('agent-secure-mode')
    assert.deepEqual(await updater.read(), { from: 'checkout', branch: 'agent-secure-mode', running: second, state: { step: 'idle' } })
    // A launcher older than this would start the checkout again, not the build: an automatic update leaves it out for it.
    const older = checkoutUpdater({ home, running: home, restart: () => restarted++, commands: BUILDS })
    assert.equal((await older.update({ auto: true })).step, 'available')
    assert.deepEqual(await updater.update({ auto: true }), { step: 'restarting', to: pr.first }, 'an automatic update takes it, though it lacks what the checkout holds')
    assert.deepEqual(await pointedBuild(home), { commit: pr.first, branch: 'agent-secure-mode' })
    assert.equal(await readFile(join(home, '.git', 'openagent-build'), 'utf8'), `${pr.first}\n`, 'the pointer as every launcher reads it')
    assert.equal(await runningFolder(home), buildFolder(builds, pr.first), 'the launcher runs it all the same')
    assert.equal(git(home, 'rev-parse', 'HEAD'), second, 'the checkout itself is untouched')
    // Where its newest is read, on GitHub: the branch's commits; each by its hash, not by its place under main.
    git(home, 'remote', 'set-url', 'origin', 'git@github.com:openagt/openagent.git')
    const running = checkoutUpdater({ home, running: buildFolder(builds, pr.first), restart: () => restarted++, commands: BUILDS, launcherRunsBranches })
    const list = await running.list()
    assert.equal(list.newest, 'https://github.com/openagt/openagent/commits/agent-secure-mode')
    assert.deepEqual([list.running.id, list.running.name], [pr.first, undefined])
    git(home, 'remote', 'set-url', 'origin', join(root, 'origin'))
    // A push to the pull request, over what it had: updated to by itself.
    git(join(root, 'work'), 'commit', '-q', '--amend', '-m', 'agent-secure-mode-1 again')
    git(join(root, 'work'), 'push', '-q', '-f', 'origin', 'HEAD:agent-secure-mode')
    const amended = git(join(root, 'work'), 'rev-parse', 'HEAD')
    assert.deepEqual(await running.update({ auto: true }), { step: 'restarting', to: amended })
    assert.equal(await runningFolder(home), buildFolder(builds, amended))
    // Main again: its newest, and the launcher's rule as before.
    const back = checkoutUpdater({ home, running: buildFolder(builds, amended), restart: () => restarted++, commands: BUILDS, launcherRunsBranches })
    await back.follow('main')
    assert.equal((await back.read()).branch, 'main')
    assert.ok(!existsSync(join(home, '.git', 'openagent-branch')))
    assert.deepEqual(await back.update({ auto: true }), { step: 'restarting', to: second })
    assert.deepEqual(await pointedBuild(home), { commit: second })
    assert.ok(!existsSync(join(home, '.git', 'openagent-build-branch')))
    assert.equal(await runningFolder(home), buildFolder(builds, second))
    assert.equal(restarted, 3)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a branch origin lacks, or a name no branch has, is refused and main still followed; one deleted later says so at the next look; none is picked while an update goes', async () => {
  const { root, home, push } = await repos()
  try {
    const base = git(home, 'rev-parse', 'HEAD')
    const updater = checkoutUpdater({ home, running: home, restart: () => {}, commands: BUILDS, now: () => new Date('2026-12-18T09:00:00Z') })
    await assert.rejects(updater.follow('nope'), /Origin has no branch nope\./)
    for (const name of ['-q', 'a..b', 'refs/heads/*', ' ']) await assert.rejects(updater.follow(name), /is not a valid branch name/)
    assert.equal((await updater.read()).branch, 'main')
    branchOff(root, 'pr', base)
    await updater.follow('pr')
    git(join(root, 'work'), 'push', '-q', 'origin', '--delete', 'pr')
    assert.deepEqual(await updater.check(), { step: 'failed', error: 'Origin has no branch pr.', at: '2026-12-18T09:00:00.000Z' })
    assert.equal((await updater.read()).branch, 'pr', 'followed until the owner picks another')
    push('second')
    await updater.follow('main')
    const going = updater.update()
    await assert.rejects(updater.follow('pr'), /An update is under way/)
    assert.equal((await going).step, 'restarting')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a branch that holds the checkout’s commit is taken by an automatic update whatever the launcher, and runs; a branch said for another build than the pointer’s says nothing', async () => {
  const { root, home, push } = await repos()
  try {
    const second = push('second')
    const pr = branchOff(root, 'pr', second)
    const updater = checkoutUpdater({ home, running: home, restart: () => {}, commands: BUILDS })
    await updater.follow('pr')
    assert.deepEqual(await updater.update({ auto: true }), { step: 'restarting', to: pr.first })
    const builds = await buildsOf(home)
    assert.equal(await runningFolder(home), buildFolder(builds, pr.first))
    await writeFile(join(home, '.git', 'openagent-build-branch'), `${second}\npr\n`)
    assert.deepEqual(await pointedBuild(home), { commit: pr.first })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an update that needs a program this computer does not have names it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'update-program-'))
  try {
    await assert.rejects(execLogged('npm-not-here', ['install'], root, join(root, 'log')), { message: '`npm-not-here` not found. Install it, then update again.' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
