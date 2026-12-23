import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { RunContext } from '@openagt/hooks'
import uncertainty, { FOLLOW_SKILL } from './module.js'

const skill = () => readFile(new URL('../SKILL.md', import.meta.url), 'utf8')

test('a plugin kept per project, whose skill every run is given and told to follow before it opens a pull request', async () => {
  assert.equal(uncertainty.plugin?.scope, 'project')
  const given = await uncertainty.hooks['run.skills']!({ options: {} })
  assert.deepEqual(given.map(one => ({ name: one.name, dir: fileURLToPath(one.dir) })), [{ name: 'uncertainty', dir: fileURLToPath(new URL('../', import.meta.url)) }])
  const [step] = uncertainty.hooks['run.step']!
  const ctx = { context: [] } as unknown as RunContext
  await step!.run(ctx)
  assert.deepEqual(ctx.context, [{ text: FOLLOW_SKILL }])
  assert.match(FOLLOW_SKILL, /^Before you open a pull request, [^.]*follow your uncertainty skill/)
})

test('its skill lets a pull request merge on its own at 1 or less, rated after the work, only adding to what the run was told (#3003)', async () => {
  const text = await skill()
  assert.match(text, /^\*\*Uncertainty after the work: <n>\/10\*\*$/m)
  assert.match(text, /when all of these hold:\n- its uncertainty after the work is 1 or less;\n- the work came only from people with write access to the project/)
  assert.match(text, /A choice that the request, an issue or a plan names counts until someone with write access to the project settled it: doing the recommended option does not settle it\./)
  // A run told to merge still merges; one told to open for review still waits: the skill takes nothing away.
  assert.match(text, /This only adds to what whoever started you said: when they told you to set your pull request to merge on its own, or to open it for review, do that\./)
  assert.match(text, /On a pull request of yours opened for review, when someone with write access settles a choice it made, or asks to merge it as it is[^\n]*rate it again[^\n]*update the rating in its body\. When it is now 1 or less/)
})

test('its skill knows nothing of the scheduler, of how runs publish, or of another plugin: the git host skill says how to merge', async () => {
  const text = await skill()
  assert.doesNotMatch(text, /scheduler|automation|work-queue|publish level|tickets?\b|`github /i)
  assert.match(text, /as your git host skill says/)
})
