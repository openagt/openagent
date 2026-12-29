import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import { DISTRIBUTION_ENV, distributionItems, loadHandedDown, packageDirOf } from '@openagt/plugins'

const DISTRIBUTION = fileURLToPath(new URL('./distribution.js', import.meta.url))

test("the distribution's modules load from its own install, and sessions gives Claude Code and Codex; ask, logs, notifications-browser and discover are the plugins it starts on, safe, notifications-command, report, ui-renderer-mermaid, usage-limit and designs among those off", async () => {
  const modules = await loadHandedDown({ [DISTRIBUTION_ENV]: DISTRIBUTION })
  assert.deepEqual(modules?.map(entry => entry.module.name), [
    'projects-ui',
    'git-branches-ui',
    'github',
    'github-ui',
    'sessions',
    'sessions-ui',
    'safe',
    'notifications-command',
    'notifications-browser',
    'discover',
    'report-bug',
    'ui-renderer-mermaid',
    'usage-limit',
    'ask',
    'logs',
    'tickets',
    'designs',
    'browser',
    'scheduled-agents',
    'discord',
    'github-auto-reply',
  ])
  // #2394: ask, logs, the browser's notifications and the tips start on, every other plugin off.
  assert.deepEqual(modules!.filter(entry => entry.module.plugin && entry.on).map(entry => entry.module.name), ['notifications-browser', 'discover', 'ask', 'logs'])
  assert.equal(modules!.find(entry => entry.module.name === 'safe')?.module.plugin?.scope, 'computer', "safe is kept per computer: its switches and its VM are this computer's")
  assert.equal(modules!.find(entry => entry.module.name === 'notifications-command')?.module.plugin?.scope, 'computer', 'notifications-command is kept per computer')
  assert.equal(modules!.find(entry => entry.module.name === 'notifications-browser')?.module.plugin?.scope, 'person', 'notifications-browser is kept per person')
  assert.equal(modules!.find(entry => entry.module.name === 'discover')?.module.plugin?.scope, 'person', 'so is discover')
  assert.equal(modules!.find(entry => entry.module.name === 'report-bug')?.module.plugin?.scope, 'person', 'so is report-bug')
  assert.equal(modules!.find(entry => entry.module.name === 'ui-renderer-mermaid')?.module.plugin?.scope, 'person', 'so is ui-renderer-mermaid')
  assert.equal(modules!.find(entry => entry.module.name === 'usage-limit')?.module.plugin?.scope, 'computer', 'usage-limit is kept per computer: one line for every account of this computer')
  assert.equal(modules!.find(entry => entry.module.name === 'designs')?.module.plugin?.scope, 'project', 'designs is kept per project, as tickets is')
  assert.deepEqual((modules!.find(entry => entry.module.name === 'sessions')?.module as Partial<SessionPlugin>).sessions?.agents?.map(agent => agent.id), ['claude-code', 'codex'])
})

test('every package the distribution lists is one of its own dependencies, installed beside it', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> }
  for (const item of await distributionItems(DISTRIBUTION)) {
    if ('module' in item) continue
    assert.ok(Object.hasOwn(pkg.dependencies, item.package), `${item.package} is a dependency`)
    assert.ok(await packageDirOf(DISTRIBUTION, item.package))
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
