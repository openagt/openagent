import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { existsSync } from 'node:fs'
import { changeSafety, safetyPath } from './safety.js'
import { fakeApp, fakeRun } from '@openagt/hooks/testing'
import { sessionStep } from '@openagt/sessions/plugin'
import { VM_LINKS, module, uninstallRefusal } from './module.js'

beforeEach(() => changeSafety({ safeMode: false, vm: undefined, seen: undefined }))

test('safe is a beta plugin kept per computer, named Safe', () => {
  assert.equal(module.name, 'safe')
  assert.deepEqual([module.plugin?.scope, module.plugin?.label], ['computer', 'Safe'])
  assert.match(module.plugin?.about ?? '', /^Beta\./)
})

test("it holds no automation: it says, in Settings › Safe, to switch them off while the VM is on", () => {
  assert.deepEqual(module.adds?.map(added => added.hook), ['session step'])
})

test('`openagent vm` is its word of the openagent command', () => {
  assert.deepEqual(module.hooks['cli.command']?.map(command => command.name), ['vm'])
})

test('`openagent --uninstall` waits while the computer has a VM, then takes off its safety file', async () => {
  assert.equal(uninstallRefusal({}), undefined)
  assert.equal(uninstallRefusal({ vm: 'deleted' }), undefined)
  for (const vm of ['on', 'off'] as const) assert.match(uninstallRefusal({ vm })!, /Delete it first: `openagent vm delete`/)
  changeSafety({ vm: 'on' })
  assert.match((await module.hooks['app.uninstall']!.check!())!, /has a VM/)
  changeSafety({ vm: 'deleted' })
  assert.equal(await module.hooks['app.uninstall']!.check!(), undefined)
  await module.hooks['app.uninstall']!.remove!()
  assert.equal(existsSync(safetyPath()), false)
})

test("in the VM, each run's agent is told the address the person opens what it runs at; elsewhere, nothing", async () => {
  const [step] = sessionStep.of(module)
  const told = async () => {
    const ctx = fakeRun()
    await step!.run(ctx)
    return ctx.context.map(part => part.text)
  }
  assert.deepEqual(await told(), [])
  changeSafety({ vm: 'on' })
  assert.deepEqual(await told(), [], "on the computer whose VM is on, agents run at the computer's own localhost")
  changeSafety({ vm: 'inside', safeMode: true })
  assert.deepEqual(await told(), [VM_LINKS])
  assert.match(VM_LINKS, /http:\/\/127\.42\.0\.0:<port>, not at localhost/)
})

test('a first step leads to Settings › Safe, until it was looked at, Safe Mode is on, or there is a VM', async () => {
  const attention = (args: Parameters<NonNullable<typeof module.hooks['app.attention']>>[0]) => module.hooks['app.attention']!(args, fakeApp())
  const steps = async () => (await attention({})).map(item => item.fix)
  assert.deepEqual(await steps(), [{ label: 'Open Safe', settings: 'safe' }])
  assert.deepEqual(await attention({ project: { id: 'shop', name: 'Shop', dir: '/projects/shop' } }), [], "it is the computer's, in no project")
  changeSafety({ safeMode: true })
  assert.deepEqual(await steps(), [])
  changeSafety({ safeMode: false, seen: true })
  assert.deepEqual(await steps(), [])
})
