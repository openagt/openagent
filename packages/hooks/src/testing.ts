// `@openagt/hooks/testing`: fakes, so a module is tested alone: settings kept in memory, and the modules a
// package calls.
import { memoryStore } from '@openagt/local-data/testing'
import { createHooks, type PackageHooks } from './loader.js'
import { settingsIn, type Settings } from './settings.js'

/** Settings kept in a memory store: for a function's host, or any test that reads and saves a setting. */
export function memorySettings(): Settings {
  return settingsIn(memoryStore())
}

/** What a package calls its plugins through, for a test: `gives` is what the one module there gives packages, such as accounts at a git host (`fakeHooks<GitBranchesPlugin>({ 'git-branches': { accounts } })`). */
export function fakeHooks<Gives = unknown>(gives?: NoInfer<Gives>): PackageHooks {
  return createHooks([{ module: { name: 'test', ...gives } }], { store: memoryStore() })
}
