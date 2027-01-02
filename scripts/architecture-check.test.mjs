import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { architectureAt, architectureChange, asksToValidate, changeText, needsNone, unvalidated, validatedCommit, validationReply, validationRequest } from './architecture-check.mjs'

const NOTHING = { hooks: [], exports: [], commands: [], dependencies: [] }

const START = `
import type { Reason } from './reason.js'
/** What starting gives. */
export interface Started {
  /** Its name. */
  name: string
  why: Reason
}
export interface Unseen { a: string }
const greeting = 'hello'
export function start(name: string): Started {
  return { name: greeting + name, why: { text: '' } }
}
`
const REASON = 'export interface Reason {\n  text: string\n}\n'
const PLUGIN = `
import type { Reason } from './reason.js'
export interface QueuePlugin {
  queue: { added?(reason: Reason): void }
}
`
const CLI = "const USAGE = `usage: queue <command>\n\n${helpRows([\n  ['(no command)', 'all'],\n  ['add <text> [--first]', 'one more'],\n  ['--full', 'whole'],\n])}`\n"
const entry = name => ({ types: `./dist/${name}.d.ts`, default: `./dist/${name}.js` })
const manifest = (name, more = {}) => JSON.stringify({ name: `@openagt/${name}`, ...more })
const QUEUE = { bin: { queue: 'bin/queue' }, exports: { '.': entry('index'), './plugin': entry('plugin'), './server': './dist/server.js' } }

/** Runs `body` with a project of a few packages, on main, and what commits to it: `commit(files)` gives the commit. */
async function inProject(body) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'architecture-test-')))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const commit = files => {
    for (const [file, text] of Object.entries(files)) {
      const path = join(root, 'packages', file)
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
      'queue/package.json': manifest('queue', QUEUE),
      'queue/src/index.ts': "export { start, type Started } from './start.js'\n",
      'queue/src/start.ts': START,
      'queue/src/reason.ts': REASON,
      'queue/src/plugin.ts': PLUGIN,
      'queue/src/server.ts': 'export const add = (text: string): string => text\n',
      'queue/src/cli.ts': CLI,
      'logs/package.json': manifest('logs', { dependencies: { '@openagt/queue': 'workspace:*' } }),
    })
    git('switch', '-q', '-c', 'work')
    await body({ git, commit, change: ref => architectureChange(root, 'main', ref) })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('what a package does inside, its comments, its texts, its server part, and a type no entry gives are no change', () =>
  inProject(async ({ commit, change }) => {
    const head = commit({
      'queue/src/start.ts': START.replace("'hello'", "'good morning'").replace('Its name.', 'The name it has.').replace('a: string', 'b: number'),
      'queue/src/server.ts': 'export const add = (text: string, first: boolean): string => text + String(first)\n',
      'queue/src/inside.ts': 'export const inside: number = 1\n',
      // The type is the same, declared in another file
      'queue/src/reason.ts': "export type { Reason } from './why.js'\n",
      'queue/src/why.ts': REASON,
    })
    assert.deepEqual(await change(head), NOTHING)
  }))

test('a change to what an export takes or gives is found, said with the declaration it is in', () =>
  inProject(async ({ commit, change }) => {
    const found = await change(commit({ 'queue/src/start.ts': START.replace('name: string\n', 'name: string\n  by?: string\n').replace('start(name: string)', 'start(name: number)') }))
    assert.deepEqual(found, {
      ...NOTHING,
      exports: ['- @openagt/queue › function start(name: string): Started;', '+ @openagt/queue › function start(name: number): Started;', '+ @openagt/queue › interface Started { › by?: string;'],
    })
    assert.match(changeText(found), /^Changes to what packages export[^]*\n {4}\+ @openagt\/queue › interface Started/)
  }))

test('a change to a plugin hook, and to a type one uses, is listed apart; so are the places a package adds to the dashboard', () =>
  inProject(async ({ commit, change }) => {
    const hook = commit({ 'queue/src/plugin.ts': PLUGIN.replace('added?', 'taken?(): void; added?'), 'queue/src/reason.ts': REASON.replace('text: string', 'text: string\n  at: number') })
    assert.deepEqual(await change(hook), { ...NOTHING, hooks: ['+ @openagt/queue › interface QueuePlugin { › queue: { › taken?(): void;', '+ @openagt/queue › interface Reason { › at: number;'] })
    const places = commit({
      'queue/src/plugin.ts': `import './places.js'\n${PLUGIN}`,
      'queue/src/reason.ts': REASON,
      'queue/src/places.ts': "export {}\ndeclare module '@openagt/ui/module' {\n  interface ViewPlaces {\n    'queue.row': string\n  }\n}\n",
    })
    const { hooks, exports } = await change(places)
    assert.deepEqual([hooks.at(-1), exports], ["+ @openagt/queue › declare module '@openagt/ui/module' { › interface ViewPlaces { › 'queue.row': string;", []])
  }))

test('a name given anew, and a new entry, are changes; a removed export is one too', () =>
  inProject(async ({ commit, change }) => {
    const named = commit({ 'queue/src/index.ts': "export { start } from './start.js'\nexport * from './more.js'\n", 'queue/src/more.ts': 'export const more = 1\n' })
    assert.deepEqual((await change(named)).exports, ['- @openagt/queue › "." › type Started', '+ @openagt/queue › "." › more', '+ @openagt/queue › const more: number;'])
    const added = commit({
      'queue/src/index.ts': "export { start, type Started } from './start.js'\n",
      'queue/package.json': manifest('queue', { ...QUEUE, exports: { ...QUEUE.exports, './more': entry('more'), './more.css': './more.css' } }),
    })
    assert.deepEqual((await change(added)).exports, ['+ @openagt/queue › "./more" › more', '+ @openagt/queue › "./more.css"', '+ @openagt/queue › const more: number;'])
  }))

test('a command that comes, goes or gets another name is a change; its arguments are not', () =>
  inProject(async ({ commit, change }) => {
    assert.deepEqual(await change(commit({ 'queue/src/cli.ts': CLI.replace('[--first]', '[--last] [--by <name>]') })), NOTHING)
    assert.deepEqual(await change(commit({ 'queue/src/cli.ts': CLI.replace("['add ", "['put ") })), { ...NOTHING, commands: ['- queue add', '+ queue put'] })
  }))

test("the repository's own commands are found in their help, every program's", async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const { commands } = await architectureAt(root, 'HEAD')
  for (const command of ['branches push', 'github-auto-reply owed done', 'openagent vm on', 'discord send', 'queue add']) assert.ok(commands.includes(command), command)
  const bins = execFileSync('git', ['ls-files', 'packages/*/bin/*'], { cwd: root, encoding: 'utf8' }).trim().split('\n').map(file => file.split('/').at(-1))
  assert.deepEqual(bins.filter(bin => !commands.some(command => command.startsWith(`${bin} `))), [])
})

test('a dependency that comes, in any field, under another name or on a util-* package, and one that goes are listed; one that goes alone needs no validation', () =>
  inProject(async ({ commit, change }) => {
    const added = await change(commit({ 'logs/package.json': manifest('logs', { peerDependencies: { '@openagt/ask': 'workspace:*' }, dependencies: { tasks: 'workspace:@openagt/team@*', '@openagt/util-chrome': 'workspace:*', vue: '^3.0.0' } }) }))
    assert.deepEqual(added, { ...NOTHING, dependencies: ['- @openagt/logs -> @openagt/queue', '+ @openagt/logs -> @openagt/ask', '+ @openagt/logs -> @openagt/team', '+ @openagt/logs -> @openagt/util-chrome'] })
    assert.equal(needsNone(added), false)
    const removed = await change(commit({ 'logs/package.json': manifest('logs') }))
    assert.deepEqual(removed, { ...NOTHING, dependencies: ['- @openagt/logs -> @openagt/queue'] })
    assert.equal(needsNone(removed), true)
    assert.match(changeText(removed), /- @openagt\/logs -> @openagt\/queue$/)
  }))

test("a dependency on @openagt/plugins, a dev one, and the distribution's are no change", () =>
  inProject(async ({ commit, change }) => {
    const head = commit({
      'logs/package.json': manifest('logs', { dependencies: { '@openagt/queue': 'workspace:*', '@openagt/plugins': 'workspace:*' }, devDependencies: { '@openagt/ask': 'workspace:*' } }),
      'dashboard/package.json': manifest('dashboard', { dependencies: { '@openagt/logs': 'workspace:*' } }),
    })
    assert.deepEqual(await change(head), NOTHING)
  }))

test('a validation holds through pushes that change nothing more, main merged in with its own changes included, and ends with one that does', () =>
  inProject(async ({ git, commit, change }) => {
    const validated = await change(commit({ 'queue/src/start.ts': START.replace('name: string\n', 'name: string\n  by?: string\n'), 'logs/package.json': manifest('logs', { dependencies: { '@openagt/ask': 'workspace:*' } }) }))
    const waits = async head => unvalidated(await change(head), validated)
    assert.deepEqual(unvalidated(validated, null), validated)

    git('switch', '-q', 'main')
    commit({ 'queue/src/reason.ts': REASON.replace('text: string', 'text: string\n  at: number') })
    git('switch', '-q', 'work')
    git('merge', '-q', '-m', 'main', 'main')
    assert.deepEqual(await waits(git('rev-parse', 'HEAD')), NOTHING)

    const more = await waits(commit({ 'logs/package.json': manifest('logs', { dependencies: { '@openagt/team': 'workspace:*' } }) }))
    assert.deepEqual(more, { ...NOTHING, dependencies: ['+ @openagt/logs -> @openagt/team'] })
  }))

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

test('a red check lists the changes first, and ends with what it asks the agent: the end of a failed log is what an agent reads', () => {
  const waiting = { ...NOTHING, exports: Array.from({ length: 200 }, (_, i) => `+ @openagt/queue › const name${i}: string;`) }
  const request = { waiting, validated: null, reviewer: 'someone', repository: 'o/r', number: '5' }
  const lines = validationRequest(request).split('\n')
  assert.equal(lines[0], '@someone must `/validate` the change to the architecture listed below.')
  assert.equal(lines.at(-3), '    + @openagt/queue › const name199: string;')
  assert.match(lines.at(-1), /^Ping @someone and explain why the changes listed above are needed\. .*\/o\/r\/pull\/5\/files#diff-/)
  assert.match(validationRequest({ ...request, validated: 'abc' }), /^@someone must .* listed below, which is new since the last validation, at abc\.\n/)
})
