import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import replies from './module.js'

// GitHub replies: its skill's row is the scheduler's, whose check runs this package's command.

test('its check runs the command OpenAgent ships, by name, never npx: the package is on no registry; its skill names that command, and switched on it brings Automations', async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  const when = /^\s*when: (.+)$/m.exec(skill)?.[1]
  assert.equal(when, 'github-auto-reply replies --since "$SWITCHED_ON"')
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { bin: Record<string, string> }
  assert.ok(manifest.bin['github-auto-reply'], 'the command is this package\'s')
  const given = await replies.hooks['run.skills']!({ options: {} })
  assert.deepEqual(given.map(one => ({ name: one.name, command: one.command, dir: fileURLToPath(one.dir) })), [{ name: 'reply', command: 'github-auto-reply', dir: fileURLToPath(new URL('../', import.meta.url)) }])
  assert.deepEqual(replies.plugin?.needs, ['scheduled-agents'])
})
