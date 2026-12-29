import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git'
import { dataScopeAt, dataDir, writeFileWhole } from '@openagt/local-data'
import plugin from './plugin.js'

test('the tickets give their runs their skill and the queue\'s, each with its command, and the commands about them, each a folder holding its SKILL.md', async () => {
  const skills = await plugin.skills.runSkills!({})
  assert.deepEqual(
    skills.map(skill => [skill.name, skill.command]),
    [['tickets', 'tickets'], ['queue', 'queue'], ['plan', undefined], ['plan-tickets', undefined], ['triage', undefined], ['update-tickets', undefined], ['suggest-tickets-to-work-on', undefined], ['work-queue', undefined]],
  )
  for (const skill of skills) {
    const text = await readFile(new URL('SKILL.md', skill.dir), 'utf8')
    assert.match(text, new RegExp(`^---\\nname: ${skill.name}\\n`), `${skill.name}'s own text`)
  }
})

test("the agents assigned to a project's issues are who claimed the tickets that track them; a project with no tickets names nobody (#3003)", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tickets-plugin-')))
  try {
    const git = nodeGitRunner()
    await git(['init', '-q', '-b', 'main'], root)
    const project = { id: 'shop-1', name: 'shop', dir: root }
    assert.deepEqual(await plugin.github.issueAssignedAgents!({ project }), [])
    const tickets = join(await dataDir(await dataScopeAt(root)), 'tickets')
    await writeFileWhole(join(tickets, '2026-12-23_fix.md'), 'Issue: [#7](https://github.com/o/r/issues/7)\n\n# Fix\n')
    await writeFileWhole(join(tickets, '2026-12-23_fix.lock.md'), 'CLAIMED: run-1\n')
    assert.deepEqual(await plugin.github.issueAssignedAgents!({ project }), [{ issue: 'https://github.com/o/r/issues/7', agents: ['run-1'] }])
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('a pull request merged closes the tickets it closes, there and then (#3003)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tickets-plugin-')))
  try {
    const git = nodeGitRunner()
    await git(['init', '-q', '-b', 'main'], root)
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], root)
    const project = { id: 'shop-1', name: 'shop', dir: root }
    const tickets = join(await dataDir(await dataScopeAt(root)), 'tickets')
    await writeFileWhole(join(tickets, '2026-12-23_fix.md'), '# Fix\n')
    await writeFileWhole(join(tickets, '2026-12-23_other.md'), '# Other\n')
    const pullRequest = { number: 7, url: 'https://github.com/o/r/pull/7', body: 'Closes tickets/2026-12-23_fix.md' }
    assert.deepEqual(await plugin.github.pullRequestMerged!({ project, pullRequest, openedBy: async () => false }), ['2026-12-23_fix.md'])
    assert.deepEqual(await plugin.github.pullRequestMerged!({ project, pullRequest, openedBy: async () => false }), [], 'closed already')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test("switching Tickets on starts no agent: each of its automations starts off, until a person switches it on (#3284)", async () => {
  const scheduled: string[] = []
  for (const { name, dir } of await plugin.skills.runSkills!({})) {
    const [, head = ''] = (await readFile(new URL('SKILL.md', dir as URL), 'utf8')).split(/^---$/m)
    if (!/^schedule:$/m.test(head)) continue
    scheduled.push(name)
    assert.equal(head.match(/^ +starts-off: true$/gm)?.length, head.match(/^ +- word: /gm)?.length ?? 1, name)
  }
  assert.deepEqual(scheduled, ['plan-tickets', 'triage', 'update-tickets', 'work-queue'])
})
