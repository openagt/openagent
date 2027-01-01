import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV } from './names.js'
import { sessionsHome } from '@openagt/local-data'
import { PROFILES } from '../profiles-setting.js'
import type { GitPlugin } from '@openagt/git/plugin'
import { createPlugins, defineModule, settingsIn } from '@openagt/plugins'
import { memorySettings } from '@openagt/plugins/testing'
import { memoryStore } from '@openagt/local-data/testing'
import { accountsPath, addAccount } from '../accounts/accounts.js'
import { anyPick, installedSkillsWords, profileNamed, sessionProfile, sessionPicksNamed } from './profile.js'
import { accountsOn, missingAccounts, profileLoginFor } from './runner.js'
import { gitHostEnv } from './git-host.js'
import { testLogins } from './session-test-support.js'
import { git, removeRepo, testRepo } from './test-repo.js'

/** A git host's module with no account: it answers for the repositories on github.com, and for a session with no project. */
const host = defineModule<GitPlugin>({
  name: 'git-host',
  git: {
    accounts: {
      runAs: async (dir, login) => (dir === undefined || (await git(['remote', 'get-url', 'origin'], dir).catch(() => '')).includes('github.com') ? { ok: false, error: `OpenAgent has no account ${login ?? ''}`.trim() } : undefined),
    },
  },
})

test('the profile a session is on is read off the environment by its id; Default is none; a word that is no id is refused', () => {
  assert.equal(profileNamed({}), undefined)
  assert.equal(profileNamed({ [PROFILE_ENV]: '' }), undefined)
  assert.equal(profileNamed({ [PROFILE_ENV]: 'default' }), undefined)
  assert.equal(profileNamed({ [PROFILE_ENV]: ' reviewer ' }), 'reviewer')
  assert.throws(() => profileNamed({ [PROFILE_ENV]: 'Not An Id' }), /no agent profile id/)
})

test("a session's picks are read off the environment: the plugins it goes without, which of the project's skills stay; nothing set is no pick, but the plugins set to nothing are none of them; a word that is no plugin's or skill's name is refused", () => {
  assert.deepEqual(sessionPicksNamed({}), {})
  assert.equal(anyPick(sessionPicksNamed({ [PROJECT_SKILLS_ENV]: ' ' })), false, 'blank is nothing said')
  assert.deepEqual(sessionPicksNamed({ [PLUGINS_WITHOUT_ENV]: '' }), { without: [] }, "the plugins set to nothing: none of them, over the profile's")
  assert.deepEqual(sessionPicksNamed({ [PROJECT_SKILLS_ENV]: 'all' }), { project: 'all' }, "every project skill, over the profile's")
  assert.deepEqual(sessionPicksNamed({ [PLUGINS_WITHOUT_ENV]: 'ask, tickets,ask', [PROJECT_SKILLS_ENV]: 'none' }), { without: ['ask', 'tickets'], project: 'none' })
  assert.deepEqual(sessionPicksNamed({ [PROJECT_SKILLS_ENV]: 'deploy,lint' }), { project: ['deploy', 'lint'] })
  assert.throws(() => sessionPicksNamed({ [PLUGINS_WITHOUT_ENV]: 'Not A Plugin' }), /OPENAGENT_PLUGINS_WITHOUT is no list of plugin names: Not A Plugin/)
  assert.throws(() => sessionPicksNamed({ [PROJECT_SKILLS_ENV]: '../x' }), /OPENAGENT_PROJECT_SKILLS is no list of skill names/)
})

test("a session's pick of the installed skills is said in the environment as each one's name with on or off, and read back; nothing said is no pick; anything else is refused", () => {
  const pick = { 'human-parsable': true, style: false }
  assert.equal(installedSkillsWords(pick), 'human-parsable:on,style:off')
  assert.deepEqual(sessionPicksNamed({ [INSTALLED_SKILLS_ENV]: installedSkillsWords(pick) }), { installed: pick })
  assert.deepEqual(sessionPicksNamed({ [INSTALLED_SKILLS_ENV]: ' style:off , ' }), { installed: { style: false } })
  assert.equal(anyPick(sessionPicksNamed({ [INSTALLED_SKILLS_ENV]: '' })), false)
  assert.equal(anyPick({ installed: { style: true } }), true)
  for (const odd of ['style', 'style:yes', 'Style:on', 'style:on:off']) assert.throws(() => sessionPicksNamed({ [INSTALLED_SKILLS_ENV]: odd }), /OPENAGENT_INSTALLED_SKILLS is no list of skill names, each with :on or :off/, odd)
})

test('the profile named is read through the store; one this computer does not have is Default, said; none named is Default; a store that cannot be read has only Default', async () => {
  const settings = memorySettings()
  const reviewer = { id: 'reviewer', name: 'Reviewer', options: { github: { account: 'octo-agent' }, 'agent-driver': { claude: ['Dani'] } } }
  await settings.set(PROFILES, [reviewer])
  const said: string[] = []
  const log = (line: string): void => void said.push(line)
  assert.deepEqual(await sessionProfile('reviewer', settings, log), reviewer)
  assert.deepEqual(await sessionProfile(undefined, settings, log), { id: 'default', name: 'Default', options: {} })
  assert.deepEqual(said, [])
  assert.deepEqual(await sessionProfile('gone', settings, log), { id: 'default', name: 'Default', options: {} })
  assert.match(said[0]!, /no agent profile gone on this computer: the session is on Default/)
  const unreadable = { ...memoryStore(), read: () => Promise.reject(new Error('EACCES')) }
  assert.deepEqual(await sessionProfile('reviewer', settingsIn(unreadable), log), { id: 'default', name: 'Default', options: {} })
})

test("a profile's Claude and Codex accounts are the ones its sessions take; none ticked is every account of the computer's; with none of the ticked ones here, a session does not start, and why names them", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oa-agent-accounts-'))
  const env = { XDG_CONFIG_HOME: dir }
  try {
    addAccount('Dani', 'x', accountsPath('claude', env))
    addAccount('Rom', 'y', accountsPath('claude', env))
    addAccount('Rom', 'z', accountsPath('codex', env))
    const claude = { accounts: testLogins('claude') }
    const codex = { accounts: testLogins('codex') }
    assert.equal(accountsOn({ options: {} }, claude), undefined)
    assert.equal(missingAccounts({ name: 'Default', options: {} }, claude, undefined, env), undefined)
    const both = { name: 'Reviewer', options: { 'agent-driver': { claude: ['Rom', 'Dani', 'Nobody'], codex: ['Dani'] } } }
    assert.deepEqual(accountsOn(both, claude), ['Rom', 'Dani', 'Nobody'])
    assert.equal(missingAccounts(both, claude, undefined, env), undefined, 'one of them is enough')
    assert.deepEqual(accountsOn(both, codex), ['Dani'])
    assert.equal(missingAccounts(both, codex, undefined, env), 'This computer has none of the codex accounts ticked in the agent profile Reviewer: Dani. Tick one it has in Settings › Agent profiles.')
    assert.equal(accountsOn({ options: { 'agent-driver': { codex: [] } } }, codex), undefined)
    assert.equal(accountsOn(both, {}), undefined, 'an agent with no list of accounts takes none')
    assert.equal(missingAccounts(both, {}, undefined, env), undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a profile's GitHub account applies where the project has a git host, and in a session with no project; in a project on another host, or a folder that is neither, the session goes as no account", async () => {
  const repo = await testRepo()
  const home = await mkdtemp(join(tmpdir(), 'oa-sessions-'))
  const plugins = createPlugins([{ module: host }])
  // The sessions home is beside the personal folder, under the configuration's.
  const config = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(home, 'config')
  try {
    await git(['remote', 'set-url', 'origin', 'git@github.com:someone/project.git'], repo)
    assert.equal(await profileLoginFor(plugins, repo, { options: { github: { account: 'octo-agent' } } }), 'octo-agent')
    assert.equal(await profileLoginFor(plugins, repo, { options: {} }), undefined)
    await git(['remote', 'set-url', 'origin', 'https://gitlab.com/someone/project.git'], repo)
    assert.equal(await profileLoginFor(plugins, repo, { options: { github: { account: 'octo-agent' } } }), undefined, 'not on GitHub')
    assert.equal(await profileLoginFor(plugins, home, { options: { github: { account: 'octo-agent' } } }), undefined, 'a folder that is no project and no session')
    assert.equal(await profileLoginFor(plugins, sessionsHome(), { options: { github: { account: 'octo-agent' } } }), 'octo-agent', 'a session with no project may reach GitHub all the same')
    assert.equal(await profileLoginFor(plugins, sessionsHome(), { options: {} }), undefined)
  } finally {
    if (config === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = config
    await removeRepo(repo)
    await rm(home, { recursive: true, force: true })
  }
})

test("a session with no project is given its account's environment by the distribution's git host, its folder being on none: no account named and none there, nothing and no refusal; one named that is not there, refused", async () => {
  const home = await mkdtemp(join(tmpdir(), 'oa-sessions-'))
  const plugins = createPlugins([{ module: host }])
  const config = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(home, 'config')
  try {
    assert.deepEqual(await gitHostEnv(plugins, sessionsHome()), { ok: true, env: {} })
    const refused = await gitHostEnv(plugins, sessionsHome(), 'stranger')
    assert.equal(refused.ok, false)
    assert.match(refused.ok ? '' : refused.error, /no account stranger/)
  } finally {
    if (config === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = config
    await rm(home, { recursive: true, force: true })
  }
})
