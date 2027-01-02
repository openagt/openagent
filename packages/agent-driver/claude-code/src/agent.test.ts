import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { AccountRotation } from '@openagt/agent-driver'
import { ClaudeCodeDriver, type ClaudeCodeDriverOptions } from './claude-code.js'
import { claudeCodeAgent } from './agent.js'

// Claude Code as the agent provider a session is on.

const personal = { memory: true, connectors: false, skills: false }
const notRoot = () => false

test("a session's driver bypasses Claude Code's permission prompts, in the session's environment, with this computer's setup parts and the accounts its turns take", () => {
  const agent = claudeCodeAgent()
  assert.deepEqual([agent.id, agent.label, agent.accounts?.list, agent.ownQuestionTool], ['claude-code', 'Claude Code', 'claude', true])
  const accounts: AccountRotation = { first: () => undefined, turn: async () => ({ text: '' }) }
  const driver = agent.driver({ env: { OPENAGENT_SESSION_ID: 'session-1' }, personal, accounts })
  assert.ok(driver instanceof ClaudeCodeDriver)
  const opts = (driver as unknown as { opts: ClaudeCodeDriverOptions }).opts
  assert.equal(opts.permissionMode, 'bypassPermissions')
  assert.equal(opts.env?.['OPENAGENT_SESSION_ID'], 'session-1')
  assert.deepEqual(opts.personal, personal)
  assert.equal(opts.accounts, accounts)
  assert.equal(driver.namingModel, 'haiku', 'a session is named on its smallest model')
})

test('ready: only its CLI is asked; signed out stops a session, unless an account was added to its list', async () => {
  const probed: string[] = []
  const answers = (signedIn: boolean) => async (bin: string, args: readonly string[]) => {
    probed.push(bin)
    return { ok: true, output: args[0] === '--version' ? '2.1.0' : JSON.stringify({ loggedIn: signedIn }) }
  }
  assert.deepEqual(await claudeCodeAgent({ probe: answers(true), isRoot: notRoot }).ready({ personal, addedAccount: false }), { problems: [], warnings: [] })
  assert.ok(probed.every(bin => bin === 'claude'), `only the agent provider's CLI is asked, not ${probed.join(', ')}`)
  const out = await claudeCodeAgent({ probe: answers(false), isRoot: notRoot }).ready({ personal, addedAccount: false })
  assert.match(out.problems[0]!, /claude auth login/)
  assert.deepEqual(await claudeCodeAgent({ probe: answers(false), isRoot: notRoot }).ready({ personal, addedAccount: true }), { problems: [], warnings: [], ownSignedOut: true })
})

test("a session is picked back up in a terminal in the folder it ran in, made again first, since a session's copy is usually gone by then (#1195)", () => {
  const agent = claudeCodeAgent()
  // The mkdir is the load-bearing part: the CLI matches a session by the folder it ran in.
  assert.equal(agent.resumeCommand?.({ id: 'sess-1', cwd: '/repo/.branches/agent-session-1' }), "mkdir -p '/repo/.branches/agent-session-1' && cd '/repo/.branches/agent-session-1' && claude --resume sess-1")
  // The repo lives wherever the person keeps it: `/Users/John Doe/…` survives the shell.
  assert.equal(agent.resumeCommand?.({ id: 's', cwd: "/Users/John Doe/it's" }), `mkdir -p '/Users/John Doe/it'\\''s' && cd '/Users/John Doe/it'\\''s' && claude --resume s`)
  assert.equal(agent.resumeCommand?.({ id: 'sess-1' }), 'claude --resume sess-1', 'no folder recorded')
})
