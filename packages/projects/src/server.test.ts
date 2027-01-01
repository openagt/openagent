import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GitPlugin } from '@openagt/git/plugin'
import { PROJECT_COLORS, PROJECTS, type ProjectRef } from '@openagt/plugins'
import { REPO_FOLDERS } from './list.js'
import { computerRpcHost } from '@openagt/ui/testing'
import { fakePlugins, memorySettings } from '@openagt/plugins/testing'
import { about, addFolderToSearch, addFromAddress, addProject, browseFolder, changeIdentity, newProject, identityRights, removeFolderToSearch, removeProject, repoFolders } from './server.js'

// The functions the module's UI calls, with this computer's host faked: its settings in memory,
// and the app's lifecycle a stand-in that writes down what it was told.

for (const [key, value] of Object.entries({ GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' })) process.env[key] = value

test('Add project adds the path, trimmed, tells the app, and refuses no path; Remove project takes it off by its id, refusing none', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'projects-server-')))
  const told: string[] = []
  const host = computerRpcHost({
    lifecycle: {
      added: async (project: ProjectRef) => void told.push(`added ${project.dir}`),
      refusal: async () => undefined,
      removed: async project => (told.push(`removed ${project.dir}`), { removed: [], kept: [], failed: [] }),
    },
  })
  try {
    assert.deepEqual(await addProject(host, { path: '  ' }), { ok: false, error: 'a project path is required' })
    assert.deepEqual(await addProject(host, { path: ` ${dir} ` }), { ok: true, path: dir })
    const [record] = await host.settings.get(PROJECTS)
    assert.equal(record?.path, dir)
    assert.deepEqual(await removeProject(host, { projectId: '' }), { ok: false, error: 'a project id is required' })
    // Only a plain `true` deletes anything.
    assert.deepEqual(await removeProject(host, { projectId: record!.id, files: 'yes' as unknown as boolean }), { ok: true })
    assert.deepEqual(told, [`added ${dir}`, `removed ${dir}`])
    assert.deepEqual(await host.settings.get(PROJECTS), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('New project makes an empty repository in ~/projects/<name> and adds it; a bad name, or a folder already there, is refused', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'projects-new-')))
  const before = process.env.HOME
  process.env.HOME = home
  const host = computerRpcHost()
  try {
    assert.deepEqual(await newProject(host, { name: '../up' }), { ok: false, error: 'Use only letters, digits, dots, dashes and underscores, at most 100, and no dot at the start.' })
    assert.deepEqual(await newProject(host, { name: '.hidden' }), { ok: false, error: 'Use only letters, digits, dots, dashes and underscores, at most 100, and no dot at the start.' })
    const path = join(home, 'projects', 'my-app')
    assert.deepEqual(await newProject(host, { name: ' my-app ' }), { ok: true, path })
    assert.equal((await host.settings.get(PROJECTS))[0]?.path, path)
    assert.equal(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: path, encoding: 'utf8' }).trim(), '1')
    assert.deepEqual(await newProject(host, { name: 'my-app' }), { ok: false, error: `A folder is already at ${path}: add it with "Folder on this computer".` })
    // A home folder that is a repository, as with dotfiles kept in git: the project is one of its own, not a folder of that one.
    execFileSync('git', ['init', '-q'], { cwd: home })
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'dotfiles'], { cwd: home })
    const blog = join(home, 'projects', 'blog')
    assert.deepEqual(await newProject(host, { name: 'blog' }), { ok: true, path: blog })
    assert.equal(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: blog, encoding: 'utf8' }).trim(), blog)
    assert.equal(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: home, encoding: 'utf8' }).trim(), 'dotfiles')
  } finally {
    if (before === undefined) delete process.env.HOME
    else process.env.HOME = before
    await rm(home, { recursive: true, force: true })
  }
})

test('what is no repository address is said so before anything is cloned', async () => {
  const host = computerRpcHost({ plugins: fakePlugins<GitPlugin>({ git: { accounts: { git: async () => assert.fail('no account is asked for what is no address') } } }) })
  assert.deepEqual(await addFromAddress(host, { address: 'not an address' }), { ok: false, error: '"not an address" is not a repository\'s address. One looks like github.com/you/project.' })
})

test('an address asked for while another repository of the same name is still cloning gets an answer of its own (#3080)', async () => {
  const asked: string[] = []
  // The clone never starts: whose account reads the repository is still being looked up.
  const host = computerRpcHost({ plugins: fakePlugins<GitPlugin>({ git: { accounts: { git: url => (asked.push(url), new Promise(() => {})) } } }) })
  const add = (address: string) => addFromAddress(host, { address, waitMs: 1 })
  assert.deepEqual(await add('github.com/brillout/skills'), { waiting: true })
  assert.deepEqual(await add('github.com/openagt/skills'), { waiting: true })
  // The same repository again joins the first ask.
  assert.deepEqual(await add('https://github.com/OpenAgt/skills.git'), { waiting: true })
  assert.deepEqual(asked, ['https://github.com/brillout/skills', 'https://github.com/openagt/skills'])
})

test('an answer nobody waited for is not given to who adds the same address later: it is tried anew', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'projects-home-')))
  const before = process.env.HOME
  process.env.HOME = home
  try {
    // Another project's folder is where the repository would go, so nothing is cloned: that is the answer.
    await mkdir(join(home, 'projects', 'shop'), { recursive: true })
    await writeFile(join(home, 'projects', 'shop', 'notes.md'), 'mine')
    let asks = 0
    let known = (): void => {}
    const host = computerRpcHost({ plugins: fakePlugins<GitPlugin>({ git: { accounts: { git: () => (asks++, new Promise(resolve => (known = () => resolve(undefined)))) } } }) })
    const add = () => addFromAddress(host, { address: 'github.com/acme/shop', waitMs: 1 })
    assert.deepEqual(await add(), { waiting: true })
    // The page is closed: the answer comes, and nobody takes it for ten seconds.
    const rest = setTimeout
    t.mock.timers.enable({ apis: ['setTimeout'] })
    known()
    for (let n = 0; n < 50; n++) {
      await new Promise(resolve => rest(resolve, 10))
      t.mock.timers.tick(10_000)
    }
    t.mock.timers.reset()
    assert.deepEqual(await add(), { waiting: true })
    assert.equal(asks, 2)
  } finally {
    if (before === undefined) delete process.env.HOME
    else process.env.HOME = before
    await rm(home, { recursive: true, force: true })
  }
})

test('Settings › Repos reads the folders searched; an add or a removal that names no folder, or one not there, is refused before the list is changed', async () => {
  const host = computerRpcHost()
  await host.settings.set(REPO_FOLDERS, ['/work/clients', '/work/oss'])
  assert.deepEqual(await repoFolders(host, {}), { folders: ['/work/clients', '/work/oss'] })
  assert.deepEqual(await removeFolderToSearch(host, { folder: 7 as unknown as string }), { ok: false, error: 'no folder named' })
  assert.deepEqual(await addFolderToSearch(host, { folder: '  ' }), { ok: false, error: 'no folder named' })
  assert.deepEqual(await addFolderToSearch(host, { folder: '/work/nowhere' }), { ok: false, error: 'There is no folder at /work/nowhere.' })
  assert.deepEqual(await repoFolders(host, {}), { folders: ['/work/clients', '/work/oss'] })
})

test('the folder browser lists a folder of this computer, `~` the home folder', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'projects-browse-')))
  try {
    await mkdir(join(dir, 'shop'))
    const browsed = await browseFolder(computerRpcHost(), { path: dir })
    assert.ok(browsed.ok)
    assert.deepEqual(browsed.folders, [{ name: 'shop', path: join(dir, 'shop'), repo: false }])
    const home = await browseFolder(computerRpcHost(), { path: '~' })
    assert.ok(home.ok)
    assert.equal(home.path, homedir())
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("Settings › Project changes a project's name, description, colour, picture and repos, each part on its own; only the computer's owner, on a computer shared by a team", async () => {
  const settings = memorySettings()
  const record = { id: 'shop-1', path: '/work/shop', addedAt: '2026-11-27T00:00:00.000Z' }
  const blog = { id: 'blog-1', path: '/work/blog', addedAt: '2026-11-27T00:00:00.000Z' }
  await settings.set(PROJECTS, [record, blog])
  const owner = computerRpcHost({ settings })
  const logo = 'data:image/webp;base64,UklGRg=='
  assert.deepEqual(await changeIdentity(owner, { projectId: 'shop-1', label: '  Shop  ', description: ' A shop.\nIt sells things. ', color: PROJECT_COLORS[1], logo, repos: ['https://github.com/vikejs/vike.git', 'github.com/VikeJS/vike', 'git@github.com:me/agent.git'] }), { ok: true })
  const shop = async () => (await settings.get(PROJECTS)).find(project => project.id === 'shop-1')
  assert.deepEqual(await shop(), { ...record, label: 'Shop', description: 'A shop.\nIt sells things.', color: PROJECT_COLORS[1], logo, repos: ['github.com/vikejs/vike', 'github.com/me/agent'] })
  // A part not named stays; `null`, an empty name and an empty description take one off; the other project is left as it was.
  assert.deepEqual(await changeIdentity(owner, { projectId: 'shop-1', logo: null, label: ' ', description: '  ' }), { ok: true })
  assert.deepEqual(await shop(), { ...record, color: PROJECT_COLORS[1], repos: ['github.com/vikejs/vike', 'github.com/me/agent'] })
  assert.deepEqual(await changeIdentity(owner, { projectId: 'shop-1', color: null, repos: [] }), { ok: true })
  assert.deepEqual(await shop(), record)
  assert.deepEqual((await settings.get(PROJECTS))[1], blog)

  // What is not one refuses the whole change, saying why.
  const refusals: [Parameters<typeof changeIdentity>[1], RegExp][] = [
    [{ projectId: 'shop-1', label: 'x'.repeat(61), color: PROJECT_COLORS[0] }, /one line of at most 60/],
    [{ projectId: 'shop-1', description: 'x'.repeat(501) }, /description is at most 500/],
    [{ projectId: 'shop-1', color: '#123456' as (typeof PROJECT_COLORS)[number] }, /not one of the colours/],
    [{ projectId: 'shop-1', logo: 'data:image/svg+xml;base64,PHN2Zz4=' }, /PNG or WebP of at most 64 KB/],
    [{ projectId: 'shop-1', repos: ['/work/blog'] }, /is not a repository's address/],
    [{ projectId: 'shop-1', repos: Array.from({ length: 21 }, (_, i) => `github.com/me/repo-${i}`) }, /at most 20 added repos/],
  ]
  for (const [change, words] of refusals) {
    const answer = await changeIdentity(owner, change)
    assert.equal(answer.ok, false)
    assert.match(answer.ok ? '' : answer.error, words)
  }
  assert.deepEqual(await shop(), record)
  assert.deepEqual(await changeIdentity(owner, { projectId: 'gone', label: 'Gone' }), { ok: false, error: 'There is no such project on this computer.' })

  // On a computer shared by a team, a member sees it and is refused a change; no owner is, the first or another.
  const teammate = computerRpcHost({ settings, caller: { login: 'rom', owner: false, owners: ['suleimansh', 'ana'] } })
  assert.deepEqual(await identityRights(teammate, {}), { mayChange: false })
  assert.deepEqual(await changeIdentity(teammate, { projectId: 'shop-1', label: 'Mine' }), { ok: false, error: "Only @suleimansh or @ana changes a project's name, description, logo and repos." })
  assert.deepEqual(await shop(), record)
  const teamOwner = computerRpcHost({ settings, caller: { login: 'ana', owner: true, owners: ['suleimansh', 'ana'] } })
  assert.deepEqual(await identityRights(teamOwner, {}), { mayChange: true })
  assert.deepEqual(await identityRights(owner, {}), { mayChange: true })
  assert.deepEqual(await changeIdentity(teamOwner, { projectId: 'shop-1', label: 'Shop' }), { ok: true })
  assert.equal((await shop())?.label, 'Shop')
})

test("a project's own repository is never one of the repos beside it", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'projects-own-')))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/me/shop.git'], { cwd: dir })
    const settings = memorySettings()
    await settings.set(PROJECTS, [{ id: 'shop-1', path: dir, addedAt: '2026-11-27T00:00:00.000Z' }])
    assert.deepEqual(await changeIdentity(computerRpcHost({ settings }), { projectId: 'shop-1', repos: ['github.com/me/shop', 'github.com/me/lib'] }), { ok: true })
    assert.deepEqual((await settings.get(PROJECTS))[0]?.repos, ['github.com/me/lib'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("the Projects card reads what each project named is in its own folder; one off the list, or whose folder says nothing, has none", async () => {
  const shop = await realpath(await mkdtemp(join(tmpdir(), 'projects-about-')))
  try {
    await writeFile(join(shop, 'README.md'), '# Shop\n\nThe shop.\n')
    const settings = memorySettings()
    await settings.set(PROJECTS, [
      { id: 'shop-1', path: shop, addedAt: '2026-11-27T00:00:00.000Z' },
      { id: 'gone-1', path: join(shop, 'gone'), addedAt: '2026-11-27T00:00:00.000Z' },
    ])
    const host = computerRpcHost({ settings })
    assert.deepEqual(await about(host, { projectIds: ['shop-1', 'gone-1', 'other'] }), { about: { 'shop-1': { text: 'The shop.', from: 'README.md' } } })
    assert.deepEqual(await about(host, { projectIds: 'shop-1' as unknown as string[] }), { about: {} })
  } finally {
    await rm(shop, { recursive: true, force: true })
  }
})
