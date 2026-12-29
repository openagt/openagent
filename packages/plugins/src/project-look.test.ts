import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PROJECT_COLORS, projectColorOf, projectColorsOf } from './project-look.js'

test('projects with no colour of their own get one no other project has, the first ones keeping theirs as more are added', () => {
  const projects = Array.from({ length: 8 }, (_, at) => ({ id: `p${at}` }))
  const colors = projectColorsOf([{ id: 'mine', color: PROJECT_COLORS[0] }, ...projects])
  assert.equal(new Set(colors.values()).size, 9 > PROJECT_COLORS.length ? PROJECT_COLORS.length : 9)
  assert.equal(colors.get('mine'), PROJECT_COLORS[0])
  const two = projectColorsOf(projects.slice(0, 2))
  assert.notEqual(two.get('p0'), two.get('p1'))
  assert.equal(projectColorsOf(projects.slice(0, 3)).get('p1'), two.get('p1'))
  assert.equal(projectColorsOf([{ id: 'alone' }]).get('alone'), projectColorOf({ id: 'alone' }))
})
