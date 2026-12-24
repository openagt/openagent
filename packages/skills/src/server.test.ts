import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { PICKED_PROFILE, PROFILES } from '@openagt/hooks'
import { rpcKind, type ModuleOn } from '@openagt/hooks/rpc'
import { memorySettings, rpcHost } from '@openagt/hooks/testing'
import { INSTALLED_SKILLS } from './installed.js'
import { commands, installedSkills, installSkill, projectInstalled, removeSkill, skillChoices, skillStanding, switchSkill, updateSkill } from './server.js'
import { commitFiles, skillsRepo } from './test-repo.js'

// What the gear's Skills line picks from, and the commands the message box offers, as skills'
// server part reads them: the modules on as the host says them, the profiles in a memory store,
// the project's own skills in a real repository.

const git = async (root: string, ...args: string[]): Promise<string> =>
  (await promisify(execFile)('git', ['-c', 'user.name=tester', '-c', 'user.email=tester@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root })).stdout

async function skill(root: string, name: string, command: boolean): Promise<void> {
  await mkdir(join(root, '.agents', 'skills', name), { recursive: true })
  await writeFile(join(root, '.agents', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} it.\n${command ? 'disable-model-invocation: true\n' : ''}---\nDo it.\n`)
}

/** A repository on `main`, with an origin whose default branch is it. */
async function repository(): Promise<{ root: string; done: () => Promise<void> }> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-skills-server-')))
  const root = join(dir, 'shop')
  const origin = join(dir, 'origin.git')
  await mkdir(root)
  await git(dir, 'init', '-q', '--bare', '-b', 'main', origin)
  await git(root, 'init', '-q', '-b', 'main')
  await git(root, 'commit', '-q', '--allow-empty', '-m', 'first')
  await git(root, 'remote', 'add', 'origin', origin)
  await git(root, 'push', '-q', 'origin', 'main')
  await git(root, 'fetch', '-q', 'origin')
  await git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  return { root, done: () => rm(dir, { recursive: true, force: true }) }
}

const MODULES: ModuleOn[] = [
  { name: 'github', label: 'Github', plugin: false, skills: ['github'], steps: true },
  { name: 'git-branches', label: 'Git-branches', plugin: false, skills: [], steps: true },
  { name: 'ask', label: 'Ask', plugin: true, skills: ['ask'], steps: false },
  { name: 'notify', label: 'Notify', plugin: true, skills: [], steps: true },
  { name: 'notifications-browser', label: 'Notifications-browser', plugin: true, skills: [], steps: false },
]

test('the reads only read; installing, updating, removing and switching act', () => {
  for (const fn of [skillChoices, commands, installedSkills, projectInstalled, skillStanding]) assert.equal(rpcKind(fn), 'read')
  for (const fn of [installSkill, updateSkill, removeSkill, switchSkill]) assert.equal(rpcKind(fn), 'act')
})

test("a session picks from the plugins on that give its runs a skill or a step; the core modules' skills are no pick; the project's own skills, committed, are listed", async () => {
  const { root, done } = await repository()
  try {
    await skill(root, 'plan', true)
    await skill(root, 'style', false)
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'skills')
    await git(root, 'push', '-q', 'origin', 'main')
    const asked: unknown[] = []
    const host = rpcHost({ root, modulesOn: async opts => (asked.push(opts), MODULES) })
    const choices = await skillChoices(host, {})
    assert.deepEqual(choices, { core: ['github'], plugins: [{ name: 'ask', label: 'Ask', skills: ['ask'] }, { name: 'notify', label: 'Notify', skills: [] }], project: ['plan', 'style'], installed: [], profile: {} })
    // A profile's editor asks for every plugin, off ones too.
    await skillChoices(host, { every: true })
    assert.deepEqual(asked, [{ every: false }, { every: true }])
    // With no project, no project skills.
    assert.deepEqual((await skillChoices(rpcHost({ root, project: async () => undefined, modulesOn: async () => MODULES }), {})).project, [])
  } finally {
    await done()
  }
})

test('what the profile in force has of the skills: the one named, else the one picked for every next run, else Default', async () => {
  const settings = memorySettings()
  await settings.set(PROFILES, [
    { id: 'quiet', name: 'Quiet', options: { skills: { project: 'none' } } },
    { id: 'lean', name: 'Lean', options: { plugins: { without: ['ask'] } } },
    { id: 'styled', name: 'Styled', options: { skills: { installed: { style: false } } } },
  ])
  const host = rpcHost({ settings, project: async () => undefined })
  assert.deepEqual((await skillChoices(host, {})).profile, {}, 'Default, as built in')
  await settings.set(PICKED_PROFILE, 'lean')
  assert.deepEqual((await skillChoices(host, {})).profile, { without: ['ask'] })
  assert.deepEqual((await skillChoices(host, { profile: 'quiet' })).profile, { project: 'none' })
  assert.deepEqual((await skillChoices(host, { profile: 'default' })).profile, {})
  assert.deepEqual((await skillChoices(host, { profile: 'gone' })).profile, {}, 'a profile not here is Default')
  assert.deepEqual((await skillChoices(host, { profile: 'styled' })).profile, { installed: { style: false } })
})

test("the skills installed on the computer, each with its default, are among what the Skills line picks from, and what the page lists", async () => {
  const settings = memorySettings()
  const style = { name: 'style', description: 'How to write.', on: true, source: { address: 'https://github.com/me/skills/tree/main/style', commit: 'a'.repeat(40) }, at: '2026-12-18T12:00:00.000Z' }
  const notes = { name: 'notes', description: 'Notes.', on: false, at: '2026-12-18T12:00:00.000Z' }
  await settings.set(INSTALLED_SKILLS, [style, notes])
  const host = rpcHost({ settings, project: async () => undefined })
  assert.deepEqual((await skillChoices(host, {})).installed, [{ name: 'style', on: true }, { name: 'notes', on: false }])
  assert.deepEqual(await installedSkills(host, {}), { skills: [{ ...style, differs: [] }, { ...notes, differs: [] }] })
  assert.deepEqual(await switchSkill(host, { name: 'notes', on: true }), { ok: true })
  assert.deepEqual(await switchSkill(host, { name: 'notes', on: 'yes' }), { ok: false, error: 'Name an installed skill, and say on or off.' })
  assert.equal((await settings.get(INSTALLED_SKILLS))[1]!.on, true)
})

test("switched in a project, an installed skill is the project's: its Skills tab and its Skills line have it, and Settings › Skills names the project (#3062)", async () => {
  const settings = memorySettings()
  const notes = { name: 'notes', description: 'Notes.', on: false, at: '2026-12-18T12:00:00.000Z' }
  await settings.set(INSTALLED_SKILLS, [notes])
  const shop = { id: 'shop', name: 'shop', dir: '/work/shop' }
  const site = { id: 'site', name: 'site', dir: '/work/site' }
  const at = (project?: typeof shop) => rpcHost({ settings, projects: async () => [shop, site], project: async () => project })
  assert.deepEqual(await switchSkill(at(shop), { name: 'notes', on: true }), { ok: true })
  assert.deepEqual(await installedSkills(at(), {}), { skills: [{ ...notes, differs: ['shop'] }] })
  assert.deepEqual(await projectInstalled(at(shop), {}), { skills: [{ ...notes, on: true, everywhere: false }] })
  assert.deepEqual(await projectInstalled(at(site), {}), { skills: [{ ...notes, on: false, everywhere: false }] })
  assert.deepEqual((await skillChoices(at(shop), {})).installed, [{ name: 'notes', on: true }])
  assert.deepEqual((await skillChoices(at(), {})).installed, [{ name: 'notes', on: false }], 'a session with no project, and a profile for any, have every project\'s')
})

test("installing takes no name of OpenAgent's own skills, a module's on or off or the branches skill, and asks whether every agent gets it", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'openagent-skills-install-')))
  const had = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const asked: unknown[] = []
    const host = rpcHost({ project: async () => undefined, modulesOn: async opts => (asked.push(opts), MODULES) })
    const said = async (input: object): Promise<string> => {
      const answer = await installSkill(host, input)
      return answer.ok ? `installed ${answer.skill.name}` : answer.error
    }
    assert.match(await said({ text: '---\nname: ask\ndescription: Mine.\n---\n', on: true }), /ask is the name of one of OpenAgent's own skills/)
    assert.deepEqual(asked, [{ every: true }], "every module's skill, the plugins off too")
    assert.match(await said({ text: '---\nname: branches\ndescription: Mine.\n---\n', on: true }), /branches is the name of one of OpenAgent's own skills/)
    assert.equal(await said({ text: '---\nname: style\ndescription: Mine.\n---\n' }), 'Say whether every agent gets the skill by default.')
    assert.equal(await said({ on: true }), 'Give the address of a skill on GitHub, or paste its SKILL.md.')
    assert.equal(await said({ text: '---\nname: style\ndescription: Mine.\n---\n', on: false }), 'installed style')
    assert.equal(await readFile(join(home, 'openagent-computer', 'skills', 'style', 'SKILL.md'), 'utf8'), '---\nname: style\ndescription: Mine.\n---\n')
    assert.deepEqual(await removeSkill(host, { name: 'style' }), { ok: true })
    assert.deepEqual((await installedSkills(host, {})).skills, [])
    assert.deepEqual(await removeSkill(host, { name: '../x' }), { ok: false, error: 'Skills are named by their names.' })
    assert.deepEqual(await updateSkill(host, { name: 'style' }), { ok: false, error: 'No skill named style is installed.' })
  } finally {
    if (had === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = had
    await rm(home, { recursive: true, force: true })
  }
})

test('where an installed skill stands on its branch is read from GitHub once, and kept until an Update brings another commit; what could not be read is asked again', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'openagent-skills-standing-')))
  const had = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = base
  try {
    const { work, bare } = await skillsRepo(base, { 'style/SKILL.md': '---\nname: style\ndescription: One.\n---\n' })
    const push = async (description: string) => {
      await commitFiles(work, { 'style/SKILL.md': `---\nname: style\ndescription: ${description}\n---\n` })
      await git(work, 'push', '-q', 'origin', 'main')
    }
    let away = true
    // Git as the computer's account has it reaches GitHub at the repository here, or nowhere.
    const host = rpcHost({
      project: async () => undefined,
      modulesOn: async () => MODULES,
      gitAccess: async () => ({ env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${pathToFileURL(away ? join(base, 'nowhere') : bare).href}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/me/skills' } }),
    })
    const address = 'https://github.com/me/skills/tree/main/style'
    const first = (await git(work, 'rev-parse', 'HEAD')).trim()
    await host.settings.set(INSTALLED_SKILLS, [
      { name: 'style', description: 'One.', on: true, source: { address, commit: first }, at: '2026-12-18T12:00:00.000Z' },
      { name: 'notes', description: 'Notes.', on: false, at: '2026-12-18T12:00:00.000Z' },
    ])
    assert.equal(await skillStanding(host, { name: 'style' }), null, 'GitHub cannot be read')
    away = false
    await push('Two.')
    assert.deepEqual(await skillStanding(host, { name: 'style' }), { name: 'main~1', branch: 'main', newest: false }, 'asked again')
    await push('Three.')
    assert.deepEqual(await skillStanding(host, { name: 'style' }), { name: 'main~1', branch: 'main', newest: false }, 'kept')
    assert.equal((await updateSkill(host, { name: 'style' })).ok, true)
    assert.deepEqual(await skillStanding(host, { name: 'style' }), { name: 'main', branch: 'main', newest: true })
    assert.equal(await skillStanding(host, { name: 'notes' }), null, 'pasted')
    assert.equal(await skillStanding(host, { name: 'gone' }), null)
  } finally {
    if (had === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = had
    await rm(base, { recursive: true, force: true })
  }
})

test("the launcher fetches origin's main and reads its skills and command text while the project folder is on another branch", async () => {
  const { root, done } = await repository()
  try {
    await skill(root, 'old', true)
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'old skills')
    await git(root, 'push', '-q', 'origin', 'main')
    const other = join(root, '..', 'other')
    await git(root, 'clone', '-q', join(root, '..', 'origin.git'), other)
    await rm(join(other, '.agents', 'skills', 'old'), { recursive: true })
    await skill(other, 'plan', true)
    await skill(other, 'style', false)
    await mkdir(join(other, '.claude', 'skills'), { recursive: true })
    await symlink('../../.agents/skills/plan', join(other, '.claude', 'skills', 'alias'))
    await git(other, 'add', '-A')
    await git(other, 'commit', '-q', '-m', 'new skills')
    await git(other, 'push', '-q', 'origin', 'main')
    await git(root, 'checkout', '-q', '-b', 'my-work')
    await skill(root, 'local', true)
    const host = rpcHost({ root })
    const [choices, listed] = await Promise.all([skillChoices(host, {}), commands(host, {})])
    assert.deepEqual(choices.project.sort(), ['alias', 'plan', 'style'])
    assert.deepEqual(listed, [{ name: 'alias', description: 'plan it.' }, { name: 'plan', description: 'plan it.' }])
    assert.equal((await git(root, 'branch', '--show-current')).trim(), 'my-work')
  } finally {
    await done()
  }
})

test('the launcher still reads skills and commands from the folder when there is no remote', async () => {
  const { root, done } = await repository()
  try {
    await git(root, 'remote', 'remove', 'origin')
    await skill(root, 'plan', true)
    await skill(root, 'style', false)
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'skills')
    await writeFile(join(root, '.agents/skills/plan/SKILL.md'), '---\ndescription: Updated in the folder.\ndisable-model-invocation: true\n---\n')
    const host = rpcHost({ root })
    assert.deepEqual((await skillChoices(host, {})).project, ['plan', 'style'])
    assert.deepEqual(await commands(host, {}), [{ name: 'plan', description: 'Updated in the folder.' }])
    assert.deepEqual(await commands(rpcHost({ root, project: async () => undefined }), {}), [])
  } finally {
    await done()
  }
})
