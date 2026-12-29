import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { forbiddenAt, forbiddenText } from './architecture-check.mjs'

const manifest = (name, more = {}) => JSON.stringify({ name, ...more })

/** Runs `body` with a project of three packages, and what commits to it: `commit(files)` gives the commit. */
function inProject(body) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'architecture-test-')))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const commit = files => {
    for (const [file, text] of Object.entries(files)) {
      const path = join(root, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text)
    }
    git('add', '-A')
    git('commit', '-q', '-m', 'a commit')
    return git('rev-parse', 'HEAD')
  }
  try {
    git('init', '-q', '-b', 'main')
    commit({
      'packages/hooks/package.json': manifest('@openagt/hooks'),
      'packages/queue/package.json': manifest('@openagt/queue', { dependencies: { '@openagt/hooks': 'workspace:*' } }),
      'packages/logs/package.json': manifest('@openagt/logs', { exports: { './module': './dist/module.js' }, dependencies: { '@openagt/queue': 'workspace:*' } }),
    })
    body({ commit, forbidden: ref => forbiddenAt(root, ref) })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('any other package may be a module, depend on an @openagt package, and on a util-* one', () => {
  inProject(({ commit, forbidden }) => {
    const head = commit({
      'packages/util-chrome/package.json': manifest('@openagt/util-chrome', { exports: { '.': './dist/index.js' } }),
      'packages/queue/package.json': manifest('@openagt/queue', { dependencies: { '@openagt/hooks': 'workspace:*', '@openagt/util-chrome': 'workspace:*' } }),
    })
    assert.deepEqual(forbidden(head), [])
  })
})

test("a commit's util-* package that is a module, or depends on an @openagt package but another util-*, @openagt/hooks too, breaks the state of every commit until it is fixed", () => {
  inProject(({ commit, forbidden }) => {
    const module = commit({ 'packages/util-chrome/package.json': manifest('@openagt/util-chrome', { exports: { '.': './dist/index.js', './module': './dist/module.js', './dashboard': './dist/dashboard.js' } }) })
    assert.deepEqual(forbidden(module), ['@openagt/util-chrome is a module: it has a ./dashboard entry', '@openagt/util-chrome is a module: it has a ./module entry'])
    // In any field but the dev one, and under another name
    const imports = commit({
      'packages/util-chrome/package.json': manifest('@openagt/util-chrome', {
        dependencies: { '@openagt/hooks': 'workspace:*', tasks: 'workspace:@openagt/queue@*', paths: 'workspace:@openagt/util-paths@*' },
        peerDependencies: { '@openagt/logs': 'workspace:*' },
        devDependencies: { '@openagt/ask': 'workspace:*' },
      }),
      'packages/util-paths/package.json': manifest('@openagt/util-paths'),
    })
    assert.deepEqual(forbidden(imports), ['@openagt/util-chrome -> @openagt/hooks', '@openagt/util-chrome -> @openagt/logs', '@openagt/util-chrome -> @openagt/queue'])
    // A later commit that leaves it as it is still shows it: the state is checked, not what changed
    const later = commit({ 'README.md': 'An unrelated push\n' })
    assert.deepEqual(forbidden(later), forbidden(imports))
    assert.match(forbiddenText(forbidden(later)), /^Forbidden: .*\n\n {4}@openagt\/util-chrome -> @openagt\/hooks\n[^]*\n\nChange it so that/)
    const fixed = commit({ 'packages/util-chrome/package.json': manifest('@openagt/util-chrome', { dependencies: { paths: 'workspace:@openagt/util-paths@*' } }) })
    assert.deepEqual(forbidden(fixed), [])
    assert.match(forbiddenText([]), /^Every `util-\*` package is no module/)
  })
})
