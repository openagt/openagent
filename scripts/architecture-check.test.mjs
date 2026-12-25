import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { architectureChange, asksToValidate, changeText, forbiddenText, moduleKind, moduleSource, packagesAt, unvalidated, validatedCommit, validationReply } from './architecture-check.mjs'

const NOTHING = { api: [], dependencies: [] }

const INDEX = `export { start, type Started } from './start.js'\n`
const START = `
/** What starting gives. */
export interface Started {
  /** Its name. */
  name: string
  at: number
}
const greeting = 'hello'
export function start(name: string): Started {
  return { name: greeting + name, at: 1 }
}
`
const manifest = (name, more = {}) => JSON.stringify({ name, ...more })
/** The files of a package that is a module: a plugin with `plugin`, what its source says of it. */
const moduleFiles = (name, { plugin, ...more } = {}) => ({
  [`packages/${name}/package.json`]: manifest(`@openagt/${name}`, { exports: { './module': { types: './dist/module.d.ts', default: './dist/module.js' } }, ...more }),
  [`packages/${name}/src/module.ts`]: `export default defineModule({\n  name: '${name}',\n${plugin ? `  plugin: ${plugin},\n` : ''}  hooks: {},\n})\n`,
})
const HOOKS_MANIFEST = { exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } } }

/** Runs `body` with a project of a hooks package and two others, on main, and what commits to it: `commit(files)` gives the commit. */
function inProject(body) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'architecture-test-')))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const commit = files => {
    for (const [file, text] of Object.entries(files)) {
      const path = join(root, file)
      if (text === null) rmSync(path)
      else {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, text)
      }
    }
    git('add', '-A')
    git('commit', '-q', '--allow-empty', '-m', 'a commit')
    return git('rev-parse', 'HEAD')
  }
  try {
    git('init', '-q', '-b', 'main')
    commit({
      'package.json': manifest('openagent', { dependencies: { '@openagt/queue': 'workspace:*' } }),
      'packages/hooks/package.json': manifest('@openagt/hooks', HOOKS_MANIFEST),
      'packages/hooks/src/index.ts': INDEX,
      'packages/hooks/src/start.ts': START,
      'packages/queue/package.json': manifest('@openagt/queue', { dependencies: { '@openagt/hooks': 'workspace:*' } }),
      'packages/logs/package.json': manifest('@openagt/logs', { dependencies: { react: '^19.0.0' } }),
    })
    git('switch', '-q', '-c', 'work')
    body({ git, commit, change: ref => architectureChange(root, 'main', ref), forbidden: ref => packagesAt(root, ref).forbidden })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('what the Hooks API does inside, its comments, its tests and the files it does not give are no change of it', () => {
  inProject(({ commit, change }) => {
    const head = commit({
      'packages/hooks/src/start.ts': START.replace("'hello'", "'good morning'").replace('Its name.', 'The name it has.'),
      'packages/hooks/src/start.test.ts': 'export const tested: number = 1\n',
      'packages/hooks/src/inside.ts': 'export const inside: number = 1\n',
    })
    assert.deepEqual(change(head), NOTHING)
  })
})

test('a change to a public type is found, said with the declaration it is in', () => {
  inProject(({ commit, change }) => {
    const head = commit({ 'packages/hooks/src/start.ts': START.replace('at: number', 'at: number\n  by?: string') })
    assert.deepEqual(change(head), { api: ['+ start.d.ts › export interface Started { › by?: string;'], dependencies: [] })
    assert.match(changeText(change(head)), /Changes to the Hooks API[^]*by\?: string;/)
  })
})

test('a name the Hooks API gives anew, and a new entry of its package, are changes of it', () => {
  inProject(({ commit, change }) => {
    const named = commit({ 'packages/hooks/src/index.ts': `${INDEX}export { more } from './more.js'\n`, 'packages/hooks/src/more.ts': 'export const more = 1\n' })
    assert.deepEqual(change(named).api, ["+ index.d.ts › export { more } from './more.js';", '+ more.d.ts › export declare const more = 1;'])
    const entry = commit({
      'packages/hooks/src/index.ts': INDEX,
      'packages/hooks/package.json': manifest('@openagt/hooks', { exports: { ...HOOKS_MANIFEST.exports, './more': { types: './dist/more.d.ts', default: './dist/more.js' } } }),
    })
    assert.deepEqual(change(entry).api, ['+ package.json › "./more": ./dist/more.d.ts', '+ more.d.ts › export declare const more = 1;'])
  })
})

test("a package's new dependency on an @openagt package is found, in any field but the dev one, under another name, and a new package's; one removed, or on another package, is not", () => {
  inProject(({ commit, change }) => {
    const added = commit({
      'packages/logs/package.json': manifest('@openagt/logs', { peerDependencies: { '@openagt/ask': 'workspace:*' }, dependencies: { tasks: 'workspace:@openagt/queue@*', vue: '^3.0.0' } }),
      'packages/new/package.json': manifest('@openagt/new', { optionalDependencies: { '@openagt/logs': 'workspace:*' } }),
    })
    assert.deepEqual(change(added), { api: [], dependencies: ['@openagt/logs -> @openagt/ask', '@openagt/logs -> @openagt/queue', '@openagt/new -> @openagt/logs'] })
    const removed = commit({
      'package.json': manifest('openagent'),
      'packages/queue/package.json': manifest('@openagt/queue'),
      'packages/logs/package.json': manifest('@openagt/logs'),
      'packages/new/package.json': null,
    })
    assert.deepEqual(change(removed), NOTHING)
  })
})

test('a dependency on @openagt/hooks is no change, of a new package or an old one; another package under its name is', () => {
  inProject(({ commit, change }) => {
    const plugin = commit({
      'packages/logs/package.json': manifest('@openagt/logs', { peerDependencies: { '@openagt/hooks': 'workspace:*' } }),
      'packages/new/package.json': manifest('@openagt/new', { dependencies: { '@openagt/hooks': 'workspace:*', api: 'workspace:@openagt/hooks@*' } }),
    })
    assert.deepEqual(change(plugin), NOTHING)
    const renamed = commit({ 'packages/new/package.json': manifest('@openagt/new', { dependencies: { '@openagt/hooks': 'workspace:@openagt/queue@*' } }) })
    assert.deepEqual(change(renamed), { api: [], dependencies: ['@openagt/new -> @openagt/queue'] })
  })
})

test('a dev dependency is no change; the same one made a regular dependency is', () => {
  inProject(({ commit, change }) => {
    const dev = commit({ 'packages/logs/package.json': manifest('@openagt/logs', { devDependencies: { '@openagt/queue': 'workspace:*' } }) })
    assert.deepEqual(change(dev), NOTHING)
    const regular = commit({ 'packages/logs/package.json': manifest('@openagt/logs', { dependencies: { '@openagt/queue': 'workspace:*' } }) })
    assert.deepEqual(change(regular), { api: [], dependencies: ['@openagt/logs -> @openagt/queue'] })
  })
})

test('a dependency of @openagt/dashboard is no change; one on it is', () => {
  inProject(({ commit, change }) => {
    const shipped = commit({ 'packages/dashboard/package.json': manifest('@openagt/dashboard', { dependencies: { '@openagt/logs': 'workspace:*', '@openagt/queue': 'workspace:*' } }) })
    assert.deepEqual(change(shipped), NOTHING)
    const on = commit({ 'packages/logs/package.json': manifest('@openagt/logs', { dependencies: { '@openagt/dashboard': 'workspace:*' } }) })
    assert.deepEqual(change(on), { api: [], dependencies: ['@openagt/logs -> @openagt/dashboard'] })
  })
})

test('a dependency on a util-* package is no change, under another name too', () => {
  inProject(({ commit, change }) => {
    const util = commit({
      'packages/util-chrome/package.json': manifest('@openagt/util-chrome', { exports: { '.': './dist/index.js' } }),
      'packages/logs/package.json': manifest('@openagt/logs', { dependencies: { '@openagt/util-chrome': 'workspace:*' } }),
      'packages/queue/package.json': manifest('@openagt/queue', { dependencies: { chrome: 'workspace:@openagt/util-chrome@*' } }),
    })
    assert.deepEqual(change(util), NOTHING)
  })
})

test("a commit's util-* package that is a module, or depends on an @openagt package but another util-*, @openagt/hooks too, breaks the state of every commit until it is fixed; it is no change to validate", () => {
  inProject(({ commit, change, forbidden }) => {
    const module = commit({ 'packages/util-chrome/package.json': manifest('@openagt/util-chrome', { exports: { '.': './dist/index.js', './module': './dist/module.js', './dashboard': './dist/dashboard.js' } }) })
    assert.deepEqual(forbidden(module), ['@openagt/util-chrome is a module: it has a ./dashboard entry', '@openagt/util-chrome is a module: it has a ./module entry'])
    const imports = commit({
      'packages/util-chrome/package.json': manifest('@openagt/util-chrome', { dependencies: { '@openagt/hooks': 'workspace:*', '@openagt/logs': 'workspace:*', paths: 'workspace:@openagt/util-paths@*' }, devDependencies: { '@openagt/queue': 'workspace:*' } }),
      'packages/util-paths/package.json': manifest('@openagt/util-paths'),
    })
    assert.deepEqual(forbidden(imports), ['@openagt/util-chrome -> @openagt/hooks', '@openagt/util-chrome -> @openagt/logs'])
    assert.deepEqual(change(imports), NOTHING)
    // A later commit that leaves it as it is still shows it: the state is checked, not what changed
    const later = commit({ 'README.md': 'An unrelated push\n' })
    assert.deepEqual(forbidden(later), forbidden(imports))
    assert.match(forbiddenText(forbidden(later)), /^Forbidden:\n\n {4}@openagt\/util-chrome -> @openagt\/hooks\n {4}@openagt\/util-chrome -> @openagt\/logs\n\n[^]*No `\/validate` allows it/)
    const fixed = commit({ 'packages/util-chrome/package.json': manifest('@openagt/util-chrome', { dependencies: { paths: 'workspace:@openagt/util-paths@*' } }) })
    assert.deepEqual(forbidden(fixed), [])
    assert.match(forbiddenText([]), /^No plugin depends on another/)
  })
})

test("a commit's dependency on a plugin is forbidden, a plugin's, a core module's, one under another name, and is no change to validate; @openagt/dashboard's and a dev one are not", () => {
  inProject(({ commit, change, forbidden }) => {
    const plugin = "{ scope: 'project', label: 'Tickets' }"
    const independent = commit({
      ...moduleFiles('tickets', { plugin }),
      ...moduleFiles('github'),
      ...moduleFiles('designs', { plugin, dependencies: { '@openagt/github': 'workspace:*' }, devDependencies: { '@openagt/tickets': 'workspace:*' } }),
      'packages/dashboard/package.json': manifest('@openagt/dashboard', { dependencies: { '@openagt/tickets': 'workspace:*', '@openagt/designs': 'workspace:*' } }),
    })
    assert.deepEqual(forbidden(independent), [])
    assert.deepEqual(change(independent).dependencies, ['@openagt/designs -> @openagt/github'])
    const dependent = commit({
      ...moduleFiles('github', { peerDependencies: { '@openagt/tickets': 'workspace:*' } }),
      ...moduleFiles('designs', { plugin, dependencies: { work: 'workspace:@openagt/tickets@*' } }),
    })
    assert.deepEqual(forbidden(dependent), ['@openagt/designs -> @openagt/tickets', '@openagt/github -> @openagt/tickets'])
    assert.deepEqual(change(dependent), NOTHING)
    // A core module made a plugin: what depended on it before is forbidden from then on
    const made = commit({ ...moduleFiles('tickets'), ...moduleFiles('github', { plugin }), ...moduleFiles('designs', { plugin, dependencies: { '@openagt/github': 'workspace:*' } }) })
    assert.deepEqual(forbidden(made), ['@openagt/designs -> @openagt/github'])
  })
})

test('a plugin that needs another is forbidden, but for GitHub replies, which needs Automations', () => {
  inProject(({ commit, forbidden }) => {
    const needs = (...names) => ({ plugin: `{ scope: 'project', needs: [${names.map(name => `'${name}'`).join(', ')}] }` })
    const head = commit({ ...moduleFiles('github-auto-reply', needs('scheduled-agents', 'tickets')), ...moduleFiles('designs', needs('scheduled-agents')) })
    assert.deepEqual(forbidden(head), ['@openagt/designs needs scheduled-agents', '@openagt/github-auto-reply needs tickets'])
  })
})

test('a module whose source does not say whether it is a plugin is forbidden, never taken for a core one', () => {
  inProject(({ commit, forbidden }) => {
    const files = moduleFiles('designs')
    const unread = /^@openagt\/designs does not say whether it is a plugin: packages\/designs\/src\/module\.ts has no /
    const other = forbidden(commit({ ...files, 'packages/designs/src/module.ts': "export default defineModule({ name: 'designs', ...rest, hooks: {} })\n" }))
    assert.equal(other.length, 1)
    assert.match(other[0], unread)
    const missing = forbidden(commit({ 'packages/designs/src/module.ts': null }))
    assert.equal(missing.length, 1)
    assert.match(missing[0], unread)
  })
})

test('each module of this repository is read as what it is once it runs (after `pnpm build`)', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const read = {}
  const run = {}
  for (const file of globSync(['packages/*/package.json', 'packages/agent-driver/*/package.json'], { cwd: root })) {
    const pkg = JSON.parse(readFileSync(join(root, file), 'utf8'))
    const source = moduleSource(file, pkg)
    if (source === undefined) continue
    read[pkg.name] = moduleKind(readFileSync(join(root, source), 'utf8'))
    const { plugin } = (await import(pathToFileURL(join(root, dirname(file), pkg.exports['./module'].default)).href)).default
    run[pkg.name] = { plugin: plugin !== undefined, needs: plugin?.needs ?? [] }
  }
  assert.deepEqual(read, run)
  assert.ok(Object.values(run).some(({ plugin }) => plugin) && Object.values(run).some(({ plugin }) => !plugin))
})

test('a validation holds through pushes that change neither, main merged in with its own changes included, and ends with one that does', () => {
  inProject(({ git, commit, change }) => {
    const withBy = START.replace('at: number', 'at: number\n  by?: string')
    const validated = commit({ 'packages/hooks/src/start.ts': withBy, 'packages/logs/package.json': manifest('@openagt/logs', { dependencies: { '@openagt/ask': 'workspace:*' } }) })
    const waits = head => unvalidated(change(head), change(validated))
    assert.deepEqual(unvalidated(change(validated), null), change(validated))
    assert.deepEqual(waits(validated), NOTHING)

    // Main changes the same file of the Hooks API, and the dependencies, meanwhile
    git('switch', '-q', 'main')
    commit({
      'packages/hooks/src/start.ts': START.replace('export interface Started {', 'export interface Stopped {\n  why: string\n}\nexport interface Started {'),
      'packages/hooks/src/index.ts': INDEX.replace('type Started', 'type Started, type Stopped'),
      'packages/queue/package.json': manifest('@openagt/queue', { dependencies: { '@openagt/hooks': 'workspace:*', '@openagt/logs': 'workspace:*' } }),
    })
    git('switch', '-q', 'work')
    git('merge', '-q', '-m', 'main', 'main')
    assert.deepEqual(waits(commit({ 'README.md': 'An unrelated push\n' })), NOTHING)

    // The dependency goes again, which is fine, and another comes
    const other = commit({ 'packages/logs/package.json': manifest('@openagt/logs', { dependencies: { '@openagt/queue': 'workspace:*' } }) })
    assert.deepEqual(waits(other), { api: [], dependencies: ['@openagt/logs -> @openagt/queue'] })

    // The same member, in another type than the validated one
    const moved = commit({ 'packages/hooks/src/start.ts': START.replace('export interface Started {', 'export interface Stopped {\n  why: string\n  by?: string\n}\nexport interface Started {') })
    assert.deepEqual(waits(moved).api, ['+ start.d.ts › export interface Stopped { › by?: string;'])
  })
})

test("the commit validated is the workflow's last answer's, and nobody else's", () => {
  const [first, last] = ['a'.repeat(40), 'b'.repeat(40)]
  const bot = { login: 'github-actions[bot]' }
  assert.equal(validatedCommit([{ user: { login: 'someone' }, body: validationReply(first) }, { user: null, body: validationReply(first) }, { user: bot, body: 'Deployed.' }]), null)
  assert.equal(validatedCommit([{ user: bot, body: validationReply(first) }, { user: bot, body: validationReply(last) }, { user: { login: 'someone' }, body: validationReply(first) }]), last)
})

test('a comment validates when its first line is /validate alone', () => {
  for (const body of ['/validate', '/validate ', '/validate\r\n', '/validate\n\nNice.']) assert.ok(asksToValidate(body), JSON.stringify(body))
  for (const body of ['/validated', '/validate once the name is changed', 'I will /validate', '> /validate']) assert.ok(!asksToValidate(body), JSON.stringify(body))
})
