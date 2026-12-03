import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner, sessionFolder } from '@openagt/git-branches'
import { chainStore, projectScope, sessionsHome, type GitRunner } from '@openagt/hooks'
import { filesystemBackend } from './backend.js'
import { writeFileWhole } from './files.js'
import { foldersOf, personalFolder, type Folders } from './folders.js'
import { openProjectReader, projectDataDir, projectKeyAt, removeProjectData, SESSIONS_DIR, withProjectData } from './project-data.js'

const real = nodeGitRunner()
const ADDRESS = 'https://example.com/acme/shop.git'
const RETRIED_RM = { recursive: true, force: true, maxRetries: 10 } as const
const there = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

/** A project, with an origin at a made-up address unless said, and folders of its own: nothing touches the real home. */
async function setup(opts: { remote?: boolean } = {}): Promise<{ repo: string; folders: Folders; cleanup: () => Promise<void> }> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'project-data-')))
  const repo = join(base, 'repo')
  await mkdir(repo)
  await real(['init', '-q', '-b', 'main'], repo)
  await real(['config', 'user.email', 't@t'], repo)
  await real(['config', 'user.name', 't'], repo)
  await writeFile(join(repo, 'README.md'), '# t\n')
  await real(['add', '-A'], repo)
  await real(['commit', '-q', '-m', 'init'], repo)
  if (opts.remote !== false) await real(['remote', 'add', 'origin', ADDRESS], repo)
  return { repo, folders: foldersOf({ XDG_CONFIG_HOME: join(base, 'config') }), cleanup: () => rm(base, RETRIED_RM) }
}

const writeNote = (text: string) => (dir: string) => writeFileWhole(join(dir, 'notes', 'a.md'), text)

test('a project is named by its repository address, or by its folder when it has none', async () => {
  const { repo, cleanup } = await setup()
  const { repo: local, cleanup: cleanupLocal } = await setup({ remote: false })
  try {
    assert.equal(await projectKeyAt(repo), 'example.com/acme/shop')
    assert.equal(await projectKeyAt(local), ['local', ...local.split('/').filter(Boolean)].join('/'))
    const odd: GitRunner = async () => 'git@host:../../etc\n'
    assert.equal(await projectKeyAt('/x', odd), 'host/etc')
  } finally {
    await cleanup()
    await cleanupLocal()
  }
})

test("a project's data is plain files in the personal folder, read and written from any of its worktrees; nothing goes into its repository, and no folder is a repository", async () => {
  const { repo, folders, cleanup } = await setup()
  const worktree = join(repo, '..', 'wt')
  try {
    await real(['worktree', 'add', '-q', '-b', 'agent-1', worktree], repo)
    assert.deepEqual(await withProjectData(worktree, writeNote('hi\n'), { folders }), { ok: true })
    const dir = join(folders.personal, 'projects', 'example.com', 'acme', 'shop')
    assert.equal(await projectDataDir(repo, { folders }), dir)
    assert.equal(await readFile(join(dir, 'notes', 'a.md'), 'utf8'), 'hi\n')
    assert.deepEqual(await readdir(folders.personal), ['projects'], 'no .git, no lock file')
    assert.equal(await there(join(repo, '.branches')), false)
    assert.equal((await real(['status', '--porcelain'], repo)).trim(), '')
    const reader = await openProjectReader(repo, { folders })
    assert.equal(await reader.read('notes/a.md'), 'hi\n')
    assert.equal(await reader.read('notes/b.md'), undefined)
    assert.deepEqual(await reader.list('notes'), ['a.md'])
    assert.deepEqual(await reader.list('none'), [])
  } finally {
    await cleanup()
  }
})

test('a write that fails says why', async () => {
  const { repo, folders, cleanup } = await setup()
  try {
    const failed = await withProjectData(
      repo,
      async () => {
        throw new Error('the op broke')
      },
      { folders },
    )
    assert.deepEqual(failed, { ok: false, error: 'the op broke' })
  } finally {
    await cleanup()
  }
})

test("a project's writes take turns, with each other and with the store's saves of that project: none is lost", async () => {
  const { repo, folders, cleanup } = await setup()
  try {
    const add = (name: string) =>
      withProjectData(
        repo,
        async dir => {
          const file = join(dir, 'names.txt')
          const before = await readFile(file, 'utf8').catch(() => '')
          await new Promise(resolve => setTimeout(resolve, 5))
          await writeFileWhole(file, `${before}${name}\n`)
        },
        { folders },
      )
    const store = chainStore([filesystemBackend({ folders })])
    const scope = projectScope({ id: 'shop-1', name: 'shop', dir: repo, remote: 'example.com/acme/shop' })
    const saved = (name: string) => store.save(scope, async files => ({ 'names.txt': `${(await files.read('names.txt')) ?? ''}${name}\n` }))
    await Promise.all([add('ada'), saved('bob'), add('cy'), saved('dee')])
    assert.deepEqual((await store.read(scope, 'names.txt'))?.split('\n').filter(Boolean).sort(), ['ada', 'bob', 'cy', 'dee'])
  } finally {
    await cleanup()
  }
})

test("removing the project's data takes its directory", async () => {
  const { repo, folders, cleanup } = await setup()
  try {
    assert.deepEqual(await removeProjectData(repo, { folders }), { ok: true })
    await withProjectData(repo, writeNote('kept\n'), { folders })
    const dir = join(folders.personal, 'projects', 'example.com', 'acme', 'shop')
    assert.deepEqual(await removeProjectData(repo, { folders }), { ok: true, removed: dir })
    assert.equal(await there(dir), false)
  } finally {
    await cleanup()
  }
})

test('the sessions keep their records in the personal folder, one directory for all of them', async () => {
  const home = sessionsHome()
  const folder = sessionFolder(home, '2026-11-06T10-00-00-000Z')
  await mkdir(folder, { recursive: true })
  try {
    assert.equal(await projectDataDir(folder), join(personalFolder(), SESSIONS_DIR))
    const written = await withProjectData(folder, dir => writeFileWhole(join(dir, 'agents', 'card.json'), '{}'))
    assert.equal(written.ok, true)
    assert.equal(await readFile(join(personalFolder(), SESSIONS_DIR, 'agents', 'card.json'), 'utf8'), '{}')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a project that gets a remote finds the data it kept without one: its sessions' records come with it", async () => {
  const { repo, folders, cleanup } = await setup({ remote: false })
  try {
    assert.deepEqual(await withProjectData(repo, writeNote('kept\n'), { folders }), { ok: true })
    const before = await projectDataDir(repo, { folders })
    await real(['remote', 'add', 'origin', ADDRESS], repo)
    const after = join(folders.personal, 'projects', 'example.com', 'acme', 'shop')
    assert.equal(await projectDataDir(repo, { folders }), after)
    assert.equal(await (await openProjectReader(repo, { folders })).read('notes/a.md'), 'kept\n')
    assert.equal(await there(before), false)
  } finally {
    await cleanup()
  }
})
