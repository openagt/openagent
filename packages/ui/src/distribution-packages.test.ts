import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { after, before, test } from 'node:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectId } from '@openagt/projects'
import { computerPackages, distributionPackages, packagesOf, type DashboardPackage } from './distribution-packages.js'
import { distributionApp, projectRefAt } from './distribution-app.js'
import { readComputerModules, readProjectModules } from './project-modules.js'
import { handDownDistribution, installPackages, pagePackage } from './test-distribution.js'

/** A throwaway folder, its path with symlinks resolved. */
const scratch = async (name: string): Promise<string> => realpath(await mkdtemp(join(tmpdir(), `openagent-${name}-`)))

/** The distribution these tests run: packages of a project's and of this computer's, plugins that start on or off among both, and one with no page. */
const LISTED: DashboardPackage[] = [
  { package: 'accounts', for: 'computer' },
  { package: 'files' },
  { package: 'no-page' },
  { package: 'tips', for: 'computer', on: true },
  { package: 'alerts', for: 'computer' },
  { package: 'asks', on: true },
  { package: 'tasks' },
  { package: 'schedules' },
]

let dir: string
let handBack: () => void
before(async () => {
  dir = await scratch('distribution')
  await installPackages(dir, {
    accounts: pagePackage('accounts', { bins: ['run', 'rotate'] }),
    files: pagePackage('files'),
    'no-page': { manifest: {} },
    tips: pagePackage('tips', { plugin: { scope: 'person' } }),
    alerts: pagePackage('alerts', { plugin: { scope: 'computer' } }),
    asks: pagePackage('asks', { plugin: { scope: 'project' } }),
    tasks: pagePackage('tasks', { plugin: { scope: 'project' } }),
    schedules: pagePackage('schedules', { plugin: { scope: 'project' } }),
  })
  handBack = await handDownDistribution(dir, LISTED)
})
after(async () => {
  handBack()
  await rm(dir, { recursive: true, force: true })
})

/** Switch the plugin `name` on in the project at `root`, or off, as Settings › Plugins does. */
async function switchPlugin(root: string, name: string, on = true): Promise<void> {
  await (await distributionApp()).plugins.setEnabled(name, on, await projectRefAt(projectId(root), root))
}

const names = (packages: readonly { name: string }[]): string[] => packages.map(pkg => pkg.name)
const pages = (modules: readonly { package: string }[]): string[] => modules.map(module => module.package)

test("every package the distribution lists is read from its install, in its order", async () => {
  assert.deepEqual(names(await distributionPackages()), LISTED.map(item => item.package))
  assert.deepEqual(await distributionPackages({}), [], 'no distribution handed down: no package')
})

test("a project with nothing installed gets its packages from the distribution, and nothing of a plugin that is off", async () => {
  const root = await scratch('packages')
  try {
    assert.deepEqual(names(await packagesOf(root)), ['files', 'no-page', 'asks'], "every project's core packages, and the plugins that start on; none of the others, none of the computer's")
    assert.deepEqual(pages(await readProjectModules(root)), ['asks', 'files'], 'the ones with a page, by name')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the computer's packages are there with no project, and no project has them; the plugins' only while they are on", async () => {
  assert.deepEqual(names(await computerPackages()), ['accounts', 'tips'])
  assert.deepEqual((await readComputerModules()).map(module => [module.package, Object.keys(module.bins)]), [['accounts', ['run', 'rotate']], ['tips', []]])
  const { plugins } = await distributionApp()
  await plugins.setEnabled('tips', false)
  await plugins.setEnabled('alerts', true)
  try {
    assert.deepEqual(names(await computerPackages()), ['accounts', 'alerts'])
    assert.deepEqual(pages(await readComputerModules()), ['accounts', 'alerts'])
  } finally {
    await plugins.setEnabled('tips', true)
    await plugins.setEnabled('alerts', false)
  }
})

test("a plugin's package and its page are a project's once the plugin is on there, in that project alone, and no longer once it is off", async () => {
  const root = await scratch('plugin')
  const other = await scratch('other')
  const has = async (at: string, name: string): Promise<boolean> => names(await packagesOf(at)).includes(name)
  try {
    assert.equal(await has(root, 'tasks'), false)
    await switchPlugin(root, 'tasks')
    assert.equal(await has(root, 'tasks'), true)
    assert.equal(await has(other, 'tasks'), false, "another project's row is its own")
    assert.equal(await has(root, 'schedules'), false, 'a plugin that is off stays out')
    assert.deepEqual(pages(await readProjectModules(root)), ['asks', 'files', 'tasks'])

    await switchPlugin(root, 'schedules')
    assert.deepEqual(pages(await readProjectModules(root)), ['asks', 'files', 'schedules', 'tasks'])

    await switchPlugin(root, 'tasks', false)
    assert.equal(await has(root, 'tasks'), false)
    await switchPlugin(root, 'asks', false)
    assert.equal(await has(root, 'asks'), false, 'one that starts on goes off the same way')
    assert.deepEqual(pages(await readProjectModules(root)), ['files', 'schedules'])
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(other, { recursive: true, force: true })
  }
})

test("a project's own dependencies bring nothing: neither a copy of the distribution's package, nor a package of their own with a page", async () => {
  const root = await scratch('own')
  try {
    const own = pagePackage('tasks')
    await installPackages(root, { tasks: { ...own, manifest: { ...own.manifest, version: '9.9.9' } }, 'my-logs': pagePackage('my-logs') })
    assert.deepEqual(pages(await readProjectModules(root)), ['asks', 'files'], "installed there, with its plugin off: not the project's")

    await switchPlugin(root, 'tasks')
    const module = (await readProjectModules(root)).find(module => module.package === 'tasks')
    assert.ok(module && module.version === '1.0.0' && !module.dir.startsWith(root), "its page is the distribution's copy, not the one in the project")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
