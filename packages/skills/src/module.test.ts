import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CLI_BIN_DIR, nodeGitRunner, createCheckout, HARNESS_SKILL_DIRS, openInFolder } from '@openagt/git-branches'
import type { AppContext, ProjectRef } from '@openagt/hooks'
import { fakeRun } from '@openagt/hooks/testing'
import { INSTALLED_SKILLS, PROJECT_SWITCHES } from './installed.js'
import { skillsModule } from './module.js'

const git = nodeGitRunner()
const run = promisify(execFile)
const commit = (repo: string, message: string) => git(['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message], repo)

/** A package with a skill's text and the command the text teaches. */
async function skillPackage(root: string, name: string): Promise<string> {
  const dir = join(root, name)
  await mkdir(join(dir, 'bin'), { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: `@openagt/skill-${name}`, bin: { [name]: `bin/${name}` } }))
  await writeFile(join(dir, 'bin', name), '#!/bin/sh\n')
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} it.\n---\n`)
  return dir
}

test("a run's skills are linked into its checkout for every coding agent, with the command each teaches, hidden from git; the project's own skill of a name and the ones the run leaves out are its own", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-module-')))
  const repo = join(base, 'repo')
  try {
    await mkdir(repo)
    await git(['init', '-q', '-b', 'main'], repo)
    await mkdir(join(repo, '.agents', 'skills', 'deploy'), { recursive: true })
    await writeFile(join(repo, '.agents', 'skills', 'deploy', 'SKILL.md'), '---\nname: deploy\n---\n')
    await mkdir(join(repo, '.agents', 'skills', 'tickets'), { recursive: true })
    await writeFile(join(repo, '.agents', 'skills', 'tickets', 'SKILL.md'), '---\nname: tickets\n---\nThe project\'s own.\n')
    await git(['add', '-A'], repo)
    await commit(repo, 'init')
    const [queue, tickets] = await Promise.all([skillPackage(base, 'queue'), skillPackage(base, 'tickets')])
    const { path: checkout } = await createCheckout(repo, { agentId: 'a1' })
    const project: ProjectRef = { id: 'shop', name: 'shop', dir: repo }
    const step = skillsModule().hooks['run.step']![0]!
    const ctx = fakeRun({ project, workspace: checkout, options: { skills: { project: ['tickets'] } }, skills: [{ name: 'queue', dir: pathToFileURL(`${queue}/`), command: 'queue' }, { name: 'tickets', dir: tickets, command: 'tickets' }] })
    await step.run(ctx)

    for (const dir of HARNESS_SKILL_DIRS) assert.match(await readFile(join(checkout, dir, 'queue', 'SKILL.md'), 'utf8'), /^name: queue$/m, `${dir} has the module's skill`)
    // With its command on the agent's PATH, from its package's folder, the branches skill's too; nothing of it in the checkout.
    const path = ctx.env['PATH']!.split(delimiter)
    assert.deepEqual(path.slice(0, 3), [CLI_BIN_DIR.replace(/[\\/]$/, ''), join(queue, 'bin'), join(tickets, 'bin')])
    assert.equal(await lstat(join(checkout, 'node_modules')).then(() => true, () => false), false, 'nothing in the checkout a package manager rewrites')
    assert.match(await readFile(join(checkout, '.agents', 'skills', 'tickets', 'SKILL.md'), 'utf8'), /The project's own/, "a project's own skill of the name stays")
    assert.equal(await lstat(join(checkout, '.agents', 'skills', 'deploy')).then(() => true, () => false), false, 'a skill of its own the run leaves out is out of its checkout')
    assert.equal((await git(['status', '--porcelain'], checkout)).trim(), '', 'nothing to commit')
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test("a run's commands still run after the project installs its packages: they are on its agent's PATH, not in the checkout's node_modules", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-path-')))
  const repo = join(base, 'repo')
  try {
    await mkdir(repo)
    await git(['init', '-q', '-b', 'main'], repo)
    await writeFile(join(repo, 'package.json'), '{"name":"shop","private":true}\n')
    await git(['add', '-A'], repo)
    await commit(repo, 'init')
    const tickets = await skillPackage(base, 'tickets')
    await writeFile(join(tickets, 'bin', 'tickets'), '#!/bin/sh\necho "the tickets of $PWD"\n')
    await chmod(join(tickets, 'bin', 'tickets'), 0o755)
    const { path: checkout } = await createCheckout(repo, { agentId: 'a1' })
    const ctx = fakeRun({ project: { id: 'shop', name: 'shop', dir: repo }, workspace: checkout, skills: [{ name: 'tickets', dir: tickets, command: 'tickets' }] })
    await skillsModule().hooks['run.step']![0]!.run(ctx)
    // What `pnpm install` (or npm, yarn, bun) does to the folder: written anew, nothing of ours kept.
    await rm(join(checkout, 'node_modules'), { recursive: true, force: true })
    await mkdir(join(checkout, 'node_modules', '.bin'), { recursive: true })
    const env = { ...process.env, ...ctx.env }
    const ran = await run('sh', ['-c', 'tickets && command -v branches'], { cwd: checkout, env })
    assert.equal(ran.stdout, `the tickets of ${checkout}\n${join(CLI_BIN_DIR, 'branches')}\n`)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test("the skills of the run's copies of other repositories are linked beside the run's own; a skill of a name already there, a module's or the project's, wins", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-copies-')))
  const had = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = base
  const id = '2026-11-26T05-00-00-000Z'
  const folder = join(base, 'openagent-sessions', id)
  try {
    const site = join(folder, 'site')
    await mkdir(site, { recursive: true })
    await git(['init', '-q', '-b', 'main'], site)
    for (const [dir, name, text] of [['.claude/skills', 'lint', 'the copy\'s lint'], ['.agents/skills', 'queue', 'the copy\'s queue']] as const) {
      await mkdir(join(site, dir, name), { recursive: true })
      await writeFile(join(site, dir, name, 'SKILL.md'), `---\nname: ${name}\n---\n${text}\n`)
    }
    // A folder with no SKILL.md is no skill.
    await mkdir(join(site, '.claude', 'skills', 'notes'), { recursive: true })
    const queue = await skillPackage(base, 'queue')
    const step = skillsModule().hooks['run.step']![0]!
    await step.run(fakeRun({ id, workspace: folder, skills: [{ name: 'queue', dir: pathToFileURL(`${queue}/`), command: 'queue' }] }))
    for (const dir of HARNESS_SKILL_DIRS) {
      assert.match(await readFile(join(folder, dir, 'lint', 'SKILL.md'), 'utf8'), /the copy's lint/, `${dir} has the copy's skill`)
      assert.match(await readFile(join(folder, dir, 'queue', 'SKILL.md'), 'utf8'), /^name: queue$/m, `${dir}: the module's skill of the name wins`)
      assert.doesNotMatch(await readFile(join(folder, dir, 'queue', 'SKILL.md'), 'utf8'), /the copy's queue/)
      assert.equal(await lstat(join(folder, dir, 'notes')).then(() => true, () => false), false)
    }
  } finally {
    if (had === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = had
    await rm(base, { recursive: true, force: true })
  }
})

test("the skills installed on the computer are linked beside the modules' as the run's picks say over each one's default in its project; a module's skill of a name, and the project's own, win", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-installed-module-')))
  const repo = join(base, 'repo')
  const installed = join(base, 'installed')
  try {
    await mkdir(repo)
    await git(['init', '-q', '-b', 'main'], repo)
    await mkdir(join(repo, '.agents', 'skills', 'deploy'), { recursive: true })
    await writeFile(join(repo, '.agents', 'skills', 'deploy', 'SKILL.md'), "---\nname: deploy\n---\nThe project's own.\n")
    await git(['add', '-A'], repo)
    await commit(repo, 'init')
    for (const name of ['style', 'notes', 'tone', 'plain', 'deploy', 'queue']) {
      await mkdir(join(installed, name), { recursive: true })
      await writeFile(join(installed, name, 'SKILL.md'), `---\nname: ${name}\ndescription: The installed ${name}.\n---\n`)
    }
    const queue = await skillPackage(base, 'queue')
    const { path: checkout } = await createCheckout(repo, { agentId: 'a1' })
    const ctx = fakeRun({ project: { id: 'shop', name: 'shop', dir: repo }, workspace: checkout, options: { skills: { installed: { notes: true, style: false } } }, skills: [{ name: 'queue', dir: queue, command: 'queue' }] })
    const skill = (name: string, on: boolean) => ({ name, description: `The installed ${name}.`, on, at: '2026-12-18T12:00:00.000Z' })
    // `gone` is listed, its folder is not there: nothing is linked for it.
    await ctx.settings.set(INSTALLED_SKILLS, [skill('style', true), skill('notes', false), skill('tone', false), skill('plain', true), skill('deploy', true), skill('queue', true), skill('gone', true)])
    // The project's own switches: over each one's default, under the run's picks.
    await ctx.settings.set(PROJECT_SWITCHES, { tone: true, plain: false, notes: false }, ctx.project)
    await skillsModule({ installed }).hooks['run.step']![0]!.run(ctx)
    const text = (dir: string, name: string) => readFile(join(checkout, dir, name, 'SKILL.md'), 'utf8').catch(() => undefined)
    for (const dir of HARNESS_SKILL_DIRS) {
      assert.match((await text(dir, 'tone')) ?? '', /The installed tone/, `${dir}: off by default, on in the project`)
      assert.equal(await text(dir, 'plain'), undefined, `${dir}: on by default, off in the project`)
      assert.match((await text(dir, 'notes')) ?? '', /The installed notes/, `${dir}: off by default and in the project, on by the run's pick`)
      assert.equal(await text(dir, 'style'), undefined, `${dir}: on by default, off by the run's pick`)
      assert.equal(await text(dir, 'gone'), undefined)
      assert.doesNotMatch((await text(dir, 'queue')) ?? '', /The installed queue/, `${dir}: the module's skill of the name wins`)
    }
    assert.match((await text('.agents/skills', 'deploy')) ?? '', /The project's own/, "the project's own skill of the name wins")
    assert.equal((await git(['status', '--porcelain'], checkout)).trim(), '', 'nothing to commit')
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test("a run in the project's own folder has its skills in a folder of its own, the branches skill among them; the project's folder gets none, and its own skill of a name is not doubled", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-module-')))
  const repo = join(base, 'repo')
  try {
    await mkdir(join(repo, '.claude', 'skills', 'tickets'), { recursive: true })
    await git(['init', '-q', '-b', 'main'], repo)
    await writeFile(join(repo, '.claude', 'skills', 'tickets', 'SKILL.md'), '---\nname: tickets\n---\nThe project\'s own.\n')
    await git(['add', '-A'], repo)
    await commit(repo, 'init')
    const [queue, tickets] = await Promise.all([skillPackage(base, 'queue'), skillPackage(base, 'tickets')])
    const own = await openInFolder(repo, 'a1')
    const ctx = fakeRun({ id: 'a1', project: { id: 'shop', name: 'shop', dir: repo }, workspace: repo, options: { 'git-branches': { worksIn: 'folder' } }, skills: [{ name: 'queue', dir: pathToFileURL(`${queue}/`), command: 'queue' }, { name: 'tickets', dir: tickets, command: 'tickets' }] })
    await skillsModule().hooks['run.step']![0]!.run(ctx)
    const there = (...path: string[]) => lstat(join(...path)).then(() => true, () => false)
    for (const dir of HARNESS_SKILL_DIRS) for (const name of ['queue', 'branches']) assert.equal(await there(own, dir, name), true, `${dir}/${name}`)
    assert.deepEqual([await there(own, '.claude', 'skills', 'tickets'), await there(own, '.agents', 'skills', 'tickets')], [false, true])
    assert.ok(ctx.env['PATH']!.split(delimiter).includes(join(queue, 'bin')))
    assert.deepEqual([await there(repo, '.agents'), await there(repo, '.claude', 'skills', 'queue'), (await git(['status', '--porcelain'], repo)).trim()], [false, false, ''])
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test("a project removed with its files has the rules hiding its sessions' skills lifted, every module's; removed without them, it keeps them", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-removed-')))
  const repo = join(base, 'repo')
  try {
    await mkdir(repo)
    await git(['init', '-q', '-b', 'main'], repo)
    await writeFile(join(repo, 'README.md'), 'hi\n')
    await git(['add', '-A'], repo)
    await commit(repo, 'init')
    const queue = { name: 'queue', dir: pathToFileURL(`${await skillPackage(base, 'queue')}/`), command: 'queue' }
    const project: ProjectRef = { id: 'shop', name: 'shop', dir: repo }
    const exclude = join(repo, '.git', 'info', 'exclude')
    await writeFile(exclude, `/mine.txt\n${HARNESS_SKILL_DIRS.map(dir => `/${dir}/queue\n`).join('')}`)
    const rules = async () => (await readFile(exclude, 'utf8')).trim().split('\n').length
    const asked: unknown[] = []
    const app = { skills: async (...args: unknown[]) => (asked.push(args), [queue]) } as unknown as AppContext
    const removed = skillsModule().hooks['app.lifecycle']!.projectRemoved!
    await removed(project, app, { files: false })
    assert.equal(await rules(), 1 + HARNESS_SKILL_DIRS.length)
    await removed(project, app, { files: true })
    assert.equal(await readFile(exclude, 'utf8'), '/mine.txt\n', "the person's own rule stays")
    assert.deepEqual(asked, [[{ project }, { every: true }]])
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
