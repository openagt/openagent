import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { GitBranchesPlugin } from '@openagt/git-branches/plugin'
import { fakePlugins } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { people } from './server.js'

test("the people of any project on the list are asked of its own git host, wherever the call is made: a project where the plugin is off has its sessions in the list of every project's too", async () => {
  const asked: [string, readonly string[]][] = []
  const host = rpcHost({
    projects: async () => [{ id: 'shop', name: 'shop', dir: '/work/shop' }, { id: 'blog', name: 'blog', dir: '/work/blog' }],
    plugins: fakePlugins<GitBranchesPlugin>({ 'git-branches': { accounts: { people: async (dir, emails) => (asked.push([dir, emails]), [{ email: 'ada@x.dev', login: 'ada' }]) } } }),
  })
  assert.deepEqual(await people(host, { project: 'blog', emails: ['ada@x.dev', 7 as unknown as string] }), [{ email: 'ada@x.dev', login: 'ada' }])
  assert.deepEqual(asked, [['/work/blog', ['ada@x.dev']]])
  assert.deepEqual(await people(host, { project: 'gone', emails: ['ada@x.dev'] }), [])
})
