import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { COMPUTER } from '@openagt/local-data'
import { SETTINGS_FILE, settingsIn } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { SCHEDULED_COMMANDS } from './commands-setting.js'

test("the scheduled commands a computer runs: kept on the computer, by project then command, each with its switch, who switched it on and its pace read strictly; one with neither is none", async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  assert.deepEqual(await settings.get(SCHEDULED_COMMANDS), {})
  const picks = { 'shop-1a2b': { 'work-queue': { on: '2026-10-03T08:00:00.000Z', by: { login: 'rom', name: 'Rom', agent: 'run-7' }, pace: { work: true as const } }, 'update-tickets': { pace: { every: '1d', at: '10:00', since: '2026-10-03T08:00:00.000Z' } } } }
  await settings.set(SCHEDULED_COMMANDS, picks)
  assert.deepEqual(await settings.get(SCHEDULED_COMMANDS), picks)
  assert.match((await store.read(COMPUTER, SETTINGS_FILE)) ?? '', /"scheduled-agents\.commands"/)

  const saved = (value: unknown) => store.save(COMPUTER, { [SETTINGS_FILE]: JSON.stringify({ 'scheduled-agents.commands': value }) })
  // Who switched it on: its parts that are words, and only with the switch.
  await saved({ shop: { 'work-queue': { on: 'yesterday', by: { login: 'rom' }, pace: { every: 6 } }, triage: { on: '2026-10-03T08:00:00.000Z', by: { login: 7, plugin: 'github-auto-reply' }, pace: 'often' } }, empty: { tidy: {} }, other: 'on' })
  assert.deepEqual(await settings.get(SCHEDULED_COMMANDS), { shop: { triage: { on: '2026-10-03T08:00:00.000Z', by: { plugin: 'github-auto-reply' } } } })
  await saved([])
  assert.deepEqual(await settings.get(SCHEDULED_COMMANDS), {})
})
