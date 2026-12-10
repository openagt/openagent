// `pnpm release:init`: connects every public package to `.github/workflows/release.yml` through npm's
// trusted publishing (#2672), from a maintainer's computer logged in to npm, at the cost of one 2FA.
// Run again, it does only what is not done yet: it is also what a package added later needs.
//
// 1. npm's registry, read with no login, says which packages are missing and which the release
//    workflow already published (their connection is in use).
// 2. A missing package gets a first version, a placeholder: npm trusts a workflow only for a package
//    that exists. The release run of step 4 replaces it at once.
// 3. `npm trust github` connects each package not connected yet to the release workflow.
// 4. The release workflow runs: npm drops a new connection that publishes nothing within 2 days.
//    Then every package must have been published by it.
//
// npm asks for 2FA at the first call that needs it and offers to skip it for the next 5 minutes:
// accept, and the rest of the run asks for nothing more.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAIN_PACKAGE, RELEASE_WORKFLOW, isReleaseWorkflow, packument, publicPackages, publishedByRelease, repositoryOf } from './release.mjs'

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

/** The npm to run: the installed one when it has `npm trust`, else npm 11 through pnpm. */
function findNpm() {
  const installed = spawnSync('npm', ['--version'], { encoding: 'utf8' })
  if (installed.status === 0 && hasTrust(installed.stdout)) return ['npm']
  return ['pnpm', 'dlx', 'npm@11']
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function main() {
  const root = realpathSync(join(fileURLToPath(import.meta.url), '..', '..'))
  const packages = publicPackages(root)
  const repo = repositoryOf(packages)
  const [npmCommand, ...npmPrefix] = findNpm()
  // In the terminal: npm asks for 2FA only where it has it.
  const npm = (...args) => spawnSync(npmCommand, [...npmPrefix, ...args], { stdio: 'inherit' }).status === 0
  const npmOutput = (...args) => spawnSync(npmCommand, [...npmPrefix, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

  if (npmOutput('whoami').status !== 0) {
    console.error(`npm is not logged in: run \`${[npmCommand, ...npmPrefix].join(' ')} login\`, then this again.`)
    process.exit(1)
  }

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
  if (failed.length > 0) {
    console.error(`\nNot connected: ${failed.join(', ')}. Run this again; npm's answer above says why.`)
    process.exit(1)
  }

  // 4. The release that uses the connections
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
  const watched = spawnSync('gh', ['run', 'watch', String(run.databaseId), '--repo', repo, '--exit-status'], { stdio: 'inherit' })
  if (watched.status !== 0) {
    console.error(`\nThe release failed: https://github.com/${repo}/actions/runs/${run.databaseId}\nFix it and run this again within 2 days, before npm drops the new connections.`)
    process.exit(1)
  }

  const notPublished = []
  for (const pkg of packages) if (!(await publishedByRelease(await packument(pkg.name), repo))) notPublished.push(pkg.name)
  if (notPublished.length > 0) {
    console.error(`\nNot published by ${RELEASE_WORKFLOW}: ${notPublished.join(', ')}. Run this again within 2 days.`)
    process.exit(1)
  }
  console.log(`\nEvery package is published by ${RELEASE_WORKFLOW}.`)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
