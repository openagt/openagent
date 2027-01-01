import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import designs from './module.js'

test('designs is a plugin kept per project, as tickets is, giving its sessions its skill and its command', async () => {
  assert.equal(designs.plugin?.scope, 'project')
  const skills = await designs.skills.sessionSkills!({})
  assert.equal(skills.length, 1)
  assert.equal(skills[0]!.command, 'designs')
  assert.ok(existsSync(fileURLToPath(new URL('SKILL.md', skills[0]!.dir))))
})

test("the skill hands the agent no ready-made look: it writes the looks it offers for the product, far apart, and none the look of the project's other designs", async () => {
  const [skill] = await designs.skills.sessionSkills!({})
  const text = readFileSync(fileURLToPath(new URL('SKILL.md', skill!.dir)), 'utf8')
  const part = (title: string) => text.slice(text.indexOf(`## ${title}`)).split('\n## ')[0]!
  // A look named in the skill is the look every design gets: the agent offers it, recommends it, and draws it again.
  assert.doesNotMatch(part('Ask first'), /"[^"]+"/, 'no sample answer to pick up')
  assert.match(part('Ask first'), /Write the looks for this product/)
  assert.match(part('Make it good'), /not the look of the project's other designs/)
  assert.match(part('Make it good'), /`designs list`/)
})

test('the skill asks as claude.ai\'s canvas does: once, at most 4 questions, short options, a recommended one first, several picked by default', async () => {
  const [skill] = await designs.skills.sessionSkills!({})
  const text = readFileSync(fileURLToPath(new URL('SKILL.md', skill!.dir)), 'utf8')
  const ask = text.slice(text.indexOf('## Ask first')).split('\n## ')[0]!
  for (const rule of [/at most 4 questions/, /ask nothing/, /Your pick is the first, marked as recommended/, /Let them pick several/, /a board each/, /look of one of them/, /`\[APP NAME\]`/, /never ask it again/]) assert.match(ask, rule)
})
