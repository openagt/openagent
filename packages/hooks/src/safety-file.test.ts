import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeSafety, readSafety, safetyPath } from './safety-file.js'
import { isAgentLogin } from './safety.js'

const home = () => ({ XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'openagent-safety-')) })

test('off with no VM until the person says otherwise, and a change keeps the rest', () => {
  const env = home()
  assert.deepEqual(readSafety(env), { safeMode: false })
  assert.deepEqual(changeSafety({ safeMode: true }, env), { safeMode: true })
  assert.deepEqual(changeSafety({ vm: 'on', automationsPaused: true }, env), { safeMode: true, vm: 'on', automationsPaused: true })
  assert.deepEqual(changeSafety({ automationsPaused: undefined }, env), { safeMode: true, vm: 'on' })
  assert.deepEqual(changeSafety({ vm: undefined }, env), { safeMode: true })
  assert.equal(statSync(safetyPath(env)).mode & 0o777, 0o600)
})

test('a file that does not read leaves Safe Mode on, never off', () => {
  const env = home()
  writeFileSync(safetyPath(env), '{ "safeMode": tr')
  assert.deepEqual(readSafety(env), { safeMode: true })
  writeFileSync(safetyPath(env), '{ "safeMode": false, "vm": "somewhere" }')
  assert.deepEqual(readSafety(env), { safeMode: false }, 'what it does not know is dropped')
})

test("beside the registry: a dot file in the person's home, or in $XDG_CONFIG_HOME", () => {
  assert.equal(safetyPath({ HOME: '/home/ann' }), '/home/ann/.openagent-safety.json')
  assert.equal(safetyPath({ HOME: '/home/ann', XDG_CONFIG_HOME: '/cfg' }), '/cfg/openagent-safety.json')
})

test('an agent account ends in -agent, with a name before it', () => {
  for (const login of ['ann-agent', 'Ann-Agent', 'acme-bot-agent']) assert.equal(isAgentLogin(login), true, login)
  for (const login of ['ann', 'agent', '-agent', 'ann-agents', 'annagent', 'agent-ann']) assert.equal(isAgentLogin(login), false, login)
})
