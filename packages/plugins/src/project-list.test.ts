import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { COMPUTER } from '@openagt/local-data'
import { SETTINGS_FILE, settingsIn } from './settings.js'
import { memoryStore } from '@openagt/local-data/testing'
import { PROJECT_COLORS, PROJECT_REPOS_MAX } from './project-look.js'
import { PROJECTS } from './project-list.js'

test("a project's name, description, colour, picture and repos: kept when they are one, each left out on its own when not", async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  const base = { id: 'shop', path: '/work/shop', addedAt: '2026-11-27T00:00:00.000Z' }
  const saved = (record: Record<string, unknown>) => store.save(COMPUTER, { [SETTINGS_FILE]: JSON.stringify({ 'projects.list': [{ ...base, ...record }] }) })
  const logo = 'data:image/png;base64,iVBORw0KGgo='
  await saved({ label: '  Shop  ', description: '  A shop.\r\nIt sells things.  ', color: PROJECT_COLORS[2], logo, repos: ['github.com/vikejs/vike', 'github.com/me/agent', 'github.com/vikejs/vike'] })
  assert.deepEqual(await settings.get(PROJECTS), [{ ...base, label: 'Shop', description: 'A shop.\nIt sells things.', color: PROJECT_COLORS[2], logo, repos: ['github.com/vikejs/vike', 'github.com/me/agent'] }])
  // What is not one goes, and the record stays: a name of two lines or too long, a description too long or with a tab, a colour off the list, a picture of another kind or too big, a repo that is no address.
  for (const bad of [
    { label: 'a\nb', description: 'a\tb', color: '#123456', logo: 'data:image/svg+xml;base64,PHN2Zz4=', repos: 'github.com/me/agent' },
    { label: 'x'.repeat(61), description: 'x'.repeat(501), color: 7, logo: `data:image/png;base64,${'A'.repeat(64 * 1024)}`, repos: ['/work/agent', 'GitHub.com/Me/Agent', 'https://github.com/me/agent', 'github.com/me/agent.git', 3] },
    { label: '   ', description: ' \n ', logo: 'https://example.com/logo.png', repos: [] },
  ]) {
    await saved(bad)
    assert.deepEqual(await settings.get(PROJECTS), [base], JSON.stringify(bad).slice(0, 80))
  }
  await saved({ repos: Array.from({ length: 30 }, (_, i) => `github.com/me/repo-${i}`) })
  assert.equal((await settings.get(PROJECTS))[0]?.repos?.length, PROJECT_REPOS_MAX)
})
