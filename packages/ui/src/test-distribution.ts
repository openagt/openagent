import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DISTRIBUTION_ENV, type DistributionPackage, type ModuleDefinition, type PluginInfo } from '@openagt/plugins'
import type { DashboardDistribution } from './distribution-packages.js'

/**
 * The distribution of a test that needs one handed down and none of its packages: the dashboard's
 * settings, the list of projects among them, are read and saved through it. The packages OpenAgent
 * ships are run by the tests of the distribution that lists them (`@openagt/dashboard`), which is
 * built on this package.
 */
const NO_PACKAGES: DashboardDistribution = []

export default NO_PACKAGES

/** How many distributions this process's tests handed down: each is a file of its own, since a distribution is read once per file. */
let handedDown = 0

/** Hand a distribution with no packages down to this process, as a distribution's `openagent` does its own. */
export function handDownTestDistribution(env: NodeJS.ProcessEnv = process.env): void {
  env[DISTRIBUTION_ENV] = fileURLToPath(import.meta.url)
}

/** A package of a test's own: its package.json, less its name, and its files by their paths in it. */
export interface TestPackage {
  manifest: Record<string, unknown>
  files?: Record<string, string>
}

/**
 * A package with a page (`dashboard.js`), and a command of each of `bins`, answering its own name; with
 * `plugin`, it is a plugin's, named as the package: there only where the plugin is on.
 */
export function pagePackage(name: string, { plugin, bins = [] }: { plugin?: PluginInfo; bins?: readonly string[] } = {}): TestPackage {
  return {
    manifest: { version: '1.0.0', exports: { './dashboard': './dist/dashboard.js', ...(plugin ? { './module': './dist/module.js' } : {}) }, type: 'module', bin: Object.fromEntries(bins.map(bin => [bin, `bin/${bin}`])) },
    files: {
      'dist/dashboard.js': 'export default {}\n',
      ...(plugin ? { 'dist/module.js': `export default ${JSON.stringify({ name, plugin })}\n` } : {}),
      ...Object.fromEntries(bins.map(bin => [`bin/${bin}`, `console.log(JSON.stringify(${JSON.stringify(bin)}))\n`])),
    },
  }
}

/** Install a test's own packages, each by its name, under `dir`'s `node_modules`. */
export async function installPackages(dir: string, packages: Record<string, TestPackage>): Promise<void> {
  for (const [name, { manifest, files = {} }] of Object.entries(packages)) {
    const at = join(dir, 'node_modules', name)
    for (const [path, text] of Object.entries({ 'package.json': JSON.stringify({ name, ...manifest }), ...files })) {
      await mkdir(dirname(join(at, path)), { recursive: true })
      await writeFile(join(at, path), text)
    }
  }
}

/** A package of a test's distribution; `for`: whose the module is that a package with none of its own is given. */
export type TestListed = DistributionPackage & Pick<ModuleDefinition, 'for'>

/** Give the package `name` under `dir` a module, unless it has one: a test about a package's page writes none. */
async function withModule(dir: string, { package: name, for: whose }: TestListed): Promise<void> {
  const at = join(dir, 'node_modules', name)
  const manifest = JSON.parse(await readFile(join(at, 'package.json'), 'utf8')) as { exports?: Record<string, unknown> }
  if (manifest.exports?.['./module'] !== undefined) return
  await writeFile(join(at, 'test-module.mjs'), `export default ${JSON.stringify({ name: name.replace(/^@[^/]+\//, ''), ...(whose ? { for: whose } : {}) })}\n`)
  await writeFile(join(at, 'package.json'), JSON.stringify({ ...manifest, exports: { ...manifest.exports, './module': './test-module.mjs' } }))
}

/**
 * Hand down a distribution of a test's own packages, installed under `dir`'s `node_modules`: each
 * by its name, every project's, unless given as an entry. Answers what hands down again the
 * distribution handed down before.
 */
export async function handDownDistribution(dir: string, packages: readonly (string | TestListed)[]): Promise<() => void> {
  const listed = packages.map((entry): TestListed => (typeof entry === 'string' ? { package: entry } : entry))
  for (const entry of listed) await withModule(dir, entry)
  const entries = listed.map(({ for: _whose, ...entry }) => entry)
  const file = join(dir, `distribution-${++handedDown}.mjs`)
  await writeFile(file, `export default ${JSON.stringify(entries)}\n`)
  const before = process.env[DISTRIBUTION_ENV]
  process.env[DISTRIBUTION_ENV] = file
  return () => {
    if (before === undefined) delete process.env[DISTRIBUTION_ENV]
    else process.env[DISTRIBUTION_ENV] = before
  }
}

/** {@link handDownDistribution} for the time of `run`. */
export async function withDistribution(dir: string, packages: readonly (string | TestListed)[], run: () => Promise<void>): Promise<void> {
  const handBack = await handDownDistribution(dir, packages)
  try {
    await run()
  } finally {
    handBack()
  }
}
