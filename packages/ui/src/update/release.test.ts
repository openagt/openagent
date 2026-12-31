import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkoutOf } from './checkout.js'
import { compareVersions, pointedRelease, releasePackage, releaseSource, releasesOf, runningRelease, type Packument } from './release.js'
import { READY_MARK, type Exec } from './source.js'
import { updater } from './updater.js'

// The update of an install from npm: npm's releases of its package, each installed by npm in a folder
// of its own beside the install, which then runs it. npm, its registry and GitHub stand in here.

const NAME = '@openagt/dashboard'

/** npm's document: 0.69.5 to 0.69.7 out, a prerelease of the next, each with when it came out. */
const DOC: Packument = {
  'dist-tags': { latest: '0.69.7' },
  versions: { '0.69.4': {}, '0.69.5': {}, '0.69.6': {}, '0.69.7': {}, '0.70.0-beta.1': {} },
  time: { '0.69.4': '2026-12-10T04:00:00.000Z', '0.69.5': '2026-12-11T04:38:50.901Z', '0.69.6': '2026-12-11T04:58:38.443Z', '0.69.7': '2026-12-11T18:28:02.132Z' },
}

/** The titles of the commits the releases were made from, by version. */
const TITLES: Record<string, string> = { '0.69.5': 'Five (#5)', '0.69.6': 'Six (#6)', '0.69.7': 'Seven (#7)' }

/** An install of `version` in its own `node_modules`, as `npx @openagt/install` makes it; the state folder the test's own. */
async function install(version = '0.69.5'): Promise<{ root: string; home: string; env: NodeJS.ProcessEnv }> {
  const root = await mkdtemp(join(tmpdir(), 'openagent-release-'))
  const home = join(root, 'app', 'node_modules', '@openagt', 'dashboard')
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'package.json'), JSON.stringify({ name: NAME, version, repository: { type: 'git', url: 'git+https://github.com/openagt/openagent.git' } }))
  return { root, home, env: { XDG_STATE_HOME: join(root, 'state') } }
}

/** npm, installing the package a spec names into the `--prefix` folder; or failing, saying so in the log. */
function npm(calls: string[][], fails = false): Exec {
  return async (command, args, _cwd, log) => {
    calls.push([command, ...args])
    if (fails) {
      await writeFile(log, 'npm error 404 Not Found\n')
      throw new Error('`npm install` exited with code 1')
    }
    const prefix = args[args.indexOf('--prefix') + 1]!
    const version = args.at(-1)!.split('@').at(-1)!
    const dir = releasePackage(prefix, NAME)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: NAME, version }))
  }
}

function source(home: string, env: NodeJS.ProcessEnv, opts: { exec?: Exec; version?: string; packument?: () => Promise<Packument>; served?: (url: string) => Promise<boolean> } = {}) {
  return releaseSource({
    home,
    running: { name: NAME, version: opts.version ?? '0.69.5', dir: home },
    env,
    packument: opts.packument ?? (async () => DOC),
    served: opts.served ?? (async () => true),
    title: async (repo, version) => (TITLES[version] !== undefined && repo === 'https://github.com/openagt/openagent' ? { title: TITLES[version], hash: version.replace(/\./g, '').padEnd(40, 'a') } : undefined),
    ...(opts.exec ? { exec: opts.exec } : {}),
  })
}

test('a look at npm says the latest release and how many are past what runs, its prereleases left out; the latest that runs is up to date', async () => {
  const { root, home, env } = await install()
  try {
    const at = new Date('2026-12-11T20:23:00Z')
    const update = updater({ source: source(home, env), now: () => at })
    assert.deepEqual(await update.check(), { step: 'available', to: '0.69.7', behind: 2, at: at.toISOString() })
    assert.deepEqual(await update.read(), { from: 'npm', running: '0.69.5', state: { step: 'available', to: '0.69.7', behind: 2, at: at.toISOString() } })
    await assert.rejects(update.follow('main'), /An install from npm follows npm’s releases: it has no branch to pick/)
    assert.deepEqual(await updater({ source: source(home, env, { version: '0.69.7' }), now: () => at }).check(), { step: 'current', at: at.toISOString() })
    const silent = updater({ source: source(home, env, { packument: () => Promise.reject(new Error('npm answered 503')) }), now: () => at })
    assert.deepEqual(await silent.check(), { step: 'failed', error: 'Could not look at npm’s releases: npm answered 503', at: at.toISOString() })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an npm out of reach is said so, not as "fetch failed"', async t => {
  t.mock.method(globalThis, 'fetch', async () => Promise.reject(new TypeError('fetch failed')))
  const { root, home, env } = await install()
  try {
    const at = new Date('2026-12-11T20:23:00Z')
    const offline = updater({ source: releaseSource({ home, env, running: { name: NAME, version: '0.69.5', dir: home } }), now: () => at })
    assert.deepEqual(await offline.check(), { step: 'failed', error: 'Could not look at npm’s releases: npm did not answer. Is this computer online?', at: at.toISOString() })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an update installs the release beside the install, never over it, points at it, and starts again into it; the launcher then runs it', async () => {
  const { root, home, env } = await install()
  try {
    const calls: string[][] = []
    let restarted = 0
    const update = updater({ source: source(home, env, { exec: npm(calls) }), restart: () => restarted++ })
    assert.deepEqual(await update.update(), { step: 'restarting', to: '0.69.7' })
    assert.equal(restarted, 1)
    const folder = join(releasesOf(home, env), '0.69.7')
    assert.deepEqual(calls, [['npm', 'install', '--prefix', folder, '--no-fund', '--no-audit', `${NAME}@0.69.7`]])
    assert.ok(existsSync(join(folder, READY_MARK)))
    assert.equal(JSON.parse(await readFile(join(home, 'package.json'), 'utf8')).version, '0.69.5', 'the install is not touched')
    assert.equal(await pointedRelease(home, env), '0.69.7')
    assert.equal(await runningRelease(home, env), releasePackage(folder, NAME))
    assert.ok(folder.startsWith(join(root, 'state', 'openagent', 'releases')))
    assert.equal(checkoutOf(releasePackage(folder, NAME)), undefined, 'a release is an install from npm too')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an install that fails changes nothing: the half-made folder goes, and the failure says the end of the log', async () => {
  const { root, home, env } = await install()
  try {
    let restarted = 0
    const state = await updater({ source: source(home, env, { exec: npm([], true) }), restart: () => restarted++ }).update()
    assert.ok(state.step === 'failed')
    assert.equal(state.to, '0.69.7')
    assert.equal(state.error, 'The install of 0.69.7 failed: `npm install` exited with code 1')
    assert.equal(state.log, 'npm error 404 Not Found')
    assert.equal(restarted, 0)
    assert.equal(await pointedRelease(home, env), undefined)
    assert.equal(await runningRelease(home, env), home)
    assert.ok(!existsSync(join(releasesOf(home, env), '0.69.7')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a release npm lists but does not serve the file of yet is not out: the one before it is the newest, and none is installed until npm serves it', async () => {
  const { root, home, env } = await install()
  try {
    const at = new Date('2026-12-11T18:28:30Z')
    const file = 'https://registry.npmjs.org/@openagt/dashboard/-/dashboard-0.69.7.tgz'
    const doc: Packument = { ...DOC, versions: { ...DOC.versions, '0.69.7': { dist: { tarball: file } } } }
    let serves = false
    const asked: string[] = []
    const served = async (url: string): Promise<boolean> => (asked.push(url), serves)
    const behindOne = updater({ source: source(home, env, { packument: async () => doc, served }), now: () => at })
    assert.deepEqual(await behindOne.check(), { step: 'available', to: '0.69.6', behind: 1, at: at.toISOString() })
    assert.deepEqual(asked, [file])
    const calls: string[][] = []
    const update = updater({ source: source(home, env, { version: '0.69.6', exec: npm(calls), packument: async () => doc, served }), restart: () => {}, now: () => at })
    assert.deepEqual(await update.update({ auto: true }), { step: 'current', at: at.toISOString() })
    assert.equal(calls.length, 0, 'nothing is installed')
    serves = true
    assert.deepEqual(await update.update({ auto: true }), { step: 'restarting', to: '0.69.7' })
    assert.deepEqual(calls.map(call => call.at(-1)), [`${NAME}@0.69.7`])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the next update keeps the release that runs and drops the older ones; an install run again by hand past the release runs itself', async () => {
  const { root, home, env } = await install('0.69.4')
  try {
    const releases = releasesOf(home, env)
    await updater({ source: source(home, env, { version: '0.69.4', exec: npm([]), packument: async () => ({ ...DOC, 'dist-tags': { latest: '0.69.5' } }) }) }).update()
    await updater({ source: source(home, env, { version: '0.69.5', exec: npm([]), packument: async () => ({ ...DOC, 'dist-tags': { latest: '0.69.6' } }) }) }).update()
    assert.ok(existsSync(join(releases, '0.69.5')), 'the release that runs stays')
    await updater({ source: source(home, env, { version: '0.69.6', exec: npm([]) }) }).update()
    assert.ok(!existsSync(join(releases, '0.69.5')), 'one nothing runs goes')
    assert.ok(existsSync(join(releases, '0.69.6')) && existsSync(join(releases, '0.69.7')))
    assert.equal(await runningRelease(home, env), releasePackage(join(releases, '0.69.7'), NAME))
    await writeFile(join(home, 'package.json'), JSON.stringify({ name: NAME, version: '0.69.8' }))
    assert.equal(await runningRelease(home, env), home)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Settings lists the last releases up to what runs, then those coming in the update, each with its commit’s title, linked; all of them on npm; what runs with when it was released, either way, linked to npm’s releases', async () => {
  const { root, home, env } = await install()
  try {
    const update = updater({ source: source(home, env) })
    const all = 'https://www.npmjs.com/package/@openagt/dashboard?activeTab=versions'
    const five = { id: '0.69.5', at: '2026-12-11T04:38:50.901Z', title: 'Five (#5)', url: 'https://github.com/openagt/openagent/pull/5' }
    assert.deepEqual(await update.list(), {
      running: { ...five, url: all },
      coming: false,
      changes: [five, { id: '0.69.4', at: '2026-12-10T04:00:00.000Z' }],
      all,
      newest: all,
    })
    await update.check()
    const coming = await update.list()
    assert.deepEqual(coming.changes.map(change => change.id), ['0.69.7', '0.69.6'])
    assert.equal(coming.coming, true)
    assert.deepEqual(coming.running, { ...five, url: all })
    assert.equal(coming.newest, all)
    assert.deepEqual((await update.changes('0.69.5', '0.69.6')).map(change => change.title), ['Six (#6)'])
    assert.deepEqual(await update.changes('--all', '0.69.6'), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('compareVersions reads each part as a number, strips a prerelease or build suffix, and reads a missing part as 0', () => {
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0)
  assert.ok(compareVersions('1.9.0', '1.10.0') < 0)
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0)
  assert.ok(compareVersions('2.0.0', '1.9.9') > 0)
  assert.equal(compareVersions('1.2.3-beta.1', '1.2.3'), 0)
  assert.equal(compareVersions('1.2.3+build.5', '1.2.3'), 0)
  assert.equal(compareVersions('1.2', '1.2.0'), 0)
  assert.ok(compareVersions('1.2', '1.2.1') < 0)
})
