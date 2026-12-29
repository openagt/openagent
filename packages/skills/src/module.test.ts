import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { excludeFromGit, nodeGitRunner } from '@openagt/git'
import { CLI_BIN_DIR, createCheckout } from '@openagt/git-branches'
import { memoryStore } from '@openagt/local-data/testing'
import { createPlugins } from '@openagt/plugins'
import { fakeRun } from '@openagt/sessions/testing'
import skills from './module.js'
import type { RunSkills } from './plugin.js'

// skills' part of a session: what the modules on for it give, linked where it works, and the rules hiding the links taken back.

test("a session gets the skills of the modules on for it, asked for its agent, linked once its folder is made, with their commands on its PATH; a removed project loses the rules that hid them, a plugin's that is off too", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-session-')))
  const git = nodeGitRunner()
  try {
    const repo = join(base, 'repo')
    await mkdir(repo)
    await git(['init', '-q', '-b', 'main'], repo)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], repo)
    const giving = (name: string, plugin: boolean, asks: RunSkills) => ({ module: { name, ...(plugin ? { plugin: { scope: 'project' as const } } : {}), skills: { runSkills: asks } } })
    const dir = async (name: string): Promise<string> => {
      const folder = join(base, name)
      await mkdir(folder)
      await writeFile(join(folder, 'SKILL.md'), `---\nname: ${name}\n---\n`)
      return folder
    }
    const [queue, ask, off] = [await dir('queue'), await dir('ask'), await dir('off')]
    const plugins = createPlugins(
      [giving('queue', false, () => [{ name: 'queue', dir: queue }]), giving('ask', false, ({ agent }) => (agent?.ownQuestionTool ? [] : [{ name: 'ask', dir: ask }])), giving('off', true, () => [{ name: 'off', dir: off }])],
      { store: memoryStore() },
    )
    const project = { id: 'shop', name: 'shop', dir: repo }
    const linked = async (id: string, agent: { id: string; ownQuestionTool?: boolean }) => {
      const { path: workspace } = await createCheckout(repo, { agentId: id })
      const ctx = fakeRun({ id, project, workspace, agent, plugins })
      await skills.sessions.afterFolder!(ctx)
      assert.ok(ctx.env['PATH']?.startsWith(CLI_BIN_DIR.replace(/[\\/]$/, '')), 'the commands are on its PATH')
      const there = (name: string) => lstat(join(workspace, '.claude', 'skills', name)).then(() => true, () => false)
      const names = await Promise.all(['queue', 'ask', 'off'].map(there))
      await git(['worktree', 'remove', '--force', workspace], repo)
      return names
    }
    assert.deepEqual(await linked('a1', { id: 'codex' }), [true, true, false])
    assert.deepEqual(await linked('a2', { id: 'claude-code', ownQuestionTool: true }), [true, false, false])

    for (const name of ['queue', 'off', 'mine']) await excludeFromGit(repo, `/.claude/skills/${name}`)
    await skills.sessions.projectCleaned!(project, plugins)
    const rules = await readFile(join(repo, '.git', 'info', 'exclude'), 'utf8')
    assert.deepEqual(['queue', 'off', 'mine'].filter(name => rules.includes(`/.claude/skills/${name}`)), ['mine'], "a rule that is no module's stays")
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
