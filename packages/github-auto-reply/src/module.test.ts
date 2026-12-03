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

test("its skill tells a woken agent to answer every comment of its own pull request, /agent or not, each where it was written, a question its work answered too", async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /a pull request of yours .* a maintainer commented, reviewed or commented on a line, \/agent or not/)
  assert.match(skill, /also when your answer is that nothing changes/)
  assert.match(skill, /Answer each one where it was written.*a line comment .* with a reply in its own thread/)
  assert.match(skill, /A question your work answered.* gets that answer there too, not only in your final message/)
})

test('its row lets 4 runs work at once, each on a thread of its own: one busy thread holds up no other', async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /^schedule:\n {2}each: true\n {2}agents: 4\n/m)
})
