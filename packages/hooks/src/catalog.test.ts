import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { COMPUTER, PERSON } from '@openagt/local-data'
import { SETTINGS_FILE, settingsIn } from './index.js'
import { DEFAULT_PROFILE, NAME_RUNS, PERSON_INFO, PROFILES, PROJECTS, PROJECT_COLORS, PROJECT_REPOS_MAX, SCHEDULED_COMMANDS, START_FROM, isPersonName, isProfileName, profileIdOf, profileOf, profileOptions, profilesIn, projectColorsOf, projectColorOf } from './catalog.js'
import { memoryStore } from './testing.js'

test("the person's name and picture: saved with the person, each part read strictly, and none set is the computer's", async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  assert.deepEqual(await settings.get(PERSON_INFO), {})
  await settings.set(PERSON_INFO, { name: 'Ada Lovelace', picture: 'https://avatars.example/ada.png', login: 'ada' })
  assert.deepEqual(await settings.get(PERSON_INFO), { name: 'Ada Lovelace', picture: 'https://avatars.example/ada.png', login: 'ada' })
  assert.match((await store.read(PERSON, SETTINGS_FILE)) ?? '', /"user-info\.person"/)

  // Only a picture on the web, and a name that is one line: what is not valid goes, the rest stays.
  const saved = (value: unknown) => store.save(PERSON, { [SETTINGS_FILE]: JSON.stringify({ 'user-info.person': value }) })
  await saved({ name: ' Ada ', picture: 'file:///etc/passwd' })
  assert.deepEqual(await settings.get(PERSON_INFO), { name: 'Ada' })
  await saved({ name: 'a\nb', picture: 'https://avatars.example/ada.png' })
  assert.deepEqual(await settings.get(PERSON_INFO), { picture: 'https://avatars.example/ada.png' })
  await saved('Ada')
  assert.deepEqual(await settings.get(PERSON_INFO), {})
  assert.equal(isPersonName('x'.repeat(61)), false)
})

test('the profiles: saved with the person, Default first and built in until changed, each module slice kept, the ones the engine takes read strictly; a profile not there is Default', async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  assert.deepEqual(profilesIn(await settings.get(PROFILES)), [{ id: DEFAULT_PROFILE, name: 'Default', options: {} }])
  const reviewer = { id: 'reviewer', name: 'Reviewer', options: { github: { account: 'ada-agent', prBase: 'develop' }, 'agent-driver': { claude: ['Work'], agents: { 'claude-code': { model: 'claude-opus-5-5', effort: 'high' }, codex: { model: 'gpt-5' } } }, skills: { project: 'none' as const, installed: { style: true, notes: false } }, plugins: { without: ['logs', 'tickets'] } } }
  const writer = { id: 'writer', name: 'Writer', options: {} }
  await settings.set(PROFILES, [writer, reviewer, { id: DEFAULT_PROFILE, name: 'Default', options: { 'agent-driver': { codex: ['Home'] } } }])
  const all = profilesIn(await settings.get(PROFILES))
  assert.deepEqual(all.map(profile => profile.id), [DEFAULT_PROFILE, 'reviewer', 'writer'])
  assert.deepEqual(all[0]?.options, { 'agent-driver': { codex: ['Home'] } }, 'Default as it was changed')
  assert.deepEqual(profileOf(all, 'reviewer'), reviewer)
  assert.equal(profileOf(all, 'gone').id, DEFAULT_PROFILE)
  assert.equal(profileOf(all, undefined).id, DEFAULT_PROFILE)

  // What is not a profile, or not an option one holds, is left out.
  await store.save(PERSON, { [SETTINGS_FILE]: JSON.stringify({ 'profiles.saved': [{ id: 'Bad Id', name: 'x', options: {} }, { id: 'ok', name: ' Ok ', options: { github: { account: 7 }, model: 'x', skills: { project: ['a', 3] }, plugins: { without: ['Not A Plugin'] } } }, { id: 'quiet', name: 'Quiet', options: { plugins: { without: ['logs', 'Not A Plugin'] }, skills: { installed: { style: 'yes', '../x': true, notes: false } } } }] }) })
  assert.deepEqual(await settings.get(PROFILES), [{ id: 'ok', name: 'Ok', options: {} }, { id: 'quiet', name: 'Quiet', options: { plugins: { without: ['logs'] }, skills: { installed: { notes: false } } } }])
  // How far its sessions take their work, the account they start on and their repos; none at all is kept where it is a pick over Default's.
  const saved = (options: unknown) => store.save(PERSON, { [SETTINGS_FILE]: JSON.stringify({ 'profiles.saved': [{ id: 'ok', name: 'Ok', options }] }) })
  const picks = { publish: 'nothing', 'agent-driver': { driver: 'codex', agents: { codex: { account: 'Work' } }, claude: [] }, 'git-branches': { repos: [] }, plugins: { without: [] } }
  await saved(picks)
  assert.deepEqual((await settings.get(PROFILES))[0]?.options, picks)
  await saved({ publish: 'soon', 'agent-driver': { model: 'opus', agents: { codex: { account: 7 }, 'claude-code': 'opus' }, codex: [3] }, 'git-branches': { repos: [{ name: 'api', from: '/work/api', base: 7 }, { name: 'web' }] } })
  assert.deepEqual((await settings.get(PROFILES))[0]?.options, { 'git-branches': { repos: [{ name: 'api', from: '/work/api' }] } })
  assert.equal(profileIdOf(' Social Media! '), 'social-media')
  assert.deepEqual([isProfileName('Reviewer'), isProfileName('!!!'), isProfileName('x'.repeat(41))], [true, false, false])
})

test("what a session starts with: its profile's options over Default's, field by field; each coding agent has its own model, effort and account", () => {
  const saved = [
    { id: DEFAULT_PROFILE, name: 'Default', options: { publish: 'pr' as const, github: { account: 'ada' }, 'agent-driver': { driver: 'claude-code', context: 'full' as const, agents: { 'claude-code': { model: 'opus', effort: 'high', account: 'Work' }, codex: { model: 'gpt-5' } } }, skills: { project: 'none' as const, installed: { style: true } } } },
    { id: 'codex', name: 'Codex', options: { 'agent-driver': { driver: 'codex' }, skills: { project: 'all' as const } } },
    { id: 'quick', name: 'Quick', options: { publish: 'nothing' as const, 'agent-driver': { agents: { 'claude-code': { model: 'haiku' } } } } },
  ]
  assert.deepEqual(profileOptions(saved, undefined), saved[0]!.options)
  assert.deepEqual(profileOptions(saved, 'gone'), saved[0]!.options, 'a profile not there is Default')
  assert.deepEqual(profileOptions(saved, 'codex'), { publish: 'pr', github: { account: 'ada' }, 'agent-driver': { driver: 'codex', context: 'full', agents: { 'claude-code': { model: 'opus', effort: 'high', account: 'Work' }, codex: { model: 'gpt-5' } } }, skills: { project: 'all', installed: { style: true } } })
  assert.deepEqual(profileOptions(saved, 'quick')['agent-driver'], { driver: 'claude-code', context: 'full', agents: { 'claude-code': { model: 'haiku', account: 'Work' }, codex: { model: 'gpt-5' } } }, 'the agent keeps its account, and not the effort of another model')
  assert.equal(profileOptions(saved, 'quick').publish, 'nothing')
  assert.deepEqual(profileOptions([], undefined), {})
})

test("the scheduled commands a computer runs: kept on the computer, by project then command, each with its switch, who switched it on and its pace read strictly; one with neither is none", async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  assert.deepEqual(await settings.get(SCHEDULED_COMMANDS), {})
  const picks = { 'shop-1a2b': { 'work-queue': { on: '2026-10-03T08:00:00.000Z', by: { login: 'rom', name: 'Rom', agent: 'run-7' }, pace: { work: true as const } }, 'update-tickets': { pace: { every: '1d', at: '10:00', since: '2026-10-03T08:00:00.000Z' } } } }
  await settings.set(SCHEDULED_COMMANDS, picks)
  assert.deepEqual(await settings.get(SCHEDULED_COMMANDS), picks)
  assert.match((await store.read(COMPUTER, SETTINGS_FILE)) ?? '', /"scheduled-agents\.commands"/)

  const saved = (value: unknown) => store.save(COMPUTER, { [SETTINGS_FILE]: JSON.stringify({ 'scheduled-agents.commands': value }) })
  // Who switched it on: its parts that are words, and only with the switch.
  await saved({ shop: { 'work-queue': { on: 'yesterday', by: { login: 'rom' }, pace: { every: 6 } }, triage: { on: '2026-10-03T08:00:00.000Z', by: { login: 7, plugin: 'github-auto-reply' }, pace: 'often' } }, empty: { tidy: {} }, other: 'on' })
  assert.deepEqual(await settings.get(SCHEDULED_COMMANDS), { shop: { triage: { on: '2026-10-03T08:00:00.000Z', by: { plugin: 'github-auto-reply' } } } })
  await saved([])
  assert.deepEqual(await settings.get(SCHEDULED_COMMANDS), {})
})

test('where every next run of a project starts, by its id: the local branch or a branch of origin’s, the main branch being no entry; a pick that is not one is dropped', () => {
  const local = { kind: 'local' }
  const published = { kind: 'published', branch: 'local' }
  assert.deepEqual(START_FROM.parse({ 'app-1a2b': local, 'web-3c4d': 'main', '': local, 'api-5e6f': true }), { 'app-1a2b': local })
  assert.deepEqual(START_FROM.parse({ 'app-1a2b': published, 'web-3c4d': local }), { 'app-1a2b': published, 'web-3c4d': local }, 'a branch literally named local is no local pick')
  assert.deepEqual(START_FROM.parse({ 'app-1a2b': 'local' }), {}, 'a bare word is no pick')
  assert.deepEqual(START_FROM.parse({ a: { kind: 'published' }, b: { kind: 'published', branch: '--upload-pack=x' }, c: { kind: 'published', branch: 'a b' }, d: { kind: 'main' } }), {}, 'a pick names a branch')
  assert.deepEqual(START_FROM.parse({ e: { kind: 'branch', branch: 'spike' }, f: { kind: 'branch', branch: 'a b' } }), { e: { kind: 'branch', branch: 'spike' } }, "one of the folder's own branches, by its name")
  assert.equal(START_FROM.parse(['app-1a2b']), undefined)
  assert.equal(START_FROM.parse('local'), undefined)
  const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`p-${i}`, local]))
  assert.equal(Object.keys(START_FROM.parse(many) ?? {}).length, 200, 'bounded')
})

test('on a machine shared by a team, what one’s own sessions start with is each person’s; the machine’s setup is shared', () => {
  const perPerson = [PROFILES, START_FROM, NAME_RUNS].map(setting => [setting.key, setting.perPerson])
  assert.deepEqual(perPerson, [
    ['profiles.saved', true],
    ['git-branches.startFrom', true],
    ['agent-driver.name-runs', true],
  ])
  for (const shared of [PROJECTS, SCHEDULED_COMMANDS, PERSON_INFO]) assert.equal(shared.perPerson, undefined, shared.key)
})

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

test('projects with no colour of their own get one no other project has, the first ones keeping theirs as more are added', () => {
  const projects = Array.from({ length: 8 }, (_, at) => ({ id: `p${at}` }))
  const colors = projectColorsOf([{ id: 'mine', color: PROJECT_COLORS[0] }, ...projects])
  assert.equal(new Set(colors.values()).size, 9 > PROJECT_COLORS.length ? PROJECT_COLORS.length : 9)
  assert.equal(colors.get('mine'), PROJECT_COLORS[0])
  const two = projectColorsOf(projects.slice(0, 2))
  assert.notEqual(two.get('p0'), two.get('p1'))
  assert.equal(projectColorsOf(projects.slice(0, 3)).get('p1'), two.get('p1'))
  assert.equal(projectColorsOf([{ id: 'alone' }]).get('alone'), projectColorOf({ id: 'alone' }))
})
