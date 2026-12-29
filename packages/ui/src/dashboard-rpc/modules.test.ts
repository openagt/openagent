import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectId } from '../project-id.js'
import { sessionsHome } from '@openagt/local-data'
import { SESSIONS_ID } from '../project-address.js'
import { listTestProject } from '../test-projects.js'
import { onModules, runComputerCommand, runModuleCommand } from './modules.js'
import { callModule } from './module-calls.js'

import { provideTestContext } from './test-context.js'
import { forgetKept } from '../dashboard/kept-reads.js'
import { installPackages, pagePackage, withDistribution, type TestPackage } from '../test-distribution.js'
import { distributionHooks, projectRefAt } from '../distribution-hooks.js'

// The host's capabilities, wired as the daemon wires them (D3); a test that needs other ones wires its own.
provideTestContext()
// On a busy computer a slow read is answered by the last one: the test's before.
beforeEach(() => forgetKept())

/** A project folder. */
async function project(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
}

/** Switch the plugin `name` on in the project at `dir`, as Settings › Plugins does. */
async function switchOn(dir: string, name: string): Promise<void> {
  await (await distributionHooks()).setEnabled(name, true, await projectRefAt(projectId(dir), dir))
}

/**
 * A package of this computer's with a server part, `usage` a read and `recheck` an act, and two
 * commands: `keep` answers what it is handed on standard input, `list` its arguments.
 */
const ACCOUNTS: TestPackage = {
  manifest: { type: 'module', exports: { './dashboard': './dist/dashboard.js', './server': './server.js' }, bin: { keep: 'bin/keep', list: 'bin/list' } },
  files: {
    'dist/dashboard.js': 'export default {}\n',
    'server.js': `import { act, read } from ${JSON.stringify(import.meta.resolve('@openagt/hooks/rpc'))}\nexport const usage = read(async () => 1)\nexport const recheck = act(async () => 2)\n`,
    'bin/keep': "import { text } from 'node:stream/consumers'\nconsole.log(JSON.stringify(await text(process.stdin)))\n",
    'bin/list': 'console.log(JSON.stringify(process.argv.slice(2)))\n',
  },
}

/** The modules listed, each URL without its file's version, once every one is seen to carry one, and without the reads of its server part, which {@link readsListed} says. */
async function listed(): Promise<Omit<Awaited<ReturnType<typeof onModules>>[number], 'reads'>[]> {
  const modules = await onModules()
  for (const module of modules) assert.match(module.url, /\.js\?v=[0-9a-z]+-[0-9a-z]+$/, `${module.package} is listed with its file's version, so a browser keeps it`)
  return modules.map(({ reads: _reads, ...module }) => ({ ...module, url: module.url.replace(/\?v=.*$/, '') }))
}

/** The functions of each listed module's server part that only read, by package. */
async function readsListed(): Promise<Record<string, string[]>> {
  return Object.fromEntries((await onModules()).map(module => [module.package, module.reads]))
}

test('the dashboard\'s modules are every registered project\'s, one per package, and a module runs only its own package\'s commands', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-modules-rpc-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  try {
    await mkdir(process.env.XDG_CONFIG_HOME, { recursive: true })
    await installPackages(dir, {
      accounts: ACCOUNTS,
      tips: pagePackage('tips', { plugin: { scope: 'person' } }),
      logs: pagePackage('logs', { bins: ['logs'] }),
      queue: pagePackage('queue', { plugin: { scope: 'project' }, bins: ['queue'] }),
      plain: { manifest: { bin: { plain: 'bin/plain' } }, files: { 'bin/plain': 'console.log("1")' } },
    })
    const a = join(dir, 'a')
    const b = join(dir, 'b')
    await project(a)
    await project(b)
    await listTestProject(a, '2026-09-19T00:00:00.000Z')
    await listTestProject(b, '2026-09-19T00:00:01.000Z')

    await withDistribution(dir, ['logs', { package: 'tips', for: 'computer', on: true }, 'plain', 'queue', { package: 'accounts', for: 'computer' }], async () => {
      await switchOn(b, 'queue')
      // The computer's modules come first, and are no project's. Then the ones every project has, from the first, which the sessions with no project have too; then queue, which only the project it is on in has.
      assert.deepEqual(await listed(), [
        { package: 'accounts', url: '/_computer-modules/accounts/dashboard.js', projects: [], computer: true },
        { package: 'tips', url: '/_computer-modules/tips/dashboard.js', projects: [], computer: true },
        { package: 'logs', url: `/_modules/${projectId(a)}/logs/dashboard.js`, projects: [projectId(a), projectId(b)], sessions: true },
        { package: 'queue', url: `/_modules/${projectId(b)}/queue/dashboard.js`, projects: [projectId(b)] },
      ])

      assert.deepEqual(await runModuleCommand(projectId(b), 'queue', []), { ok: true, output: 'queue' })
      // A package the project has but that brings no module, a module of another project, an unknown project: refused.
      assert.deepEqual(await runModuleCommand(projectId(a), 'plain', []), { ok: false, error: 'plain brings no module to this project' })
      assert.deepEqual(await runModuleCommand(projectId(a), 'queue', []), { ok: false, error: 'queue brings no module to this project' })
      assert.deepEqual(await runModuleCommand('nowhere-1', 'logs', []), { ok: false, error: 'unknown project' })
    })
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test("with no project added, the computer's modules are there and run their own commands, and the sessions with no project have theirs, OpenAgent's own copy; no other package runs so, and none of the computer's runs in a project", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-modules-rpc-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  try {
    await mkdir(process.env.XDG_CONFIG_HOME, { recursive: true })
    await installPackages(dir, { accounts: ACCOUNTS, files: pagePackage('files', { bins: ['files'] }) })
    await withDistribution(dir, [{ package: 'accounts', for: 'computer' }, 'files'], async () => {
      assert.deepEqual(await listed(), [
        { package: 'accounts', url: '/_computer-modules/accounts/dashboard.js', projects: [], computer: true },
        { package: 'files', url: '/_brought-modules/files/dashboard.js', projects: [], sessions: true },
      ])
      // Which of a module's server functions only read: a page asks each once at a time. An act is no read, and one with no server part has none.
      assert.deepEqual(await readsListed(), { accounts: ['usage'], files: [] })
      assert.deepEqual(await runComputerCommand('accounts', ['a', 'b'], 'list'), { ok: true, output: ['a', 'b'] })
      assert.deepEqual(await runComputerCommand('accounts', [], 'servers'), { ok: false, error: 'accounts has no command servers' })
      // A command that reads standard input is handed it.
      assert.deepEqual(await runComputerCommand('accounts', [], 'keep', 'KQ7M-4XPD'), { ok: true, output: 'KQ7M-4XPD' })
      assert.deepEqual(await runComputerCommand('files', []), { ok: false, error: "files is not this computer's" })

      const a = join(dir, 'a')
      await project(a)
      await listTestProject(a, '2026-09-19T00:00:00.000Z')
      assert.deepEqual(await runComputerCommand('files', []), { ok: false, error: "files is not this computer's" })
      assert.deepEqual(await runModuleCommand(projectId(a), 'accounts', [], 'list'), { ok: false, error: 'accounts brings no module to this project' })
    })
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test("a module calls its own server part's functions, in its own project, which the function is given, or in a session with no project, which gives none; nothing else is called", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-modules-read-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  try {
    await mkdir(process.env.XDG_CONFIG_HOME, { recursive: true })
    await installPackages(dir, {
      reader: {
        manifest: { exports: { './dashboard': './w.js', './server': './s.mjs' } },
        files: { 'w.js': 'export default {}', 's.mjs': `import { read } from ${JSON.stringify(import.meta.resolve('@openagt/hooks/rpc'))}\nexport const where = read(async (host, input) => ({ root: host.root, project: await host.project(), input }))\n` },
      },
      logs: pagePackage('logs'),
    })
    const a = join(dir, 'a')
    await project(a)
    await listTestProject(a, '2026-09-19T00:00:00.000Z')

    await withDistribution(dir, ['reader', 'logs'], async () => {
      assert.deepEqual(await callModule(projectId(a), 'reader', 'where', { path: 'x' }), { ok: true, output: { root: a, project: { id: projectId(a), name: 'a', dir: a }, input: { path: 'x' } } })
      assert.deepEqual(await callModule(SESSIONS_ID, 'reader', 'where', {}), { ok: true, output: { root: sessionsHome(), project: undefined, input: {} } })
      assert.deepEqual(await callModule(projectId(a), 'logs', 'where', {}), { ok: false, error: 'logs has no server part' })
      assert.deepEqual(await callModule(projectId(a), 'nothing', 'where', {}), { ok: false, error: 'nothing is no module of this project' })
      assert.deepEqual(await callModule('nowhere-1', 'reader', 'where', {}), { ok: false, error: 'unknown project' })
    })
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
