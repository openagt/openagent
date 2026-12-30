// OpenAgent's release to npm (#2672): every public package of the workspace, at one version, from CI
// through npm's trusted publishing, with no token. After each CI run on a push to main, and on a manual
// run, `.github/workflows/release.yml` runs `node scripts/release.mjs pick`, which picks the newest
// commit of main that CI passed, then, with that commit checked out, `node scripts/release.mjs`, which
// publishes it. `scripts/release-init.mjs` (`pnpm release:init`) connects a new package to it once, and
// has it run `node scripts/release.mjs connect` for that package (see `connect`).
//
// The version: the dashboard's latest on npm with its patch bumped, or the dashboard's own version in
// the repository when that is higher, which is how a person moves to a new minor. Every package gets
// it, written into this checkout only: in the repository, no other package says a version. The packages
// people install by name are published last, each one once npm lists everything it depends on.
//
// The commit released: written into every package as `gitHead`, npm's field for it, which is how the next
// run knows what was released. Not the git tag: GitHub can refuse it (see release.yml).
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The workflow that publishes, as npm's trusted publisher names it: its file name. */
export const RELEASE_WORKFLOW = 'release.yml'
/** The package whose version is the release's: the one OpenAgent is installed as. */
export const MAIN_PACKAGE = '@openagt/dashboard'
/**
 * The packages people install by name (`npx @openagt/install`, `npx @openagt/dashboard`, the
 * dashboard's update): npm lists each only once it lists every package it depends on (#2789).
 */
export const INSTALLED_PACKAGES = ['@openagt/install', MAIN_PACKAGE]
/** What a release reaches: a push that changes none of these publishes nothing new. */
export const RELEASED_PATHS = ['packages', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'tsconfig.dashboard.json']

export const REGISTRY = 'https://registry.npmjs.org'

/**
 * The workspace's public packages, the ones a release publishes: name, folder, version, and the
 * other public packages each depends on.
 */
export function publicPackages(root) {
  const listed = JSON.parse(execFileSync('pnpm', ['ls', '-r', '--depth', '-1', '--json'], { cwd: root, encoding: 'utf8' }))
  const packages = listed
    .filter(pkg => !pkg.private && pkg.name)
    .map(pkg => {
      const manifest = JSON.parse(readFileSync(join(pkg.path, 'package.json'), 'utf8'))
      const deps = { ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies }
      return { name: manifest.name, dir: realpathSync(pkg.path), version: manifest.version, deps: Object.keys(deps) }
    })
  const names = new Set(packages.map(pkg => pkg.name))
  return packages.map(pkg => ({ ...pkg, deps: pkg.deps.filter(dep => names.has(dep)) }))
}

/**
 * `packages` with each one after those it depends on, the dashboard last: a release that stops
 * halfway has published no package whose dependencies are not on npm yet.
 */
export function publishOrder(packages) {
  const byName = new Map(packages.map(pkg => [pkg.name, pkg]))
  const ordered = []
  const state = new Map()
  const visit = pkg => {
    if (state.get(pkg.name) === 'done') return
    if (state.get(pkg.name) === 'visiting') throw new Error(`The packages depend on each other in a cycle, through ${pkg.name}`)
    state.set(pkg.name, 'visiting')
    for (const dep of [...pkg.deps].sort()) visit(byName.get(dep))
    state.set(pkg.name, 'done')
    ordered.push(pkg)
  }
  for (const pkg of [...packages].sort((a, b) => a.name.localeCompare(b.name))) visit(pkg)
  return ordered
}

/**
 * `packages` in rounds, each published once npm lists the round before it. npm lists a new version
 * minutes after it says it published it, and the delay differs from package to package. So a package
 * published after its dependencies may still be listed before them, and an install of it would fail.
 * The first round is every package that is neither one of `INSTALLED_PACKAGES` nor depends on one.
 * After it, each of those comes in a round of its own, in publish order.
 */
export function publishRounds(packages) {
  const ordered = publishOrder(packages)
  const held = new Set()
  for (const pkg of ordered) if (INSTALLED_PACKAGES.includes(pkg.name) || pkg.deps.some(dep => held.has(dep))) held.add(pkg.name)
  const first = ordered.filter(pkg => !held.has(pkg.name))
  return [...(first.length > 0 ? [first] : []), ...ordered.filter(pkg => held.has(pkg.name)).map(pkg => [pkg])]
}

const parse = version => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!match) throw new Error(`Not a release version: ${version}`)
  return match.slice(1).map(Number)
}
const compare = (a, b) => {
  const [x, y] = [parse(a), parse(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

/** The next release's version: npm's latest with its patch bumped, or the repository's when it is higher. */
export function nextVersion(latest, committed) {
  if (latest === undefined) return committed
  const [major, minor, patch] = parse(latest)
  const bumped = `${major}.${minor}.${patch + 1}`
  return compare(committed, bumped) > 0 ? committed : bumped
}

/** Writes `version`, and the `commit` it is released from, into every one of `packages`' package.json. */
export function setVersions(packages, version, commit) {
  for (const pkg of packages) {
    const file = join(pkg.dir, 'package.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    manifest.version = version
    manifest.gitHead = commit
    writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')
  }
}

/** The package `name` as npm's registry has it, `null` when it is not on npm. */
export async function packument(name) {
  const answer = await fetch(`${REGISTRY}/${name.replace('/', '%2f')}`)
  if (answer.status === 404) return null
  if (!answer.ok) throw new Error(`npm's registry answered ${answer.status} for ${name}`)
  return await answer.json()
}

/**
 * Whether npm lists `version` of the package `name` to installers: in its abbreviated document, the one
 * `npm install` and pnpm read. Not listed, as far as anyone can tell, when the request fails, such as on
 * a connection npm closed: `log` hears why, and the caller asks again.
 */
export async function listed(name, version, { log = () => {} } = {}) {
  try {
    const answer = await fetch(`${REGISTRY}/${name.replace('/', '%2f')}`, { headers: { accept: 'application/vnd.npm.install-v1+json' } })
    if (!answer.ok) return false
    return !!(await answer.json()).versions?.[version]
  } catch (error) {
    // `fetch` says only "fetch failed": what failed is in its cause
    log(`Asking npm for ${name} failed: ${error.message}${error.cause ? ` (${error.cause.message})` : ''}`)
    return false
  }
}

/** The workflow a version's provenance names (`{ repository, path }`), `null` when it has none. */
export async function provenanceWorkflow(meta) {
  const url = meta?.dist?.attestations?.url
  if (!url) return null
  const answer = await fetch(url)
  if (!answer.ok) return null
  const { attestations = [] } = await answer.json()
  const slsa = attestations.find(attestation => attestation.predicateType === 'https://slsa.dev/provenance/v1')
  const payload = slsa?.bundle?.dsseEnvelope?.payload
  if (!payload) return null
  return JSON.parse(Buffer.from(payload, 'base64').toString('utf8')).predicate?.buildDefinition?.externalParameters?.workflow ?? null
}

/**
 * Whether the release workflow of the repository `repo` (`owner/name`) published the package through
 * npm's trusted publishing, its latest version or the one of `connect`: its connection to npm is in use.
 */
export async function publishedByRelease(info, repo) {
  for (const tag of ['latest', CONNECT_TAG]) {
    const meta = info?.versions?.[info['dist-tags']?.[tag]]
    if (meta?._npmUser?.trustedPublisher && isReleaseWorkflow(await provenanceWorkflow(meta), repo)) return true
  }
  return false
}

/** Whether a provenance's workflow is the release workflow of the repository `repo`. */
export function isReleaseWorkflow(workflow, repo) {
  return (
    !!workflow &&
    workflow.repository?.toLowerCase() === `https://github.com/${repo}`.toLowerCase() &&
    workflow.path === `.github/workflows/${RELEASE_WORKFLOW}`
  )
}

/**
 * What `connect` publishes: a prerelease, below every real version, which no range such as `*` or `0.x`
 * takes, under a tag of its own, so that npm's `latest` stays what it was. Nobody installs it by accident.
 * Both say on npm what the version is for (#3337), in npm's own term for the connection.
 */
const CONNECT_TAG = 'setup-trusted-publishing'
const CONNECT_VERSION = `0.0.0-${CONNECT_TAG}`

/** Calls `publish` with a folder that holds an empty version of the package `name`: a package.json alone. */
export function withPlaceholder(name, version, repo, publish) {
  const dir = mkdtempSync(join(tmpdir(), 'openagent-placeholder-'))
  try {
    const manifest = {
      name,
      version,
      description: `Placeholder, so that npm can trust OpenAgent's release workflow to publish ${name}. Install ${MAIN_PACKAGE}.`,
      license: 'MIT',
      repository: { type: 'git', url: `git+https://github.com/${repo}.git` },
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
    return publish(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Publishes an empty version of each of the packages `names` this workflow never published: npm drops a
 * new connection that publishes nothing within 2 days, and the package's first release can take longer,
 * as it waits for CI to pass on main (#3211).
 */
export async function connect(names, repo, { log = console.log, publish = dir => execFileSync('npm', ['publish', dir, '--access', 'public', '--tag', CONNECT_TAG], { stdio: 'inherit' }) } = {}) {
  for (const name of names) {
    if (await publishedByRelease(await packument(name), repo)) {
      log(`${name} is published by this workflow already.`)
      continue
    }
    log(`Publishing ${name}@${CONNECT_VERSION}, empty, under the tag ${CONNECT_TAG}`)
    withPlaceholder(name, CONNECT_VERSION, repo, publish)
  }
}

/** The repository the packages say they come from, as `owner/name`. */
export function repositoryOf(packages) {
  const main = packages.find(pkg => pkg.name === MAIN_PACKAGE) ?? packages[0]
  const manifest = JSON.parse(readFileSync(join(main.dir, 'package.json'), 'utf8'))
  const url = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url
  const match = /github\.com[/:]([^/]+\/[^/.]+?)(\.git)?$/.exec(url ?? '')
  if (!match) throw new Error(`${MAIN_PACKAGE}'s package.json names no GitHub repository`)
  return match[1]
}

/**
 * The commit a run releases: the newest of `mainCommits` (main's history, newest first) that is in
 * `passed`, the commits CI passed on. `null` when there is none newer than `released`, the last
 * release's commit (`null` when unknown): then there is nothing to release. Never one older than it: npm
 * would go back.
 */
export function commitToRelease({ mainCommits, passed, released }) {
  for (const commit of mainCommits) {
    if (commit === released) return null
    if (passed.has(commit)) return commit
  }
  return null
}

/** How far back `pick` looks: more commits, and more CI runs, than a release ever lags behind. */
const PICK_COMMITS = 200
const PICK_CI_RUNS = 100

/** The commit of main, checked out at `root`, that this run releases (see `commitToRelease`), `null` when there is none. */
async function pick(root, { repo, justPassed }) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const ciRuns = (...args) =>
    JSON.parse(execFileSync('gh', ['run', 'list', '--repo', repo, '--workflow', 'ci.yml', '--branch', 'main', '--event', 'push', ...args], { encoding: 'utf8' }))

  const info = await packument(MAIN_PACKAGE)
  const latest = info?.['dist-tags']?.latest
  const released = releasedCommit(root, info)
  const mainCommits = git('rev-list', '--first-parent', '-n', String(PICK_COMMITS), 'HEAD').split('\n')
  const passed = new Set(ciRuns('--status', 'success', '--limit', String(PICK_CI_RUNS), '--json', 'headSha').map(run => run.headSha))
  // GitHub's list of runs may not show yet the CI run whose end started this one.
  if (justPassed) passed.add(justPassed)

  const commit = commitToRelease({ mainCommits, passed, released })
  if (commit === null) {
    say(`Nothing to release: no commit of main newer than ${latest === undefined ? 'the last release' : `v${latest}`} passed CI.`)
    return null
  }
  const [head] = mainCommits
  const [headRun] = ciRuns('--commit', head, '--limit', '1', '--json', 'status,conclusion')
  const headState = commit === head ? 'success' : headRun?.conclusion || headRun?.status || 'not run'
  say(`Releasing ${commit}, the newest commit of main that CI passed (main's head: ${head}, its CI: ${headState}).`)
  return commit
}

/** Prints `line`, on the run's page too. */
function say(line) {
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`)
}

/** Whether the checkout at `root` changed anything a release reaches since the commit `since`. */
export function changedSince(root, since) {
  try {
    execFileSync('git', ['diff', '--quiet', since, 'HEAD', '--', ...RELEASED_PATHS], { cwd: root, stdio: 'ignore' })
    return false
  } catch (error) {
    if (error.status === 1) return true
    throw error
  }
}

/**
 * The commit the last release was made from: the `gitHead` of the latest version in `info`, npm's data on
 * the main package. `null` when that version says none, or one the checkout at `root` does not have.
 */
export function releasedCommit(root, info) {
  const commit = info?.versions?.[info['dist-tags']?.latest]?.gitHead
  if (!commit) return null
  try {
    execFileSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: root, stdio: 'ignore' })
    return commit
  } catch {
    return null
  }
}

/** Packs the package in `dir` with pnpm, which turns `workspace:*` into versions: the tarball's path. */
function pack(dir, into) {
  const before = new Set(readdirSync(into))
  execFileSync('pnpm', ['pack', '--pack-destination', into], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] })
  const made = readdirSync(into).filter(file => file.endsWith('.tgz') && !before.has(file))
  if (made.length !== 1) throw new Error(`pnpm pack in ${dir} made ${made.length} tarballs`)
  return join(into, made[0])
}

/** How long npm may take to list what was just published: it says "a few minutes". */
export const LISTING_TIMEOUT_MS = 10 * 60_000
const LISTING_EVERY_MS = 15_000

/**
 * The ones of `items` for which `check` is still false after `timeoutMs`, asked again every `everyMs`
 * for those it was false for: none when all came true. `log` hears of each wait.
 */
export async function waitUntil(items, check, { timeoutMs = LISTING_TIMEOUT_MS, everyMs = LISTING_EVERY_MS, log = () => {}, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now } = {}) {
  const until = now() + timeoutMs
  let left = items
  for (;;) {
    const results = await Promise.all(left.map(check))
    left = left.filter((_, i) => !results[i])
    if (left.length === 0 || now() + everyMs > until) return left
    log(`Waiting for npm to list ${left.length} of ${items.length}…`)
    await sleep(everyMs)
  }
}

/**
 * The release: publishes every public package at the next version, unless nothing a release
 * reaches changed since the last one. Its version, `null` when it published nothing.
 */
export async function release(root, { log = console.log } = {}) {
  const packages = publicPackages(root)
  const infos = new Map(await Promise.all(packages.map(async pkg => [pkg.name, await packument(pkg.name)])))

  const missing = packages.filter(pkg => infos.get(pkg.name) === null)
  if (missing.length > 0) {
    throw new Error(
      `Not on npm yet, so npm cannot trust this workflow to publish them: ${missing.map(pkg => pkg.name).join(', ')}.\n` +
        `A maintainer runs \`pnpm release:init\` once to connect them (see packages/dashboard/README.md, Releasing).`,
    )
  }

  const latest = infos.get(MAIN_PACKAGE)['dist-tags']?.latest
  const released = releasedCommit(root, infos.get(MAIN_PACKAGE))
  if (released !== null && !changedSince(root, released)) {
    log(`Nothing a release reaches changed since v${latest}: nothing to publish.`)
    return null
  }

  const version = nextVersion(latest, packages.find(pkg => pkg.name === MAIN_PACKAGE).version)
  log(`Releasing ${version} (npm's latest: ${latest ?? 'none'}).`)
  setVersions(packages, version, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim())

  const tarballs = mkdtempSync(join(tmpdir(), 'openagent-release-'))
  try {
    for (const round of publishRounds(packages)) {
      for (const pkg of round) {
        // A run again of a release that stopped halfway: what it published already stays.
        if (infos.get(pkg.name).versions?.[version]) {
          log(`${pkg.name}@${version} is on npm already.`)
          continue
        }
        log(`Publishing ${pkg.name}@${version} (${relative(root, pkg.dir)})`)
        try {
          // npm, not pnpm: npm's CLI trades the workflow's OIDC token for the right to publish, and
          // attaches the provenance. A tarball's publish runs none of the package's scripts.
          execFileSync('npm', ['publish', pack(pkg.dir, tarballs), '--access', 'public'], { stdio: 'inherit' })
        } catch (cause) {
          // The same words each time it fails the same way, with no temporary folder's name in them:
          // release-report.mjs tells a new failure from the last one by its message.
          throw new Error(`${pkg.name}@${version} could not be published: the run's log says why.`, { cause })
        }
      }
      // npm lists a new version a few minutes after it says it published it.
      const unlisted = await waitUntil(round, pkg => listed(pkg.name, version, { log }), { log })
      if (unlisted.length > 0) throw new Error(`npm does not list ${version} of ${unlisted.map(pkg => pkg.name).join(', ')} after ${LISTING_TIMEOUT_MS / 60_000} minutes`)
    }
  } finally {
    rmSync(tarballs, { recursive: true, force: true })
  }
  return version
}

/** Where a release that fails leaves why, for release-report.mjs: `null` outside GitHub Actions. */
export const errorFile = env => (env.RUNNER_TEMP ? join(env.RUNNER_TEMP, 'release-error.md') : null)

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { env } = process
  const root = realpathSync(join(fileURLToPath(import.meta.url), '..', '..'))
  const output = (name, value) => {
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${name}=${value ?? ''}\n`)
  }
  try {
    if (process.argv[2] === 'pick') {
      output('sha', await pick(root, { repo: env.GITHUB_REPOSITORY, justPassed: env.JUST_PASSED }))
    } else if (process.argv[2] === 'connect') {
      await connect(env.CONNECT.split(' ').filter(Boolean), env.GITHUB_REPOSITORY)
    } else {
      const version = await release(root)
      say(version === null ? 'Published nothing: nothing a package ships changed since the last release.' : `Published v${version}.`)
      output('version', version)
    }
  } catch (error) {
    console.error(error)
    if (errorFile(env)) writeFileSync(errorFile(env), error.message)
    process.exitCode = 1
  }
}
