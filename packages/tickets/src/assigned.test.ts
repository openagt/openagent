import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import { dataDir, writeFileWhole, dataScopeAt } from '@openagt/local-data'
import type { ProjectRef } from '@openagt/plugins'
import { fakePlugins } from '@openagt/plugins/testing'
import type { GithubPlugin } from '@openagt/github/plugin'
import { assignedAtWork } from './assigned.js'
import { USAGE } from './cli.js'

// The update-tickets check leaves an issue to whoever works on it (#2804), as the project's plugins say who that is
// (`issueAssignedSessions`): Tickets the holders of its ticket, then and before, github-auto-reply a session started for it,
// which answers a new issue before any ticket names it (#2610). Only the agents still at work count.

const git = nodeGitRunner()

async function project(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tickets-assigned-')))
  await git(['init', '-q', '-b', 'main'], root)
  await git(['config', 'user.email', 's@s'], root)
  await git(['config', 'user.name', 's'], root)
  await writeFile(join(root, 'README.md'), '# t\n')
  await git(['add', '-A'], root)
  await git(['commit', '-q', '-m', 'init'], root)
  return root
}

test('the issues an agent at work is assigned to, as the plugins answer, each with only its agents still at work: a session that ended, or a branch, is none', async () => {
  const root = await project()
  try {
    const data = await dataDir(await dataScopeAt(root))
    const card = (status: string) => JSON.stringify({ id: 'x', startedAt: '2026-12-14T15:02:11Z', status })
    await writeFileWhole(join(data, 'sessions', 'dani', 'r-running.json'), card('running'))
    await writeFileWhole(join(data, 'sessions', 'dani', 'r-waiting.json'), card('waiting'))
    await writeFileWhole(join(data, 'sessions', 'dani', 'r-done.json'), card('done'))
    await writeFileWhole(join(data, 'sessions', 'dani', 'r-copy.json'), card('paused'))
    let asked: ProjectRef | undefined
    const issueAssignedSessions = async ({ project: of }: { project: ProjectRef }) => {
      asked = of
      return [
        { issue: 'https://github.com/o/r/issues/1', agents: ['r-running', 'r-done'] },
        { issue: 'https://github.com/o/r/issues/2', agents: ['r-done', 'agent-a-branch'] },
        { issue: 'https://github.com/o/r/issues/3', agents: ['r-waiting', 'r-copy'] },
      ]
    }
    assert.deepEqual(await assignedAtWork(root, fakePlugins<GithubPlugin>({ github: { issueAssignedSessions } }), git), [
      { issue: 'https://github.com/o/r/issues/1', agents: ['r-running'] },
      { issue: 'https://github.com/o/r/issues/3', agents: ['r-waiting', 'r-copy'] },
    ])
    assert.equal(asked?.dir, root, 'the project of the clone it runs in')
    assert.deepEqual(await assignedAtWork(root, fakePlugins<GithubPlugin>({ github: { issueAssignedSessions: async () => [] } }), git), [])
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test("outside OpenAgent no plugin answers: nobody is assigned; the command is in Tickets' usage", async () => {
  const root = await project()
  try {
    assert.deepEqual(await assignedAtWork(root, fakePlugins(), git), [])
    assert.match(USAGE, /\n {2}assigned +the issues an agent at work is assigned to/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
