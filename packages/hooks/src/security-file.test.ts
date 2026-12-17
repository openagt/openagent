import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeSecurity, readSecurity, securityPath } from './security-file.js'
import { isAgentLogin } from './security.js'

const home = () => ({ XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'openagent-security-')) })

test('off with no VM until the person says otherwise, and a change keeps the rest', () => {
  const env = home()
  assert.deepEqual(readSecurity(env), { secureMode: false })
  assert.deepEqual(changeSecurity({ secureMode: true }, env), { secureMode: true })
  assert.deepEqual(changeSecurity({ vm: 'on', automationsPaused: true }, env), { secureMode: true, vm: 'on', automationsPaused: true })
  assert.deepEqual(changeSecurity({ automationsPaused: undefined }, env), { secureMode: true, vm: 'on' })
  assert.deepEqual(changeSecurity({ vm: undefined }, env), { secureMode: true })
  assert.equal(statSync(securityPath(env)).mode & 0o777, 0o600)
})

test('a file that does not read leaves Secure Mode on, never off', () => {
  const env = home()
  writeFileSync(securityPath(env), '{ "secureMode": tr')
  assert.deepEqual(readSecurity(env), { secureMode: true })
  writeFileSync(securityPath(env), '{ "secureMode": false, "vm": "somewhere" }')
  assert.deepEqual(readSecurity(env), { secureMode: false }, 'what it does not know is dropped')
})

test("beside the registry: a dot file in the person's home, or in $XDG_CONFIG_HOME", () => {
  assert.equal(securityPath({ HOME: '/home/ann' }), '/home/ann/.openagent-security.json')
  assert.equal(securityPath({ HOME: '/home/ann', XDG_CONFIG_HOME: '/cfg' }), '/cfg/openagent-security.json')
})

test('an agent account ends in -agent, with a name before it', () => {
  for (const login of ['ann-agent', 'Ann-Agent', 'acme-bot-agent']) assert.equal(isAgentLogin(login), true, login)
  for (const login of ['ann', 'agent', '-agent', 'ann-agents', 'annagent', 'agent-ann']) assert.equal(isAgentLogin(login), false, login)
})
