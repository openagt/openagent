import '../../../scripts/only-by-test-node.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RpcComputerHost } from '@openagt/ui/rpc'
import { computerRpcHost } from '@openagt/ui/testing'
import { fakePlugins } from '@openagt/plugins/testing'
import { changeSafety, readSafety } from './safety.js'
import { ghLogout, remove, resize, setSafeMode, setUp, start, stop, warnings, withLogouts } from './server.js'

test("on a computer shared by a team, only its owners switch Safe Mode and set up, start, stop, resize or delete the VM", async () => {
  const member = { caller: { login: 'bob', owner: false, owners: ['ann', 'cy'] } } as unknown as RpcComputerHost
  const size = { cpus: 2, memory: 4, disk: 20 }
  const before = readSafety()
  const answers = await Promise.all([setSafeMode(member, { on: !before.safeMode }), setUp(member, { size, password: 'x' }), start(member, {}), stop(member, {}), resize(member, { size }), remove(member, {})])
  for (const answer of answers) assert.deepEqual(answer, { ok: false, error: 'Only @ann or @cy can change this.' })
  assert.deepEqual(readSafety(), before, 'nothing was changed')
  const owner = { caller: { login: 'cy', owner: true, owners: ['ann', 'cy'] } } as unknown as RpcComputerHost
  assert.deepEqual(await setSafeMode(owner, { on: !before.safeMode }), { ok: true }, 'an owner who is not the first changes it')
  assert.equal(readSafety().safeMode, !before.safeMode)
  changeSafety(before)
})

test("with Safe Mode off, the red bar's read asks for no account and says the VM's warning; Settings › Safe's asks", async () => {
  changeSafety({ safeMode: false, vm: 'on' })
  let asked = 0
  // Refused at the accounts, the first thing asked for: no look goes on to this computer's own logins.
  const host = computerRpcHost({ plugins: { ...fakePlugins(), on: async () => (asked++, Promise.reject(new Error('refused'))) } })
  const bar = await warnings(host, {})
  assert.deepEqual([bar.items.map(item => item.id), bar.whole, asked], [['outside-vm'], true, 0])
  const page = await warnings(host, { page: true })
  assert.deepEqual([page.items.map(item => item.id), page.whole, asked], [['outside-vm'], false, 1])
  changeSafety({ vm: undefined })
})

test("the warning that `gh` is signed in has \"Log out\" for whoever is alone here, the one whose account it is and an owner; anyone else's press is refused", async () => {
  const items = [{ id: 'gh:Ann', critical: true as const, words: 'Agents can use @Ann' }, { id: 'ssh:ann', words: 'Agents can use @ann' }]
  const team = (login: string, owner: boolean) => ({ login, owner, owners: ['cy'] })
  const fixed = (caller?: ReturnType<typeof team>) => withLogouts(items, caller).map(item => item.fix)
  const logOut = { label: 'Log out', action: 'gh-logout' }
  assert.deepEqual(fixed(), [logOut, undefined])
  assert.deepEqual(fixed(team('ann', false)), [logOut, undefined], 'their own, whatever its case')
  assert.deepEqual(fixed(team('cy', true)), [logOut, undefined])
  assert.deepEqual(fixed(team('bob', false)), [undefined, undefined])
  const bob = { caller: team('bob', false) } as unknown as RpcComputerHost
  assert.deepEqual(await ghLogout(bob, { login: 'ann' }), { ok: false, error: 'Only @ann or @cy can log it out.' })
  assert.deepEqual(await ghLogout(bob, { login: 'Cy' }), { ok: false, error: 'Only @Cy can log it out.' }, 'an owner is named once')
})
