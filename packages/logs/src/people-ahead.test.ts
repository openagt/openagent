import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { GitPlugin } from '@openagt/git/plugin'
import { fakePlugins } from '@openagt/plugins/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import { fakeApp } from '@openagt/ui/testing'
import { readPeopleAhead } from './people-ahead.js'

test("as the app starts, each project's git host is asked once who the people of its sessions are; a project whose sessions cannot be listed stops no other", async () => {
  const asked: [string, readonly string[]][] = []
  const project = (id: string) => ({ id, name: id, dir: `/work/${id}` })
  await readPeopleAhead(
    fakeApp({ projects: async () => [project('broken'), project('shop'), project('quiet')], plugins: pluginsWithSessions<GitPlugin>({ list: async of => {
        if (of?.id === 'broken') throw new Error('its host is away')
        return of?.id === 'shop' ? [sessionSummary({ person: 'ada@x.dev' }), sessionSummary({ person: 'rom@y.dev' }), sessionSummary({ person: 'ada@x.dev' }), sessionSummary()] : []
      } }, { git: { accounts: { people: async (dir, emails) => (asked.push([dir, emails]), []) } } }) }),
  )
  assert.deepEqual(asked, [['/work/shop', ['ada@x.dev', 'rom@y.dev']]])
})
