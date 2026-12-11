import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { changedSince, isReleaseWorkflow, nextVersion, publicPackages, publishOrder, repositoryOf, setVersions } from './release.mjs'
import { hasTrust, isReleaseTrust, parseTrustList } from './release-init.mjs'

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
    ui: { name: '@openagt/ui', version: '0.1.0', dependencies: { '@openagt/hooks': 'workspace:*' } },
    hooks: { name: '@openagt/hooks', version: '0.1.0' },
    website: { name: '__private__website', private: true, dependencies: { '@openagt/ui': 'workspace:*' } },
  })
  try {
    const packages = publicPackages(root)
    assert.deepEqual(packages.map(pkg => pkg.name).sort(), ['@openagt/dashboard', '@openagt/hooks', '@openagt/ui'])
    assert.deepEqual(packages.find(pkg => pkg.name === '@openagt/dashboard').deps, ['@openagt/ui'])
    assert.deepEqual(publishOrder(packages).map(pkg => pkg.name), ['@openagt/hooks', '@openagt/ui', '@openagt/dashboard'])
    assert.equal(repositoryOf(packages), 'openagt/openagent')

    setVersions(packages, '0.69.1')
    for (const folder of ['dashboard', 'ui', 'hooks']) {
      const text = readFileSync(join(root, 'packages', folder, 'package.json'), 'utf8')
      assert.equal(JSON.parse(text).version, '0.69.1')
      assert.ok(text.endsWith('}\n'))
    }
    assert.equal(JSON.parse(readFileSync(join(root, 'packages', 'website', 'package.json'), 'utf8')).version, undefined)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('packages depending on each other in a cycle are refused', () => {
  const a = { name: 'a', deps: ['b'] }
  const b = { name: 'b', deps: ['a'] }
  assert.throws(() => publishOrder([a, b]), /cycle/)
})

test('a release follows a change of what it reaches, not one of the workflows or the scripts', () => {
  const root = workspace({ hooks: { name: '@openagt/hooks', version: '0.1.0' } })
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

test('only this repository\'s release workflow counts as the one npm trusts', () => {
  const ours = { repository: 'https://github.com/openagt/openagent', path: '.github/workflows/release.yml' }
  assert.equal(isReleaseWorkflow(ours, 'openagt/openagent'), true)
  assert.equal(isReleaseWorkflow({ ...ours, repository: 'https://github.com/OpenAgt/OpenAgent' }, 'openagt/openagent'), true)
  assert.equal(isReleaseWorkflow({ ...ours, path: '.github/workflows/ci.yml' }, 'openagt/openagent'), false)
  assert.equal(isReleaseWorkflow({ ...ours, repository: 'https://github.com/someone/openagent' }, 'openagt/openagent'), false)
  assert.equal(isReleaseWorkflow(null, 'openagt/openagent'), false)

  assert.equal(isReleaseTrust({ type: 'github', repository: 'openagt/openagent', file: 'release.yml' }, 'openagt/openagent'), true)
  assert.equal(isReleaseTrust({ type: 'github', repository: 'openagt/openagent', file: 'release.yml', environment: 'npm' }, 'openagt/openagent'), false)
  assert.equal(isReleaseTrust({ type: 'github', repository: 'openagt/openagent', file: 'publish.yml' }, 'openagt/openagent'), false)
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
