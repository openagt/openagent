import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { changedSince, commitToRelease, connect, isReleaseWorkflow, listed, nextVersion, publicPackages, publishedByRelease, publishOrder, publishRounds, releasedCommit, repositoryOf, setVersions, waitUntil } from './release.mjs'
import { hasTrust, npmEnv, parseTrustList, waitForConnections, waitForPlaceholders } from './release-init.mjs'
import { failureReport, findIssue, issueBody, releasedComment } from './release-report.mjs'

const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' })

/** A workspace of packages `{ folder: manifest }`, committed: its root. */
function workspace(manifests) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'release-test-')))
  write(join(root, 'package.json'), JSON.stringify({ name: 'root', private: true }))
  write(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n')
  for (const [folder, manifest] of Object.entries(manifests)) write(join(root, 'packages', folder, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'start')
  return root
}

test('the next version bumps the patch of npm\'s latest, unless the repository says a higher one', () => {
  assert.equal(nextVersion('0.69.0', '0.69.0'), '0.69.1')
  assert.equal(nextVersion('0.69.4', '0.69.0'), '0.69.5')
  // A person moves to a new minor by committing it
  assert.equal(nextVersion('0.69.4', '0.70.0'), '0.70.0')
  assert.equal(nextVersion('0.69.4', '0.69.5'), '0.69.5')
  assert.equal(nextVersion('0.69.9', '0.69.10'), '0.69.10')
  // Nothing on npm yet: the repository's
  assert.equal(nextVersion(undefined, '0.1.0'), '0.1.0')
  assert.throws(() => nextVersion('0.70.0-commit-abc', '0.69.0'), /Not a release version/)
})

test('the public packages are found with the public packages they depend on, and each is published after those', () => {
  const root = workspace({
    dashboard: { name: '@openagt/dashboard', version: '0.69.0', dependencies: { '@openagt/ui': 'workspace:*', react: '^19.0.0' }, repository: { type: 'git', url: 'git+https://github.com/openagt/openagent.git' } },
    ui: { name: '@openagt/ui', version: '0.1.0', dependencies: { '@openagt/plugins': 'workspace:*' } },
    hooks: { name: '@openagt/plugins', version: '0.1.0' },
    website: { name: '__private__website', private: true, dependencies: { '@openagt/ui': 'workspace:*' } },
  })
  try {
    const packages = publicPackages(root)
    assert.deepEqual(packages.map(pkg => pkg.name).sort(), ['@openagt/dashboard', '@openagt/plugins', '@openagt/ui'])
    assert.deepEqual(packages.find(pkg => pkg.name === '@openagt/dashboard').deps, ['@openagt/ui'])
    assert.deepEqual(publishOrder(packages).map(pkg => pkg.name), ['@openagt/plugins', '@openagt/ui', '@openagt/dashboard'])
    assert.equal(repositoryOf(packages), 'openagt/openagent')

    setVersions(packages, '0.69.1', 'c0ffee')
    for (const folder of ['dashboard', 'ui', 'hooks']) {
      const text = readFileSync(join(root, 'packages', folder, 'package.json'), 'utf8')
      assert.equal(JSON.parse(text).version, '0.69.1')
      assert.equal(JSON.parse(text).gitHead, 'c0ffee')
      assert.ok(text.endsWith('}\n'))
    }
    assert.equal(JSON.parse(readFileSync(join(root, 'packages', 'website', 'package.json'), 'utf8')).version, undefined)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the packages people install are published last, each in a round of its own after npm lists the one before, and so is a package depending on one of them', () => {
  const pkg = (name, ...deps) => ({ name, deps })
  const packages = [
    pkg('@openagt/dashboard', '@openagt/install', '@openagt/ui', '@openagt/tickets'),
    pkg('@openagt/install', '@openagt/ui', '@openagt/plugins'),
    pkg('@openagt/ui', '@openagt/plugins'),
    pkg('@openagt/plugins'),
    pkg('@openagt/tickets', '@openagt/plugins'),
    pkg('@openagt/uses-install', '@openagt/install'),
  ]
  const rounds = publishRounds(packages).map(round => round.map(pkg => pkg.name))
  assert.deepEqual(rounds, [['@openagt/plugins', '@openagt/ui', '@openagt/tickets'], ['@openagt/install'], ['@openagt/dashboard'], ['@openagt/uses-install']])
  // Everything a round's package depends on came in a round before it
  const roundOf = new Map(rounds.flatMap((round, i) => round.map(name => [name, i])))
  for (const { name, deps } of packages.filter(pkg => roundOf.get(pkg.name) > 0)) for (const dep of deps) assert.ok(roundOf.get(dep) < roundOf.get(name), `${dep} before ${name}`)

  // With only the packages people install, no empty round comes first
  assert.deepEqual(publishRounds([pkg('@openagt/dashboard', '@openagt/install'), pkg('@openagt/install')]).map(round => round.map(pkg => pkg.name)), [['@openagt/install'], ['@openagt/dashboard']])
})

test('packages depending on each other in a cycle are refused', () => {
  const a = { name: 'a', deps: ['b'] }
  const b = { name: 'b', deps: ['a'] }
  assert.throws(() => publishOrder([a, b]), /cycle/)
})

test('a release follows a change of what it reaches, not one of the workflows or the scripts', () => {
  const root = workspace({ hooks: { name: '@openagt/plugins', version: '0.1.0' } })
  try {
    git(root, 'tag', 'v0.1.0')
    write(join(root, 'scripts', 'x.mjs'), '')
    write(join(root, '.github', 'workflows', 'ci.yml'), '')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'tooling')
    assert.equal(changedSince(root, 'v0.1.0'), false)
    write(join(root, 'packages', 'hooks', 'index.js'), '')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'code')
    assert.equal(changedSince(root, 'v0.1.0'), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the last release\'s commit is the one npm\'s latest version says, unknown when it says none or one the checkout lacks', () => {
  const root = workspace({ hooks: { name: '@openagt/plugins', version: '0.1.0' } })
  try {
    const head = git(root, 'rev-parse', 'HEAD').trim()
    const info = gitHead => ({ 'dist-tags': { latest: '0.1.1' }, versions: { '0.1.0': { gitHead: head }, '0.1.1': { gitHead } } })
    assert.equal(releasedCommit(root, info(head)), head)
    assert.equal(releasedCommit(root, info(undefined)), null)
    assert.equal(releasedCommit(root, info('0123456789'.repeat(4))), null)
    // Not on npm yet
    assert.equal(releasedCommit(root, null), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a run releases the newest commit of main that CI passed, when it is newer than the last release', () => {
  const pick = (passed, { released = 'c2' } = {}) => commitToRelease({ mainCommits: ['c5', 'c4', 'c3', 'c2', 'c1'], passed: new Set(passed), released })
  assert.equal(pick(['c5', 'c4', 'c2', 'c1']), 'c5')
  // The head's CI still runs, or failed: the newest one below it that passed
  assert.equal(pick(['c4', 'c3', 'c2', 'c1']), 'c4')
  assert.equal(pick(['c3', 'c2']), 'c3')
  // Nothing passed since the last release
  assert.equal(pick(['c2', 'c1']), null)
  assert.equal(pick([]), null)
  // Never a commit older than the last release, even when the last release's CI no longer reads as passed
  assert.equal(pick(['c1']), null)
  // The last release's commit is unknown
  assert.equal(pick(['c4', 'c1'], { released: null }), 'c4')
  assert.equal(pick([], { released: null }), null)
})

test('a failed release is said once on one issue, which follows the latest run and a change of the reason', () => {
  const first = failureReport({ open: undefined, message: 'Not on npm yet: @openagt/designs.\n', runUrl: 'https://x/runs/1' })
  assert.equal(first.comment, null)
  assert.match(first.body, /Not on npm yet: @openagt\/designs\./)
  assert.match(first.body, /Latest failed run: https:\/\/x\/runs\/1\n/)

  // The next runs find it by its mark
  const open = { number: 7, body: first.body }
  assert.equal(findIssue([{ number: 3, body: 'Release to npm fails' }, open]), open)
  assert.equal(findIssue([{ number: 3, body: 'Release to npm fails' }]), undefined)

  // The same failure again: no comment, only the run changes
  const again = failureReport({ open: { ...open, body: open.body.replaceAll('\n', '\r\n') }, message: 'Not on npm yet: @openagt/designs.', runUrl: 'https://x/runs/2' })
  assert.equal(again.comment, null)
  assert.equal(again.body, first.body.replace('runs/1', 'runs/2'))

  // Another failure: a comment, which notifies, and the body says the new one
  const other = failureReport({ open, message: 'npm is down', runUrl: 'https://x/runs/3' })
  assert.match(other.comment, /npm is down[^]*https:\/\/x\/runs\/3/)
  assert.equal(other.body, issueBody({ message: 'npm is down', runUrl: 'https://x/runs/3' }))

  // A message longer than GitHub takes is cut, and still known again
  const long = { message: 'x'.repeat(100_000), runUrl: 'https://x/runs/4' }
  const { body } = failureReport({ open: undefined, ...long })
  assert.ok(body.length < 65_536)
  assert.equal(failureReport({ open: { number: 7, body }, ...long }).comment, null)

  assert.equal(releasedComment('0.69.37'), 'Released v0.69.37.')
  assert.equal(releasedComment(''), 'Nothing to release; the release passes again.')
})

test('only this repository\'s release workflow counts as the one npm trusts', () => {
  const ours = { repository: 'https://github.com/openagt/openagent', path: '.github/workflows/release.yml' }
  assert.equal(isReleaseWorkflow(ours, 'openagt/openagent'), true)
  assert.equal(isReleaseWorkflow({ ...ours, repository: 'https://github.com/OpenAgt/OpenAgent' }, 'openagt/openagent'), true)
  assert.equal(isReleaseWorkflow({ ...ours, path: '.github/workflows/ci.yml' }, 'openagt/openagent'), false)
  assert.equal(isReleaseWorkflow({ ...ours, repository: 'https://github.com/someone/openagent' }, 'openagt/openagent'), false)
  assert.equal(isReleaseWorkflow(null, 'openagt/openagent'), false)
})

test('a new package\'s connection is used at once: an empty version is published under a tag of its own, once', async t => {
  const repo = 'openagt/openagent'
  const provenance = path => ({
    attestations: [{ predicateType: 'https://slsa.dev/provenance/v1', bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify({ predicate: { buildDefinition: { externalParameters: { workflow: { repository: `https://github.com/${repo}`, path } } } } })).toString('base64') } } }],
  })
  const byWorkflow = name => ({ _npmUser: { trustedPublisher: { id: 'github' } }, dist: { attestations: { url: `https://x/${name}` } } })
  const answers = {
    // Connected, and published by the workflow only under the tag
    'https://registry.npmjs.org/@openagt%2fused': { 'dist-tags': { latest: '0.0.0-create-package', 'setup-trusted-publishing': '0.0.0-setup-trusted-publishing' }, versions: { '0.0.0-create-package': {}, '0.0.0-setup-trusted-publishing': byWorkflow('release') } },
    'https://registry.npmjs.org/@openagt%2freleased': { 'dist-tags': { latest: '0.69.1' }, versions: { '0.69.1': byWorkflow('release') } },
    'https://registry.npmjs.org/@openagt%2fnew': { 'dist-tags': { latest: '0.0.0-create-package' }, versions: { '0.0.0-create-package': {} } },
    'https://registry.npmjs.org/@openagt%2fother': { 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': byWorkflow('ci') } },
    'https://x/release': provenance('.github/workflows/release.yml'),
    'https://x/ci': provenance('.github/workflows/ci.yml'),
  }
  t.mock.method(globalThis, 'fetch', async url => Response.json(answers[url]))
  const published = []
  const publish = dir => void published.push(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')))

  await connect(['@openagt/used', '@openagt/released', '@openagt/new', '@openagt/other'], repo, { log: () => {}, publish })
  assert.deepEqual(published.map(({ name, version }) => `${name}@${version}`), ['@openagt/new@0.0.0-setup-trusted-publishing', '@openagt/other@0.0.0-setup-trusted-publishing'])
  // npm checks that the provenance's repository is the one the package names
  assert.equal(published[0].repository.url, `git+https://github.com/${repo}.git`)
  assert.equal(await publishedByRelease(answers['https://registry.npmjs.org/@openagt%2fused'], repo), true)
  assert.equal(await publishedByRelease(null, repo), false)
})

test('npm trust list\'s output is read, one object per trusted publisher', () => {
  assert.deepEqual(parseTrustList(''), [])
  assert.deepEqual(parseTrustList('{"id":"a","file":"x}.yml"}\n{"id":"b","repository":"o/r"}\n'), [
    { id: 'a', file: 'x}.yml' },
    { id: 'b', repository: 'o/r' },
  ])
  assert.equal(parseTrustList('npm error code EOTP'), null)
  assert.equal(parseTrustList('{"id":"a"'), null)
})

test('npm trust is there from npm 11.15.0 on', () => {
  assert.equal(hasTrust('11.15.0\n'), true)
  assert.equal(hasTrust('11.21.3'), true)
  assert.equal(hasTrust('12.0.0'), true)
  assert.equal(hasTrust('11.14.9'), false)
  assert.equal(hasTrust('10.9.2'), false)
  assert.equal(hasTrust('garbage'), false)
})

test('what npm lists a few minutes after publishing it is waited for, then what it still does not list is said', async () => {
  let clock = 0
  const sleep = async ms => {
    clock += ms
  }
  const now = () => clock
  // npm lists a after 2 minutes, b after 6, c never
  const listedAt = { a: 2 * 60_000, b: 6 * 60_000, c: Infinity }
  const asked = []
  const check = async name => {
    asked.push(name)
    return clock >= listedAt[name]
  }
  const left = await waitUntil(['a', 'b', 'c'], check, { timeoutMs: 10 * 60_000, everyMs: 15_000, sleep, now })
  assert.deepEqual(left, ['c'])
  assert.ok(clock <= 10 * 60_000 && clock > 9 * 60_000)
  // Once listed, a package is not asked for again
  assert.equal(asked.filter(name => name === 'a').length, 2 * 4 + 1)

  clock = 0
  assert.deepEqual(await waitUntil(['a'], async () => true, { sleep, now }), [])
  assert.equal(clock, 0)
})

test('release:init waits until npm lists the placeholder itself, not only the version npm gives a new package', async t => {
  let clock = 0
  const minute = 60_000
  const versions = () => ({ '0.0.0-stage': {}, ...(clock >= 4 * minute && { '0.0.0-create-package': {} }) })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ versions: versions() }))
  const options = { sleep: async ms => void (clock += ms), now: () => clock }

  assert.deepEqual(await waitForPlaceholders([{ name: '@openagt/new' }], options), [])
  assert.equal(clock, 4 * minute)
})

test('release:init waits until npm shows the first version of the packages it connected, and stops when their job fails', async () => {
  const minutes = count => count * 60_000
  /** A job that ends at `endsAt`, and packages published at `publishedAt`: what is left, and when the wait ended. */
  const wait = async ({ publishedAt, endsAt, fails = false }) => {
    let clock = 0
    const left = await waitForConnections(Object.keys(publishedAt), {
      published: async name => clock >= publishedAt[name],
      jobEnded: () => {
        if (clock < endsAt) return false
        if (fails) throw new Error('The job failed')
        return true
      },
      sleep: async ms => void (clock += ms),
      now: () => clock,
    })
    return { left, clock }
  }

  // The job goes on
  assert.deepEqual(await wait({ publishedAt: { a: minutes(2), b: minutes(3) }, endsAt: minutes(15) }), { left: [], clock: minutes(3) })
  // It waits longer than npm may take to list a version while the job goes on, such as for a runner
  assert.deepEqual(await wait({ publishedAt: { a: minutes(25) }, endsAt: minutes(30) }), { left: [], clock: minutes(25) })
  // npm shows the package after the job ended
  assert.deepEqual(await wait({ publishedAt: { a: minutes(18) }, endsAt: minutes(15) }), { left: [], clock: minutes(18) })

  const never = await wait({ publishedAt: { a: minutes(2), b: Infinity }, endsAt: minutes(15) })
  assert.deepEqual(never.left, ['b'])
  assert.ok(never.clock > minutes(24) && never.clock <= minutes(26))

  await assert.rejects(wait({ publishedAt: { a: Infinity }, endsAt: minutes(5), fails: true }), /The job failed/)
  // Published before the job failed: the connection is in use
  assert.deepEqual((await wait({ publishedAt: { a: minutes(2) }, endsAt: minutes(5), fails: true })).left, [])
})

test('a request to npm that fails counts as not listed yet, and the log says why', async t => {
  const logged = []
  const ask = answer => {
    t.mock.method(globalThis, 'fetch', answer)
    return listed('@openagt/plugins', '0.69.40', { log: line => logged.push(line) })
  }
  const closed = new Error('other side closed')

  assert.equal(await ask(async () => { throw new TypeError('fetch failed', { cause: closed }) }), false)
  // The connection drops while the answer is read
  assert.equal(await ask(async () => new Response(new ReadableStream({ start: body => body.error(new TypeError('terminated', { cause: closed })) }))), false)
  assert.deepEqual(logged, [
    'Asking npm for @openagt/plugins failed: fetch failed (other side closed)',
    'Asking npm for @openagt/plugins failed: terminated (other side closed)',
  ])

  assert.equal(await ask(async () => new Response('', { status: 503 })), false)
  assert.equal(await ask(async () => Response.json({ versions: { '0.69.39': {} } })), false)
  assert.equal(await ask(async () => Response.json({ versions: { '0.69.40': {} } })), true)
  assert.equal(logged.length, 2)
})

test('npm runs without what pnpm run adds to the environment, with which it would tell the registry it is pnpm', () => {
  const env = npmEnv({
    PATH: '/bin',
    HOME: '/home/x',
    NPM_CONFIG_USERCONFIG: '/home/x/.npmrc',
    npm_config_user_agent: 'pnpm/12.25.1 npm/? node/? linux x64',
    npm_config_node_gyp: '/x/node-gyp',
    npm_lifecycle_event: 'release:init',
    npm_execpath: '/x/pnpm',
    npm_package_json: '/x/package.json',
  })
  assert.deepEqual(env, { PATH: '/bin', HOME: '/home/x', NPM_CONFIG_USERCONFIG: '/home/x/.npmrc' })
})
