import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { DriverReadiness } from '@openagt/agent-driver'
import { memorySettings } from '@openagt/plugins/testing'
import { localHost } from './host.js'

// The launcher's check (`check`): asked as the launcher opens and at each change of its picks, each
// ask running the coding agent's CLI twice. A passing one is kept a while; a problem is asked again.

function counted(answers: DriverReadiness[]) {
  let asked = 0
  const here = localHost({
    ready: async () => answers[Math.min(asked++, answers.length - 1)]!,
    loginFor: async () => undefined,
    settings: async () => memorySettings(),
    host: 'this-box',
    naming: { names: () => false, name: async () => undefined, prepare: async () => {} },
  })
  return { check: (dir: string) => here.check!({ project: { id: 'shop', name: 'shop', dir }, options: {} }), asked: () => asked }
}

test("the launcher's check that passed is not asked again for the same place; another place is", async () => {
  const { check, asked } = counted([{ problems: [], warnings: [] }])
  assert.deepEqual(await Promise.all([check('/w/shop'), check('/w/shop')]), [{ problems: [], warnings: [] }, { problems: [], warnings: [] }])
  await check('/w/shop')
  assert.equal(asked(), 1)
  await check('/w/blog')
  assert.equal(asked(), 2)
})

test("a check that found a problem is asked again, so the fix the person just made is seen at once", async () => {
  const loggedOut: DriverReadiness = { problems: ['Claude Code is not logged in.'], warnings: [] }
  const { check, asked } = counted([loggedOut, { problems: [], warnings: [] }])
  assert.deepEqual(await check('/w/shop'), loggedOut)
  assert.deepEqual(await check('/w/shop'), { problems: [], warnings: [] })
  await check('/w/shop')
  assert.equal(asked(), 2)
})
