import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PROFILES } from '../profiles-setting.js'
import { memorySettings } from '@openagt/plugins/testing'
import { agentAttention } from './attention.js'
import { agentOfItem } from './attention-items.js'
import type { AgentState } from './setup.js'

/** No agent provider with a newer version out: the tests never ask npm. */
const NO_UPDATES = async () => []

const CLAUDE: AgentState = { agent: 'claude-code', label: 'Claude Code', list: 'claude', ready: true }
const CODEX_OUT: AgentState = { agent: 'codex', label: 'Codex', list: 'codex', ready: false, problem: '`codex` is not signed in.' }
const CLAUDE_MISSING: AgentState = { agent: 'claude-code', label: 'Claude Code', list: 'claude', ready: false, problem: '`claude` not found', fix: { kind: 'install', command: 'curl -fsSL https://claude.ai/install.sh | bash', problem: '`claude` not found' } }

test('with no agent provider that can run here, one to connect is about this computer, fixed by the window an account is added in; asked about a project, it is not said', async () => {
  const items = await agentAttention({}, memorySettings(), async () => [CLAUDE_MISSING, CODEX_OUT], NO_UPDATES)
  assert.deepEqual(items, [
    {
      kind: 'setup',
      scope: 'computer',
      id: 'connect',
      words: 'Connect an agent provider',
      detail: 'Sessions run on Claude Code or Codex, with your own account. One is enough; add the other any time.',
      fix: { label: 'Connect an agent provider…', action: 'connect' },
    },
  ])
  assert.deepEqual(await agentAttention({}, memorySettings(), async () => [CLAUDE, CODEX_OUT], NO_UPDATES), [], 'one that can run is enough')
  // A project's pages, asked about it, leave this computer's step to the onboarding card: the session's item says it under the box.
  assert.deepEqual(await agentAttention({ project: { id: 'p', name: 'p', dir: '/p' } }, memorySettings(), async () => [CLAUDE_MISSING, CODEX_OUT], NO_UPDATES), [])
})

test("asked with the launcher's picks, what stops the agent they would run on is about the session to start: the one named, else the Default profile's, else the first", async () => {
  const settings = memorySettings()
  const states = async () => [CLAUDE, CODEX_OUT]
  assert.deepEqual(await agentAttention({ options: {} }, settings, states, NO_UPDATES), [], 'the first can run')
  // Logged out, one step with the press that takes it in the app, not the command the check would have typed.
  const codex = { kind: 'setup', scope: 'session', id: 'agent:codex', words: 'Connect Codex', detail: 'Sessions run on Codex, with your own account.', fix: { label: 'Connect Codex', action: 'connect' } }
  assert.deepEqual(await agentAttention({ options: { 'agent-driver': { driver: 'codex' } } }, settings, states, NO_UPDATES), [codex])
  await settings.set(PROFILES, [{ id: 'default', name: 'Default', options: { 'agent-driver': { driver: 'codex' } } }])
  assert.deepEqual(await agentAttention({ options: {} }, settings, states, NO_UPDATES), [codex])
  assert.deepEqual(await agentAttention({ options: { 'agent-driver': { driver: 'claude-code' } } }, settings, states, NO_UPDATES), [], 'the session names its own')
  assert.equal(agentOfItem(codex.id), 'codex')
})

test("an agent whose program is missing is installed by its package's command, said under its words; while it installs, there is nothing to press", async () => {
  const items = await agentAttention({ options: {} }, memorySettings(), async () => [CLAUDE_MISSING, { ...CODEX_OUT, ready: true }], NO_UPDATES)
  assert.deepEqual(items, [{ kind: 'setup', scope: 'session', id: 'agent:claude-code', words: 'Claude Code is not installed.', detail: '`curl -fsSL https://claude.ai/install.sh | bash`', fix: { label: 'Install Claude Code', action: 'install' } }])
  const installing = await agentAttention({ options: {} }, memorySettings(), async () => [{ ...CLAUDE_MISSING, fixing: 'install' }, { ...CODEX_OUT, ready: true }], NO_UPDATES)
  assert.deepEqual(installing, [{ kind: 'setup', scope: 'session', id: 'agent:claude-code', words: 'Installing Claude Code…', detail: '`curl -fsSL https://claude.ai/install.sh | bash`' }])
  const failed = await agentAttention({ options: {} }, memorySettings(), async () => [{ ...CLAUDE_MISSING, failed: 'curl: (6) Could not resolve host' }, { ...CODEX_OUT, ready: true }], NO_UPDATES)
  assert.equal(failed[0]?.detail, '`curl -fsSL https://claude.ai/install.sh | bash` curl: (6) Could not resolve host')
})

test('an agent whose program is there and does not start is said with why, not as missing; installing it again is still its press', async () => {
  const problem = '`codex` is installed but does not start: Error: Missing optional dependency @openai/codex-linux-x64.'
  const broken: AgentState = { agent: 'codex', label: 'Codex', list: 'codex', ready: false, problem, fix: { kind: 'install', command: 'npm install -g @openai/codex', problem } }
  const items = await agentAttention({ options: { 'agent-driver': { driver: 'codex' } } }, memorySettings(), async () => [CLAUDE, broken], NO_UPDATES)
  assert.deepEqual(items, [{ kind: 'setup', scope: 'session', id: 'agent:codex', words: problem, detail: '`npm install -g @openai/codex`', fix: { label: 'Install Codex', action: 'install' } }])
})

test('with no agent provider that can run, the item about the session to start is the step of connecting one, said again: it names that step, which the Overview shows in its card', async () => {
  const [item] = await agentAttention({ options: {} }, memorySettings(), async () => [CLAUDE_MISSING, CODEX_OUT], NO_UPDATES).then(items => items.filter(each => each.scope === 'session'))
  assert.equal(item?.step, 'connect')
  const [alone] = await agentAttention({ options: { 'agent-driver': { driver: 'codex' } } }, memorySettings(), async () => [CLAUDE, CODEX_OUT], NO_UPDATES)
  assert.equal(alone?.step, undefined, 'with another agent that can run, the card has no such step')
})

test('asked about this computer alone, each agent with a newer version out is a note that is an update, opening Settings › Updates; updating while it installs; one up to date is none; never asked with a project or picks', async () => {
  const codex = { agent: 'codex', label: 'Codex', installed: '0.171.0', latest: '0.172.0', behind: true, command: 'codex update' }
  const claude = { agent: 'claude-code', label: 'Claude Code', installed: '2.1.314', latest: '2.1.314', behind: false, command: 'claude update' }
  const asked: string[] = []
  const updates = async () => (asked.push('read'), [claude, codex])
  assert.deepEqual(await agentAttention({}, memorySettings(), async () => [CLAUDE], updates), [
    { kind: 'note', scope: 'computer', id: 'update:codex', words: 'Codex 0.172.0 is out', update: {}, detail: 'Codex 0.172.0 is out. This computer has 0.171.0.', fix: { label: 'Settings › Updates', settings: 'updates' } },
  ])
  assert.deepEqual(await agentAttention({}, memorySettings(), async () => [CLAUDE], async () => [{ ...codex, updating: true as const }]), [
    { kind: 'note', scope: 'computer', id: 'update:codex', words: 'Updating Codex…', update: { updating: true }, detail: 'Codex 0.172.0 is out. This computer has 0.171.0.', fix: { label: 'Settings › Updates', settings: 'updates' } },
  ])
  assert.deepEqual(await agentAttention({ options: {} }, memorySettings(), async () => [CLAUDE], updates), [])
  assert.deepEqual(await agentAttention({ project: { id: 'p', name: 'p', dir: '/p' } }, memorySettings(), async () => [CLAUDE], updates), [])
  assert.deepEqual(asked, ['read', ], 'only the reads about this computer ask')
})
