import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import { memoryStore } from '@openagt/local-data/testing'
import { DISTRIBUTION_ENV, distributionItems, loadHandedDown } from '@openagt/plugins'

const DISTRIBUTION = fileURLToPath(new URL('./distribution.js', import.meta.url))

test("the distribution's modules load from its own install, and sessions gives Claude Code and Codex; ask, logs, notifications-browser, discover, account-rotation, cleanup and computer-resources are the plugins it starts on, safe, notifications-command, report, ui-renderer-mermaid, usage-limit and designs among those off", async () => {
  const plugins = (await loadHandedDown({ [DISTRIBUTION_ENV]: DISTRIBUTION }, { store: memoryStore() }))!
  const { modules } = plugins
  assert.deepEqual(modules.map(module => module.name), [
    'projects',
    'git-branches',
    'github',
    'skills',
    'sessions',
    'scheduled-agents',
    'ui-pane-changes',
    'ui-pane-files',
    'saved-prompts',
    'ui-renderer-markdown',
    'ui-card-waiting',
    'user-info',
    'profiles',
    'safe',
    'notifications-command',
    'notifications-browser',
    'discover',
    'report-bug',
    'ui-renderer-mermaid',
    'account-rotation',
    'usage-limit',
    'cleanup',
    'computer-resources',
    'ask',
    'logs',
    'tickets',
    'designs',
    'browser',
    'discord',
    'github-auto-reply',
  ])
  // #2394: ask, logs, the browser's notifications, the tips, account-rotation (#2930), cleanup (#3322) and computer-resources (#3340) start on, every other plugin off.
  const on = new Set(await plugins.on())
  assert.deepEqual(modules.filter(module => module.plugin && on.has(module)).map(module => module.name), ['notifications-browser', 'discover', 'account-rotation', 'cleanup', 'computer-resources', 'ask', 'logs'])
  assert.equal(plugins.module('safe')?.plugin?.scope, 'computer', "safe is kept per computer: its switches and its VM are this computer's")
  assert.equal(plugins.module('notifications-command')?.plugin?.scope, 'computer', 'notifications-command is kept per computer')
  assert.equal(plugins.module('notifications-browser')?.plugin?.scope, 'person', 'notifications-browser is kept per person')
  assert.equal(plugins.module('discover')?.plugin?.scope, 'person', 'so is discover')
  assert.equal(plugins.module('report-bug')?.plugin?.scope, 'person', 'so is report-bug')
  assert.equal(plugins.module('ui-renderer-mermaid')?.plugin?.scope, 'person', 'so is ui-renderer-mermaid')
  assert.equal(plugins.module('account-rotation')?.plugin?.scope, 'computer', "account-rotation is kept per computer: the accounts are this computer's")
  assert.ok((plugins.module('account-rotation') as Partial<SessionPlugin>).sessions?.accounts, 'and gives sessions their accounts beside each agent\'s own login')
  assert.equal(plugins.module('usage-limit')?.plugin?.scope, 'computer', 'usage-limit is kept per computer: one line for every account of this computer')
  assert.equal(plugins.module('cleanup')?.plugin?.scope, 'computer', "cleanup is kept per computer: the disk is this computer's")
  assert.equal(plugins.module('computer-resources')?.plugin?.scope, 'computer', 'so is computer-resources')
  assert.equal(plugins.module('designs')?.plugin?.scope, 'project', 'designs is kept per project, as tickets is')
  assert.deepEqual((plugins.module('sessions') as Partial<SessionPlugin>).sessions?.agents?.map(agent => agent.id), ['claude-code', 'codex'])
})

test('every package the distribution lists is one of its own dependencies, installed beside it', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> }
  for (const item of await distributionItems(DISTRIBUTION)) {
    if ('module' in item) continue
    assert.ok(Object.hasOwn(pkg.dependencies, item.package), `${item.package} is a dependency`)
  }
})

test("openagent --uninstall is the install's: its help says what it takes off, and touches nothing", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('./bin.js', import.meta.url)), '--uninstall', '--help'])
  assert.match(stdout, /^Usage: openagent --uninstall$/m)
  assert.match(stdout, /the `openagent`\s+command too/)
})

test("openagent is the dashboard's command serving this distribution: the version it says is this package's", async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('./bin.js', import.meta.url)), '--version'])
  assert.equal(stdout.trim(), pkg.version)
})
