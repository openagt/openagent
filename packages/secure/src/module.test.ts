import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { changeSecurity } from '@openagt/hooks'
import { fakeApp, fakeRun, memorySettings } from '@openagt/hooks/testing'
import { PAUSED, VM_LINKS, module } from './module.js'

beforeEach(() => changeSecurity({ secureMode: false, vm: undefined, automationsPaused: undefined, seen: undefined }))

test('secure is an experimental plugin kept per computer, named Secure', () => {
  assert.equal(module.name, 'secure')
  assert.deepEqual([module.plugin?.scope, module.plugin?.label], ['computer', 'Secure'])
  assert.match(module.plugin?.about ?? '', /^Experimental\./)
})

test("while the computer's VM is on, its own automations wait, until the person switches them back on", async () => {
  const limit = () => module.hooks['automation.limit']!({ dir: '/projects/shop', agent: 'claude-code', accounts: [], now: 0, settings: memorySettings() })
  assert.deepEqual(await limit(), {})
  changeSecurity({ vm: 'on', automationsPaused: true })
  assert.deepEqual(await limit(), { reason: PAUSED })
  changeSecurity({ automationsPaused: undefined })
  assert.deepEqual(await limit(), {}, 'switched back on, though the VM is on')
})

test("in the VM, each run's agent is told the address the person opens what it runs at; elsewhere, nothing", async () => {
  const [step] = module.hooks['run.step']!
  const told = async () => {
    const ctx = fakeRun()
    await step!.run(ctx)
    return ctx.context.map(part => part.text)
  }
  assert.deepEqual(await told(), [])
  changeSecurity({ vm: 'on' })
  assert.deepEqual(await told(), [], "on the computer whose VM is on, agents run at the computer's own localhost")
  changeSecurity({ vm: 'inside', secureMode: true })
  assert.deepEqual(await told(), [VM_LINKS])
  assert.match(VM_LINKS, /http:\/\/127\.42\.0\.0:<port>, not at localhost/)
})

test('a first step leads to the page /secure, until it was looked at, Secure Mode is on, or there is a VM', async () => {
  const attention = (args: Parameters<NonNullable<typeof module.hooks['app.attention']>>[0]) => module.hooks['app.attention']!(args, fakeApp())
  const steps = async () => (await attention({})).map(item => item.fix)
  assert.deepEqual(await steps(), [{ label: 'Open Secure', href: '/secure' }])
  assert.deepEqual(await attention({ project: { id: 'shop', name: 'Shop', dir: '/projects/shop' } }), [], "it is the computer's, in no project")
  changeSecurity({ secureMode: true })
  assert.deepEqual(await steps(), [])
  changeSecurity({ secureMode: false, seen: true })
  assert.deepEqual(await steps(), [])
})
