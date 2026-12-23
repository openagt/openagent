import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git-branches'
import { projectDataDir, writeFileWhole } from '@openagt/store-filesystem'
import plugin from './plugin.js'

test('the tickets give their runs their skill with its command, and the commands about them, each a folder holding its SKILL.md', async () => {
  const skills = await plugin.hooks['run.skills']!({})
  assert.deepEqual(
    skills.map(skill => [skill.name, skill.command]),
    [['tickets', 'tickets'], ['plan', undefined], ['plan-tickets', undefined], ['triage', undefined], ['update-tickets', undefined], ['suggest-tickets-to-work-on', undefined]],
  )
  for (const skill of skills) {
    const text = await readFile(new URL('SKILL.md', skill.dir), 'utf8')
    assert.match(text, new RegExp(`^---\\nname: ${skill.name}\\n`), `${skill.name}'s own text`)
  }
})

test('a pull request merged closes the tickets it closes, there and then (#3003)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tickets-plugin-')))
  try {
    const git = nodeGitRunner()
    await git(['init', '-q', '-b', 'main'], root)
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], root)
    const project = { id: 'shop-1', name: 'shop', dir: root }
    const tickets = join(await projectDataDir(root), 'tickets')
    await writeFileWhole(join(tickets, '2026-12-23_fix.md'), '# Fix\n')
    await writeFileWhole(join(tickets, '2026-12-23_other.md'), '# Other\n')
    const request = { number: 7, url: 'https://github.com/o/r/pull/7', body: 'Closes tickets/2026-12-23_fix.md' }
    assert.deepEqual(await plugin.hooks['request.merged']!({ project, request, openedBy: async () => false }), ['2026-12-23_fix.md'])
    assert.deepEqual(await plugin.hooks['request.merged']!({ project, request, openedBy: async () => false }), [], 'closed already')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
