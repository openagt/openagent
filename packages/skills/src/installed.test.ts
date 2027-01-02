import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { memorySettings } from '@openagt/plugins/testing'
import { INSTALLED_SKILLS, installedIn, installedInForce, installSkill, PROJECT_SWITCHES, removeSkill, switchSkill, updateSkill, type InstallDeps, type InstalledSkill } from './installed.js'
import { commitFiles, git, servedAs, skillsRepo } from './testing.js'

// Installing skills on the computer, from a repository git serves as GitHub would (each address of
// `https://github.com/me/…` fetched from a bare repository here instead), or pasted.

const STYLE = '---\nname: style\ndescription: How to write for people. Read it before a long message.\n---\n\n# Style\n'
const OTHER = '---\nname: other\ndescription: Other.\n---\n'

async function setUp(files: Record<string, string>) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'skills-installed-')))
  const repo = await skillsRepo(base, files)
  const folder = join(base, 'installed')
  const settings = memorySettings()
  const deps: InstallDeps = { settings, git: servedAs(base, 'skills'), reserved: ['github', 'tickets', 'branches'], folder, now: () => new Date('2026-12-18T12:00:00.000Z') }
  return { base, repo, folder, settings, deps, done: () => rm(base, { recursive: true, force: true }) }
}

test("from the address of its SKILL.md, on a branch whose name holds a slash: its folder is copied whole, nothing beside it, named as its text names it, at the commit it was fetched at, on by default as asked", async () => {
  const { repo, folder, settings, deps, done } = await setUp({ 'skills/style/SKILL.md': STYLE, 'skills/style/references/words.md': 'Short words.\n', 'skills/other/SKILL.md': '---\nname: other\ndescription: Other.\n---\n', 'README.md': '# Skills\n' })
  try {
    const commit = (await git(repo.work, 'rev-parse', 'HEAD')).trim()
    const address = 'https://github.com/me/skills/blob/feature/x/skills/style/SKILL.md'
    const answer = await installSkill({ address, on: true }, deps)
    assert.deepEqual(answer, { ok: true, skill: { name: 'style', description: 'How to write for people. Read it before a long message.', on: true, source: { address, commit }, at: '2026-12-18T12:00:00.000Z' } })
    assert.deepEqual(await settings.get(INSTALLED_SKILLS), [answer.ok && answer.skill])
    assert.deepEqual((await readdir(folder)).sort(), ['style'], 'nothing left of the install but the skill')
    assert.deepEqual((await readdir(join(folder, 'style'), { recursive: true })).sort(), ['SKILL.md', 'references', 'references/words.md'])
    assert.equal(await readFile(join(folder, 'style', 'SKILL.md'), 'utf8'), STYLE)
  } finally {
    await done()
  }
})

test('from the address of its folder at a commit, or of a repository that is one skill; a link in it is left out', async () => {
  const { base, repo, folder, deps, done } = await setUp({ 'style/SKILL.md': STYLE })
  try {
    const commit = (await git(repo.work, 'rev-parse', 'HEAD')).trim()
    assert.equal((await installSkill({ address: `https://github.com/me/skills/tree/${commit}/style`, on: false }, deps)).ok, true)
    assert.equal((await lstat(join(folder, 'style', 'SKILL.md'))).isFile(), true)
    // A repository that is the skill: its folder's name where its text names none.
    const one = join(base, 'one')
    await mkdir(one)
    await git(one, 'init', '-q', '-b', 'main')
    await writeFile(join(one, 'SKILL.md'), '---\ndescription: Notes as you go.\n---\n')
    await symlink('/etc/passwd', join(one, 'leak'))
    await git(one, 'add', '-A')
    await git(one, 'commit', '-q', '-m', 'one')
    await git(base, 'clone', '-q', '--bare', one, join(base, 'notes.git'))
    await git(join(base, 'notes.git'), 'config', 'uploadpack.allowFilter', 'true')
    const answer = await installSkill({ address: 'https://github.com/me/notes', on: true }, { ...deps, git: servedAs(base, 'notes') })
    assert.equal(answer.ok && answer.skill.name, 'notes')
    assert.deepEqual((await readdir(join(folder, 'notes'))).sort(), ['SKILL.md'], 'no .git, no link')
  } finally {
    await done()
  }
})

test('pasted: its text names it; refused without a name, without a description, under the name of one of OpenAgent own skills, or under one already installed', async () => {
  const { folder, settings, deps, done } = await setUp({ 'style/SKILL.md': STYLE })
  try {
    const answer = await installSkill({ text: STYLE, on: false }, deps)
    assert.deepEqual(answer, { ok: true, skill: { name: 'style', description: 'How to write for people. Read it before a long message.', on: false, at: '2026-12-18T12:00:00.000Z' } })
    assert.equal(await readFile(join(folder, 'style', 'SKILL.md'), 'utf8'), STYLE)
    const refused = async (text: string) => {
      const said = await installSkill({ text, on: true }, deps)
      return said.ok ? 'installed' : said.error
    }
    for (const text of ['---\ndescription: No name.\n---\n', '# Style\n']) assert.equal(await refused(text), 'The SKILL.md needs a name. Start the file with its name and description, between two lines of ---.')
    assert.match(await refused('---\nname: Bad Name\ndescription: x\n---\n'), /"Bad Name", can only have lowercase letters/)
    assert.match(await refused('---\nname: quiet\n---\n'), /quiet has no description/)
    assert.match(await refused('---\nname: tickets\ndescription: Mine.\n---\n'), /OpenAgent already has a skill named tickets/)
    assert.match(await refused(STYLE), /A skill named style is installed already/)
    assert.match(await refused('  '), /Paste the text of a SKILL.md/)
    assert.deepEqual((await settings.get(INSTALLED_SKILLS)).map(skill => skill.name), ['style'])
    assert.deepEqual(await readdir(folder), ['style'])
    // A description with a colon in it is no YAML, and the agent providers take it.
    const colon = await installSkill({ text: '---\nname: cut\ndescription: Cuts a release. Triggers include: ship it\n---\n', on: false }, deps)
    assert.equal(colon.ok && colon.skill.description, 'Cuts a release. Triggers include: ship it')
  } finally {
    await done()
  }
})

test('an address that names no skill is refused, in words that say why', async () => {
  const { deps, done } = await setUp({ 'style/SKILL.md': STYLE, 'style/notes.md': 'x\n' })
  try {
    const refused = async (address: string) => {
      const said = await installSkill({ address, on: true }, deps)
      return said.ok ? 'installed' : said.error
    }
    assert.match(await refused('https://example.com/style'), /is not the address of a skill on GitHub/)
    assert.match(await refused('https://github.com/me/skills/blob/main/style/notes.md'), /is not a SKILL.md/)
    assert.match(await refused('https://github.com/me/skills/tree/main/nothing'), /There is no SKILL.md in nothing on main/)
    assert.match(await refused('https://github.com/me/skills/tree/gone/style'), /names no branch, tag or commit/)
    // Served from nowhere: what a repository that is not there, or not to be read, answers.
    const nowhere = await installSkill({ address: 'https://github.com/me/missing/tree/main/style', on: true }, { ...deps, git: servedAs(dirname(deps.folder!), 'missing') })
    assert.match(nowhere.ok ? 'installed' : nowhere.error, /https:\/\/github.com\/me\/missing could not be read/)
    // GitHub answers a private repository as one that is not there: git then asks for a login, which nobody can type.
    const asksLogin: InstallDeps['git'] = async (args, cwd) => (args[0] === 'ls-remote' ? Promise.reject(Object.assign(new Error('Command failed'), { stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled\n" })) : deps.git(args, cwd))
    const hidden = await installSkill({ address: 'https://github.com/me/private/tree/main/style', on: true }, { ...deps, git: asksLogin })
    assert.equal(hidden.ok ? 'installed' : hidden.error, "https://github.com/me/private could not be read: it does not exist, or OpenAgent's accounts cannot read it. If it is private, first add an account that can read it in Settings › Accounts.")
  } finally {
    await done()
  }
})

test('updating fetches it again as its address names it now, its switch kept; one pasted has nowhere to update from; removing removes it from the list and its folder away', async () => {
  const { repo, folder, settings, deps, done } = await setUp({ 'style/SKILL.md': STYLE })
  try {
    await installSkill({ address: 'https://github.com/me/skills/tree/main/style', on: false }, deps)
    const text = STYLE.replace('Read it before a long message.', 'Read it before any message.')
    const commit = await commitFiles(repo.work, { 'style/SKILL.md': text })
    await git(repo.work, 'push', '-q', 'origin', 'main')
    const answer = await updateSkill('style', deps)
    assert.deepEqual(answer.ok && [answer.skill.description, answer.skill.on, answer.skill.source?.commit], ['How to write for people. Read it before any message.', false, commit])
    assert.equal(await readFile(join(folder, 'style', 'SKILL.md'), 'utf8'), text)
    assert.deepEqual(await switchSkill('style', true, settings), { ok: true })
    assert.equal((await settings.get(INSTALLED_SKILLS))[0]!.on, true)
    assert.deepEqual(await switchSkill('gone', true, settings), { ok: false, error: 'No skill named gone is installed.' })
    await installSkill({ text: '---\nname: notes\ndescription: Notes.\n---\n', on: true }, deps)
    assert.deepEqual(await updateSkill('notes', deps), { ok: false, error: 'notes was pasted: it has nowhere to update from. Remove it, and paste it again.' })
    await removeSkill('style', deps)
    assert.deepEqual((await settings.get(INSTALLED_SKILLS)).map(skill => skill.name), ['notes'])
    assert.deepEqual(await readdir(folder), ['notes'])
  } finally {
    await done()
  }
})

/** `files` committed on `main` of the test's repository, and pushed: the commit. */
async function push(work: string, files: Record<string, string>): Promise<string> {
  const commit = await commitFiles(work, files)
  await git(work, 'push', '-q', 'origin', 'main')
  return commit
}

/** The deps of an update made later than the install, which a moved time shows. */
const LATER = '2026-12-20T10:28:36.000Z'
const later = (deps: InstallDeps): InstallDeps => ({ ...deps, now: () => new Date(LATER) })

test("updating one added from a commit's address brings its folder from the default branch, whose address it keeps from then on (#2920)", async () => {
  const { repo, folder, settings, deps, done } = await setUp({ 'skills/style/SKILL.md': STYLE, 'skills/other/SKILL.md': OTHER })
  try {
    const first = (await git(repo.work, 'rev-parse', 'HEAD')).trim()
    await installSkill({ address: `https://github.com/me/skills/tree/${first}/skills/style`, on: true }, deps)
    const text = STYLE.replace('Read it before a long message.', 'Read it before any message.')
    const commit = await push(repo.work, { 'skills/style/SKILL.md': text })
    const answer = await updateSkill('style', later(deps))
    const skill = { name: 'style', description: 'How to write for people. Read it before any message.', on: true, source: { address: 'https://github.com/me/skills/tree/main/skills/style', commit }, at: LATER }
    assert.deepEqual(answer, { ok: true, skill, changed: true, ref: 'main' })
    assert.deepEqual(await settings.get(INSTALLED_SKILLS), [skill])
    assert.equal(await readFile(join(folder, 'style', 'SKILL.md'), 'utf8'), text)
  } finally {
    await done()
  }
})

test("a default branch not named main, its name holding a slash: the address of a SKILL.md at a commit becomes that branch's", async () => {
  const { repo, folder, deps, done } = await setUp({ 'style/SKILL.md': STYLE })
  try {
    await git(repo.bare, 'symbolic-ref', 'HEAD', 'refs/heads/feature/x')
    const first = (await git(repo.work, 'rev-parse', 'HEAD')).trim()
    await installSkill({ address: `https://github.com/me/skills/blob/${first}/style/SKILL.md`, on: false }, deps)
    const text = STYLE.replace('# Style', '# Style, on feature/x')
    const commit = await commitFiles(repo.work, { 'style/SKILL.md': text })
    await git(repo.work, 'push', '-q', 'origin', 'main:feature/x')
    const answer = await updateSkill('style', later(deps))
    assert.deepEqual(answer.ok && [answer.changed, answer.ref, answer.skill.source], [true, 'feature/x', { address: 'https://github.com/me/skills/blob/feature/x/style/SKILL.md', commit }])
    assert.equal(await readFile(join(folder, 'style', 'SKILL.md'), 'utf8'), text)
  } finally {
    await done()
  }
})

test('an update that brings the same files keeps its time, and says what it is up to date with: nothing pushed, or a push to another skill; a copy edited by hand is put back', async () => {
  const { repo, folder, settings, deps, done } = await setUp({ 'skills/style/SKILL.md': STYLE, 'skills/other/SKILL.md': OTHER })
  try {
    const first = (await git(repo.work, 'rev-parse', 'HEAD')).trim()
    await installSkill({ address: 'https://github.com/me/skills/tree/main/skills/style', on: true }, deps)
    const said = async () => {
      const answer = await updateSkill('style', later(deps))
      return answer.ok ? [answer.changed, answer.ref, answer.skill.at, answer.skill.source?.commit] : answer.error
    }
    assert.deepEqual(await said(), [false, 'main', '2026-12-18T12:00:00.000Z', first])
    // A new commit, the same files: the row names the commit, and keeps its time.
    const commit = await push(repo.work, { 'skills/other/SKILL.md': OTHER.replace('Other.', 'Another.') })
    assert.deepEqual(await said(), [false, 'main', '2026-12-18T12:00:00.000Z', commit])
    assert.equal((await settings.get(INSTALLED_SKILLS))[0]!.source?.commit, commit)
    await writeFile(join(folder, 'style', 'SKILL.md'), 'Edited.\n')
    assert.deepEqual(await said(), [true, 'main', LATER, commit])
    assert.equal(await readFile(join(folder, 'style', 'SKILL.md'), 'utf8'), STYLE)
    await writeFile(join(folder, 'style', 'notes.md'), 'Mine.\n')
    assert.deepEqual(await said(), [true, 'main', LATER, commit], 'a file added by hand counts too')
    assert.deepEqual(await readdir(join(folder, 'style')), ['SKILL.md'])
  } finally {
    await done()
  }
})

test('two updates of one skill at once: the second, which finds the files brought already, keeps the time the first gave it (#3099)', async () => {
  const { repo, settings, deps, done } = await setUp({ 'style/SKILL.md': STYLE })
  try {
    await installSkill({ address: 'https://github.com/me/skills/tree/main/style', on: true }, deps)
    const commit = await push(repo.work, { 'style/SKILL.md': STYLE.replace('Read it before a long message.', 'Read it before any message.') })
    const first = updateSkill('style', later(deps))
    // The second one fetches only once the first has put its files.
    const second = updateSkill('style', { ...later(deps), git: async (...args) => (await first, deps.git(...args)) })
    const [one, other] = await Promise.all([first, second])
    assert.deepEqual([one.ok && one.changed, other.ok && other.changed], [true, false])
    assert.deepEqual((await settings.get(INSTALLED_SKILLS)).map(skill => [skill.source?.commit, skill.at]), [[commit, LATER]])
  } finally {
    await done()
  }
})

test("its folder gone from the default branch: the update is refused, and the skill stays as it was, its commit's address too", async () => {
  const { repo, folder, settings, deps, done } = await setUp({ 'skills/style/SKILL.md': STYLE, 'skills/other/SKILL.md': OTHER })
  try {
    const first = (await git(repo.work, 'rev-parse', 'HEAD')).trim()
    await installSkill({ address: `https://github.com/me/skills/tree/${first}/skills/style`, on: true }, deps)
    const before = await settings.get(INSTALLED_SKILLS)
    await git(repo.work, 'rm', '-q', '-r', 'skills/style')
    await push(repo.work, {})
    assert.deepEqual(await updateSkill('style', later(deps)), { ok: false, error: 'There is no SKILL.md in skills/style on main.' })
    assert.deepEqual(await settings.get(INSTALLED_SKILLS), before)
    assert.equal(await readFile(join(folder, 'style', 'SKILL.md'), 'utf8'), STYLE)
  } finally {
    await done()
  }
})

test('one whose SKILL.md got another name is not updated: it says its new name, and what to do', async () => {
  const { repo, settings, deps, done } = await setUp({ 'style/SKILL.md': STYLE })
  try {
    await installSkill({ address: 'https://github.com/me/skills/tree/main/style', on: true }, deps)
    const before = await settings.get(INSTALLED_SKILLS)
    await push(repo.work, { 'style/SKILL.md': STYLE.replace('name: style', 'name: writing') })
    assert.deepEqual(await updateSkill('style', later(deps)), { ok: false, error: 'This skill is now named writing on GitHub. Remove it here, then add it again.' })
    assert.deepEqual(await settings.get(INSTALLED_SKILLS), before)
  } finally {
    await done()
  }
})

test('one added from a tag stays on its tag', async () => {
  const { repo, deps, done } = await setUp({ 'style/SKILL.md': STYLE })
  try {
    await git(repo.work, 'tag', 'v1')
    await git(repo.work, 'push', '-q', 'origin', 'v1')
    const address = 'https://github.com/me/skills/tree/v1/style'
    await installSkill({ address, on: true }, deps)
    await push(repo.work, { 'style/SKILL.md': STYLE.replace('# Style', '# Style 2') })
    const answer = await updateSkill('style', later(deps))
    assert.deepEqual(answer.ok && [answer.changed, answer.ref, answer.skill.source?.address], [false, 'v1', address])
  } finally {
    await done()
  }
})

test('the installed skills a session gets: each its pick names on, each it does not name that is on by default', () => {
  const skill = (name: string, on: boolean): InstalledSkill => ({ name, description: name, on, at: '2026-12-18T12:00:00.000Z' })
  const installed = [skill('style', true), skill('notes', false), skill('tone', true)]
  assert.deepEqual(installedInForce(installed, undefined).map(one => one.name), ['style', 'tone'])
  assert.deepEqual(installedInForce(installed, { notes: true, tone: false }).map(one => one.name), ['style', 'notes'])
})

test('a project has the installed skills as every project does until it switches one itself; switched back, it follows every project again (#3062)', async () => {
  const settings = memorySettings()
  const skill = (name: string, on: boolean): InstalledSkill => ({ name, description: name, on, at: '2026-12-18T12:00:00.000Z' })
  await settings.set(INSTALLED_SKILLS, [skill('style', true), skill('notes', false)])
  const [shop, site] = [{ id: 'shop', name: 'shop', dir: '/work/shop' }, { id: 'site', name: 'site', dir: '/work/site' }]
  const on = async (project?: typeof shop) => (await installedIn(project, settings)).filter(one => one.on).map(one => one.name)
  assert.deepEqual(await switchSkill('notes', true, settings, shop), { ok: true })
  assert.deepEqual(await switchSkill('style', false, settings, shop), { ok: true })
  assert.deepEqual([await on(shop), await on(site), await on()], [['notes'], ['style'], ['style']])
  assert.deepEqual((await installedIn(shop, settings)).map(one => one.everywhere), [true, false])
  // Its own switch stays through every project's, and is gone once it says what every project has.
  await switchSkill('style', true, settings, shop)
  assert.deepEqual(await settings.get(PROJECT_SWITCHES, shop), { notes: true })
  await switchSkill('style', false, settings)
  assert.deepEqual([await on(shop), await on(site)], [['notes'], []])
  assert.deepEqual(await switchSkill('gone', true, settings, shop), { ok: false, error: 'No skill named gone is installed.' })
})
