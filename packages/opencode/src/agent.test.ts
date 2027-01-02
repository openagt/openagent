import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { saidCall } from '@openagt/agent-driver'
import { AcpDriver } from '@openagt/agent-driver-acp'
import { opencodeAgent, type OpencodeChecks } from './agent.js'
import module from './module.js'

// OpenCode as a coding agent a session is on, and the plugin that gives it.

const personal = { memory: true, connectors: true, skills: true }

/** The checks of a computer whose `opencode --version` prints `version`, with no skills in `~/.agents/skills`. */
const on = (version: string, more: OpencodeChecks = {}): OpencodeChecks => ({ probe: async () => ({ ok: true, output: version }), isRoot: () => false, agentsSkills: '/no-such-dir', ...more })

test('the plugin gives sessions OpenCode, and is kept per computer, as the program and its logins are', () => {
  assert.deepEqual([module.name, module.plugin?.scope], ['opencode', 'computer'])
  assert.deepEqual(module.sessions?.agents?.map(agent => [agent.id, agent.label]), [['opencode', 'OpenCode']])
})

test("a session's driver is OpenCode over ACP, with no list of accounts: it runs on the logins OpenCode has", () => {
  const agent = opencodeAgent()
  const driver = agent.driver({ env: {}, personal })
  assert.ok(driver instanceof AcpDriver)
  assert.deepEqual([driver.id, agent.accounts], ['opencode', undefined])
  assert.equal(agent.resumeCommand?.({ id: 'ses_1', cwd: '/ws' }), "mkdir -p '/ws' && cd '/ws' && opencode --session ses_1")
})

test('ready: OpenCode is there and recent enough; one that is missing or too old says what to install', async () => {
  const ready = (checks: OpencodeChecks) => opencodeAgent(checks).ready({ personal, addedAccount: false })
  for (const version of ['2.7.0', 'opencode 2.7.1', '2.10.0', '3.0.0']) assert.deepEqual(await ready(on(version)), { problems: [], warnings: [] }, version)
  for (const version of ['1.19.6', '2.6.9']) assert.match((await ready(on(version))).problems.join(), new RegExp(`OpenCode ${version} is too old: sessions need 2\\.7\\.0 or later`))
  const missing = await ready(on('', { probe: async () => ({ ok: false, missing: true, output: '' }) }))
  assert.equal(missing.problems.length, 1)
  assert.match(missing.problems[0]!, /install OpenCode/)
  assert.deepEqual([missing.fix?.kind, missing.fix?.command], ['install', 'curl -fsSL https://opencode.ai/v2/install | bash'])
})

test('ready: a part of the setup that is off and that OpenCode cannot leave out is a warning', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'opencode-agent-'))
  try {
    await mkdir(join(dir, 'my-skill'))
    const warnings = async (off: Partial<typeof personal>) => (await opencodeAgent(on('2.7.0', { agentsSkills: dir })).ready({ personal: { ...personal, ...off }, addedAccount: false })).warnings
    assert.deepEqual(await warnings({}), [])
    assert.match((await warnings({ connectors: false })).join(), /`connectors` off has no effect for OpenCode while `skills` is on/)
    const skills = await warnings({ skills: false, connectors: false })
    assert.equal(skills.length, 1, 'its MCP servers are left out with its settings')
    assert.ok(skills[0]!.includes(dir))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("OpenCode's tools read as a verb and what it was done to; a tool it does not word, by its name", () => {
  const said = (label: string, detail?: string) => saidCall(opencodeAgent().calls!, label, detail)
  assert.deepEqual([said('shell', 'pnpm test').verb, said('shell', 'pnpm test').target], ['Ran', 'pnpm test'])
  assert.deepEqual([said('edit', '/ws/src/a.ts').verb, said('edit', '/ws/src/a.ts').target, said('edit', '/ws/src/a.ts').path], ['Edited', 'a.ts', '/ws/src/a.ts'])
  assert.equal(said('docs_search').kind, 'other')
})
