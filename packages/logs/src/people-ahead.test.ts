import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { GitBranchesPlugin } from '@openagt/git-branches/plugin'
import { fakePlugins } from '@openagt/plugins/testing'
import { pluginsWithSessions, runSummary } from '@openagt/sessions/testing'
import { fakeApp } from '@openagt/ui/testing'
import { readPeopleAhead } from './people-ahead.js'

test("as the app starts, each project's git host is asked once who the people of its sessions are; a project whose sessions cannot be listed stops no other", async () => {
  const asked: [string, readonly string[]][] = []
  const project = (id: string) => ({ id, name: id, dir: `/work/${id}` })
  await readPeopleAhead(
    fakeApp({ projects: async () => [project('broken'), project('shop'), project('quiet')], plugins: pluginsWithSessions<GitBranchesPlugin>({ list: async of => {
        if (of?.id === 'broken') throw new Error('its host is away')
        return of?.id === 'shop' ? [runSummary({ person: 'ada@x.dev' }), runSummary({ person: 'rom@y.dev' }), runSummary({ person: 'ada@x.dev' }), runSummary()] : []
      } }, { 'git-branches': { accounts: { people: async (dir, emails) => (asked.push([dir, emails]), []) } } }) }),
  )
  assert.deepEqual(asked, [['/work/shop', ['ada@x.dev', 'rom@y.dev']]])
})
