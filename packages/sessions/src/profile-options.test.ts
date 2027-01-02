import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { DEFAULT_PROFILE } from './profiles.js'
import { profileOptions } from './profile-options.js'

test("what a session starts with: its profile's options over Default's, field by field; each agent provider has its own model, effort and account", () => {
  const saved = [
    { id: DEFAULT_PROFILE, name: 'Default', options: { publish: 'pr' as const, github: { account: 'ada' }, 'agent-driver': { driver: 'claude-code', context: 'full' as const, agents: { 'claude-code': { model: 'opus', effort: 'high', account: 'Work' }, codex: { model: 'gpt-5' } } }, skills: { project: 'none' as const, installed: { style: true } } } },
    { id: 'codex', name: 'Codex', options: { 'agent-driver': { driver: 'codex' }, skills: { project: 'all' as const } } },
    { id: 'quick', name: 'Quick', options: { publish: 'nothing' as const, 'agent-driver': { agents: { 'claude-code': { model: 'haiku' } } } } },
  ]
  assert.deepEqual(profileOptions(saved, undefined), saved[0]!.options)
  assert.deepEqual(profileOptions(saved, 'gone'), saved[0]!.options, 'a profile not there is Default')
  assert.deepEqual(profileOptions(saved, 'codex'), { publish: 'pr', github: { account: 'ada' }, 'agent-driver': { driver: 'codex', context: 'full', agents: { 'claude-code': { model: 'opus', effort: 'high', account: 'Work' }, codex: { model: 'gpt-5' } } }, skills: { project: 'all', installed: { style: true } } })
  assert.deepEqual(profileOptions(saved, 'quick')['agent-driver'], { driver: 'claude-code', context: 'full', agents: { 'claude-code': { model: 'haiku', account: 'Work' }, codex: { model: 'gpt-5' } } }, 'the agent keeps its account, and not the effort of another model')
  assert.equal(profileOptions(saved, 'quick').publish, 'nothing')
  assert.deepEqual(profileOptions([], undefined), {})
})
