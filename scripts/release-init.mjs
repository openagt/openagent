// `pnpm release:init`: connects every public package to `.github/workflows/release.yml` through npm's
// trusted publishing (#2672), from a maintainer's computer logged in to npm, at the cost of one 2FA.
// Run again, it does only what is not done yet: it is also what a package added later needs.
//
// 1. npm's registry, read with no login, says which packages are missing and which the release
//    workflow already published (their connection is in use).
// 2. A missing package gets a first version, a placeholder: npm trusts a workflow only for a package
//    that exists. The release run of step 4 replaces it at once.
// 3. `npm trust github` connects each package not connected yet to the release workflow.
// 4. Once npm lists the placeholders, the release workflow runs: npm drops a new connection that
//    publishes nothing within 2 days. This ends once npm shows the packages of step 3 as published by
//    it: the rest of the release takes minutes more, and goes on without it (#3029). A package that the
//    newest commit CI passed does not have yet, such as one merged minutes ago, is not waited for: that
//    release cannot publish it, and the one after CI's next pass on main does, by itself (#3211).
//
// npm asks for 2FA at the first call that needs it and offers to skip it for the next 5 minutes:
// accept, and the rest of the run asks for nothing more. For that, every call is the same npm, run
// directly, as from the terminal: one npm with `npm trust` is fetched once when the installed one is
// older, rather than `pnpm dlx` at each call, and npm runs without what `pnpm run` adds to the
// environment, with which npm tells the registry it is pnpm.
//
// npm asks for 2FA with a link to npmjs.com, which answers a browser not signed in there with a 404
// rather than its sign-in page (https://github.com/npm/cli/issues/6242): the run says so first (#3027).
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LISTING_TIMEOUT_MS, MAIN_PACKAGE, REGISTRY, RELEASE_WORKFLOW, isReleasedFrom, isReleaseWorkflow, packument, pick, publicPackages, publishedByRelease, repositoryOf, waitUntil } from './release.mjs'

/** `npm trust` came with npm 11.15.0. */
const NPM_TRUST = [11, 15, 0]
/** npm's advice for setting up many packages: a pause between two `npm trust`. */
const TRUST_PAUSE_MS = 2_000

/** `$ npm trust list <package> --json` prints one JSON object per trusted publisher, none when it has none. */
export function parseTrustList(stdout) {
  const found = []
  let depth = 0
  let start = -1
  let inString = false
  for (let i = 0; i < stdout.length; i++) {
    const char = stdout[i]
    if (inString) {
      if (char === '\\') i++
      else if (char === '"') inString = false
    } else if (char === '"') inString = true
    else if (char === '{') {
      if (depth++ === 0) start = i
    } else if (char === '}') {
      if (--depth < 0) return null
      if (depth === 0) found.push(JSON.parse(stdout.slice(start, i + 1)))
    } else if (depth === 0 && char.trim() !== '') return null
  }
  return depth === 0 ? found : null
}

/** Whether a trusted publisher `npm trust list` gave is the release workflow of the repository `repo`. */
export function isReleaseTrust(trust, repo) {
  return (
    (trust.type ?? 'github') === 'github' &&
    isReleaseWorkflow({ repository: `https://github.com/${trust.repository}`, path: `.github/workflows/${trust.file}` }, repo) &&
    !trust.environment
  )
}

/** Whether npm `version` has `npm trust`. */
export function hasTrust(version) {
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim())?.slice(1).map(Number)
  if (!parts) return false
  for (let i = 0; i < 3; i++) if (parts[i] !== NPM_TRUST[i]) return parts[i] > NPM_TRUST[i]
  return true
}

/**
 * The environment npm runs in: `env` without what `pnpm run` adds (its `npm_…`, lowercase), so that
 * npm speaks to the registry as when run from the terminal; with pnpm's `npm_config_user_agent`, it
 * says it is pnpm.
 */
export function npmEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('npm_')))
}

/** The npm to run, `[command, ...args]`: the installed one when it has `npm trust`, else npm's latest, fetched once into `dir`. */
async function findNpm(dir) {
  const installed = spawnSync('npm', ['--version'], { encoding: 'utf8', env: npmEnv(process.env) })
  if (installed.status === 0 && hasTrust(installed.stdout)) return ['npm']
  const manifest = await (await fetch(`${REGISTRY}/npm/latest`)).json()
  console.log(`npm ${installed.status === 0 ? installed.stdout.trim() : '(none)'} has no \`npm trust\`: using npm ${manifest.version}, fetched once.`)
  const tarball = Buffer.from(await (await fetch(manifest.dist.tarball)).arrayBuffer())
  const [algorithm, digest] = manifest.dist.integrity.split('-')
  if (createHash(algorithm).update(tarball).digest('base64') !== digest) throw new Error(`npm ${manifest.version}'s tarball does not match its integrity`)
  writeFileSync(join(dir, 'npm.tgz'), tarball)
  execFileSync('tar', ['xzf', 'npm.tgz'], { cwd: dir })
  return [process.execPath, join(dir, 'package', 'bin', 'npm-cli.js')]
}

/** How often the release run is asked whether it is over, while npm is asked for its packages. */
const RUN_CHECK_MS = 60_000

/**
 * Waits until `published` is true for each of `packages`: as long as the release run goes on, then as
 * long as npm may take to list what it published. The ones it stayed false for, none when all came true.
 * `runEnded` says whether the run is over, and throws when it failed.
 */
export async function waitForRelease(packages, { published, runEnded, ...options }) {
  let left = packages
  let ended = false
  while (left.length > 0 && !ended) {
    ended = await runEnded()
    left = await waitUntil(left, published, { ...options, timeoutMs: ended ? LISTING_TIMEOUT_MS : RUN_CHECK_MS })
  }
  return left
}

/**
 * What to tell of `packages`, connected but not in `commit`, the newest commit of main that CI passed:
 * what publishes them, and how CI went on main's newest commit, `head` (`headCi`, see `pick`).
 */
export function laterNotice(packages, { commit, head, headCi }) {
  const names = packages.map(pkg => pkg.name).join(', ')
  return (
    `Connected, and published later: ${names}.\n` +
    `A release publishes the newest commit of main that CI passed, now ${commit.slice(0, 9)}, which does not have ${packages.length === 1 ? 'it' : 'them'} yet.\n` +
    `Once CI passes on a commit of main that does, a release starts by itself: there is nothing to run.\n` +
    `CI on main's newest commit, ${head.slice(0, 9)}: ${headCi.state}${headCi.url ? `, ${headCi.url}` : ''}\n` +
    `npm drops a connection that publishes nothing within 2 days: if CI has not passed by then, run this again.`
  )
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function main(scratch) {
  const root = realpathSync(join(fileURLToPath(import.meta.url), '..', '..'))
  const packages = publicPackages(root)
  const repo = repositoryOf(packages)
  const [npmCommand, ...npmPrefix] = await findNpm(scratch)
  const env = npmEnv(process.env)
  // In the terminal: npm asks for 2FA only where it has it.
  const npm = (...args) => spawnSync(npmCommand, [...npmPrefix, ...args], { stdio: 'inherit', env }).status === 0
  const npmOutput = (...args) => spawnSync(npmCommand, [...npmPrefix, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env })

  const whoami = npmOutput('whoami')
  if (whoami.status !== 0) throw new Error('npm is not logged in: run `npm login`, then this again.')

  // 1. What npm's registry says
  const status = new Map()
  for (const pkg of packages) {
    const info = await packument(pkg.name)
    status.set(pkg.name, info === null ? 'missing' : (await publishedByRelease(info, repo)) ? 'connected' : 'not-connected')
  }
  const missing = packages.filter(pkg => status.get(pkg.name) === 'missing')
  const toConnect = packages.filter(pkg => status.get(pkg.name) !== 'connected')
  if (toConnect.length === 0) {
    console.log(`Every package is published by ${RELEASE_WORKFLOW}: nothing to do.`)
    return
  }
  console.log(`To connect to ${repo}'s ${RELEASE_WORKFLOW}: ${toConnect.map(pkg => pkg.name).join(', ')}`)
  console.log(
    `\nnpm asks for 2FA with a link. Before you open it, sign in to https://www.npmjs.com/login as ${whoami.stdout.trim()}, in the same browser:\n` +
      `when you are not signed in there, the link shows "404 Route not found!".`,
  )

  // 2. A first version for each missing package
  for (const pkg of missing) {
    const dir = mkdtempSync(join(tmpdir(), 'openagent-release-init-'))
    try {
      const manifest = {
        name: pkg.name,
        version: '0.0.0',
        description: `Placeholder: the first version of ${pkg.name}, so that npm can trust OpenAgent's release workflow to publish it. Install ${MAIN_PACKAGE}.`,
        license: 'MIT',
        repository: { type: 'git', url: `git+https://github.com/${repo}.git` },
      }
      writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
      console.log(`\nPublishing a placeholder of ${pkg.name}`)
      if (!npm('publish', '--access', 'public', dir)) throw new Error(`The placeholder of ${pkg.name} could not be published`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  // 3. The connections
  const failed = []
  for (const pkg of toConnect) {
    await pause(TRUST_PAUSE_MS)
    console.log(`\nConnecting ${pkg.name}`)
    const trust = () => npm('trust', 'github', pkg.name, '--file', RELEASE_WORKFLOW, '--repository', repo, '--allow-publish', '--yes')
    if (trust()) continue
    // npm keeps one connection per package: one is there already, the right one not used yet, or another.
    await pause(TRUST_PAUSE_MS)
    let listed = npmOutput('trust', 'list', pkg.name, '--json')
    if (listed.status !== 0 && /EOTP|one-time pass/.test(listed.stdout + listed.stderr)) {
      // npm asks for 2FA only in the terminal: once there, the JSON follows in the 5 minutes it skips it.
      npm('trust', 'list', pkg.name)
      await pause(TRUST_PAUSE_MS)
      listed = npmOutput('trust', 'list', pkg.name, '--json')
    }
    const trusts = listed.status === 0 ? parseTrustList(listed.stdout) : null
    if (trusts === null) {
      failed.push(pkg.name)
      continue
    }
    if (trusts.some(found => isReleaseTrust(found, repo))) continue
    for (const other of trusts) {
      await pause(TRUST_PAUSE_MS)
      npm('trust', 'revoke', pkg.name, '--id', other.id)
    }
    await pause(TRUST_PAUSE_MS)
    if (!trust()) failed.push(pkg.name)
  }
  if (failed.length > 0) throw new Error(`Not connected: ${failed.join(', ')}. Run this again; npm's answer above says why.`)

  // 4. The release that uses the connections, once npm's registry lists the placeholders: it lists a new
  //    package a minute or more after it is published, and the release stops at one it does not list.
  const unlisted = await waitUntil(missing, async pkg => (await packument(pkg.name)) !== null, { log: console.log })
  if (unlisted.length > 0) {
    throw new Error(`Not listed by npm after ${LISTING_TIMEOUT_MS / 60_000} minutes: ${unlisted.map(pkg => pkg.name).join(', ')}. Run this again.`)
  }
  // The maintainer's checkout may be behind main, or on another branch.
  execFileSync('git', ['fetch', '--quiet', `https://github.com/${repo}.git`, 'main'], { cwd: root, stdio: 'inherit' })
  const picked = await pick(root, { main: 'FETCH_HEAD', always: true, repo })
  const released = toConnect.filter(pkg => isReleasedFrom(root, picked.commit, pkg))
  const later = toConnect.filter(pkg => !released.includes(pkg))
  if (later.length > 0) console.log(`\n${laterNotice(later, picked)}`)
  if (released.length === 0) return

  console.log(`\nRunning ${RELEASE_WORKFLOW}: each new connection must publish within 2 days, or npm drops it.`)
  const since = new Date(Date.now() - 60_000).toISOString()
  execFileSync('gh', ['workflow', 'run', RELEASE_WORKFLOW, '--repo', repo, '--ref', 'main'], { stdio: 'inherit' })
  let run
  for (let attempt = 0; attempt < 20 && !run; attempt++) {
    await pause(3_000)
    const runs = JSON.parse(
      execFileSync('gh', ['run', 'list', '--repo', repo, '--workflow', RELEASE_WORKFLOW, '--event', 'workflow_dispatch', '--limit', '5', '--json', 'databaseId,createdAt'], { encoding: 'utf8' }),
    )
    run = runs.find(found => found.createdAt >= since)
  }
  if (!run) throw new Error(`The run of ${RELEASE_WORKFLOW} did not show up: see https://github.com/${repo}/actions`)
  const url = `https://github.com/${repo}/actions/runs/${run.databaseId}`
  console.log(`\nWaiting for the release to publish ${released.map(pkg => pkg.name).join(', ')}: ${url}`)
  const notPublished = await waitForRelease(released, {
    published: async pkg => {
      try {
        return await publishedByRelease(await packument(pkg.name), repo)
      } catch (error) {
        console.log(`Asking npm for ${pkg.name} failed: ${error.message}`)
        return false
      }
    },
    runEnded: () => {
      const { status, conclusion } = JSON.parse(
        execFileSync('gh', ['run', 'view', String(run.databaseId), '--repo', repo, '--json', 'status,conclusion'], { encoding: 'utf8' }),
      )
      if (status !== 'completed') return false
      if (conclusion !== 'success') throw new Error(`The release failed: ${url}\nFix it and run this again within 2 days, before npm drops the new connections.`)
      return true
    },
    log: console.log,
  })
  if (notPublished.length > 0) {
    throw new Error(`Not published by ${RELEASE_WORKFLOW} ${LISTING_TIMEOUT_MS / 60_000} minutes after the release ended: ${notPublished.map(pkg => pkg.name).join(', ')}. Run this again within 2 days.`)
  }
  console.log(`\nPublished by ${RELEASE_WORKFLOW}: ${released.map(pkg => pkg.name).join(', ')}. If the release still runs, it goes on by itself: ${url}`)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const scratch = mkdtempSync(join(tmpdir(), 'openagent-release-init-'))
  try {
    await main(scratch)
  } catch (error) {
    console.error(`\n${error.message}`)
    process.exitCode = 1
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
