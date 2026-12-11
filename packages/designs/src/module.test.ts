import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import designs from './module.js'

test('designs is a plugin kept per project, as tickets is, giving its runs its skill and its command', async () => {
  assert.equal(designs.plugin?.scope, 'project')
  const skills = await designs.hooks['run.skills']!({} as never)
  assert.equal(skills.length, 1)
  assert.equal(skills[0]!.command, 'designs')
  assert.ok(existsSync(fileURLToPath(new URL('SKILL.md', skills[0]!.dir))))
})
