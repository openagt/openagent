import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { changeSecurity } from '@openagt/hooks'
import { fakeApp } from '@openagt/hooks/testing'
import { module } from './module.js'

beforeEach(() => changeSecurity({ secureMode: false, vm: undefined, automationsPaused: undefined, seen: undefined }))

test("on a computer whose VM is on, every page says that agents run here aren't in it, with a way to the VM", async () => {
  const warnings = async () => (await module.hooks['app.warnings']!({}, fakeApp()))
  assert.deepEqual(await warnings(), [])
  changeSecurity({ vm: 'on' })
  const [warning] = await warnings()
  assert.equal(warning?.critical, true)
  assert.equal(warning?.bar, "**NOT SECURE**: agents you run here don't run in the VM.")
  assert.deepEqual(warning?.fix, { label: 'Open the VM', href: 'https://openagent.build' })
  changeSecurity({ vm: 'off' })
  assert.deepEqual(await warnings(), [], 'a VM stopped is not where agents run')
})

test('a first step leads to the page /secure, until it was looked at, Secure Mode is on, or there is a VM', async () => {
  const attention = (args: Parameters<NonNullable<typeof module.hooks['app.attention']>>[0]) => module.hooks['app.attention']!(args, fakeApp())
  const steps = async () => (await attention({})).map(item => item.fix)
  assert.deepEqual(await steps(), [{ label: 'Open Security', href: '/secure' }])
  assert.deepEqual(await attention({ project: { id: 'shop', name: 'Shop', dir: '/projects/shop' } }), [], "it is the computer's, in no project")
  changeSecurity({ secureMode: true })
  assert.deepEqual(await steps(), [])
  changeSecurity({ secureMode: false, seen: true })
  assert.deepEqual(await steps(), [])
})
