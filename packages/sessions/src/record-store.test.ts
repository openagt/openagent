import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import { dataScopeAt, dataDir, writeData, writeFileWhole } from '@openagt/local-data'
import { appendDiary, copyHome, deleteSession, findCopiedSession, findSession, listCopiedSessions, listSessions, patchSession, readDiary, sessionFiles, writeSession } from './record-store.js'
import { ELSEWHERE_DIR, SESSIONS_DIR } from './record.js'

const git = nodeGitRunner()
const RETRIED_RM = { recursive: true, force: true, maxRetries: 10 } as const

/** A repo committing as `email`. */
async function repo(email = 'Dev@Example.com'): Promise<{ root: string; cleanup: () => Promise<void> }> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'logs-store-')))
  await git(['init', '-b', 'main'], root)
  await git(['config', 'user.email', email], root)
  await git(['config', 'user.name', 't'], root)
  await git(['config', 'commit.gpgsign', 'false'], root)
  await writeFile(join(root, 'README.md'), '# t\n')
  await git(['add', '-A'], root)
  await git(['commit', '-m', 'init'], root)
  return { root, cleanup: () => rm(root, RETRIED_RM) }
}

const card = (id: string, over: Record<string, unknown> = {}) => ({ id, startedAt: id.replace(/-(\d\d)-(\d\d)-(\d\d\d)Z$/, ':$1:$2.$3Z'), status: 'done' as const, ...over })
const R1 = '2026-07-04T00-00-00-000Z'
const R2 = '2026-07-05T00-00-00-000Z'
const R3 = '2026-07-06T00-00-00-000Z'

test('a session is recorded under the person the repo commits as; listed newest first; found, read, patched and deleted', async () => {
  const { root, cleanup } = await repo()
  try {
    const wrote = await writeSession(root, card(R2, { intent: 'second', caller: { pid: 1 } }), [{ kind: 'said', text: 'hi' }, { kind: 'ended', status: 'done' }])
    assert.deepEqual(wrote, { ok: true })
    assert.deepEqual(await writeSession(root, card(R1, { intent: 'first' }), []), { ok: true })
    const person = join(await dataDir(await dataScopeAt(root)), SESSIONS_DIR, 'dev@example.com')
    assert.deepEqual(JSON.parse(await readFile(join(person, `${R2}.json`), 'utf8')), { ...card(R2), intent: 'second', caller: { pid: 1 } })
    assert.equal(await readFile(join(person, `${R2}.jsonl`), 'utf8'), '{"kind":"said","text":"hi"}\n{"kind":"ended","status":"done"}\n')

    assert.deepEqual((await listSessions(root)).map(c => [c.id, c.person]), [[R2, 'dev@example.com'], [R1, 'dev@example.com']], 'newest first, each with the person it is kept under')
    assert.deepEqual((await listSessions(root, { since: Date.parse('2026-07-04T12:00:00.000Z') })).map(c => c.id), [R2], 'since keeps the sessions started at or after it')
    assert.deepEqual(await findSession(root, R1), { ...card(R1), intent: 'first' })
    assert.equal(await findSession(root, 'nope'), undefined)
    assert.equal(await findSession(root, '../escape'), undefined)
    assert.deepEqual(await readDiary(root, R2), [{ kind: 'said', text: 'hi' }, { kind: 'ended', status: 'done' }])
    assert.deepEqual(await readDiary(root, R1), [])
    assert.equal(await readDiary(root, 'nope'), undefined)
    assert.deepEqual(await sessionFiles(root, R1), { card: join(person, `${R1}.json`), diary: join(person, `${R1}.jsonl`) })

    assert.equal(await patchSession(root, R1, { branch: 'claude/fix', pr: { number: 7, url: 'https://x/pull/7' } }), true)
    assert.deepEqual((await findSession(root, R1))?.pr, { number: 7, url: 'https://x/pull/7' })
    assert.equal((await findSession(root, R1))?.branch, 'claude/fix')
    assert.equal(await patchSession(root, 'nope', { branch: 'x' }), false, 'no such session: nothing patched')

    // A file another package keeps beside the session, named after its id, goes with it.
    await writeFile(join(person, `${R1}.plan.md`), '# Plan\n')
    assert.deepEqual(await deleteSession(root, R1), { ok: true, found: true })
    assert.deepEqual((await readdir(person)).sort(), [`${R2}.json`, `${R2}.jsonl`], 'its diary and the file beside it went too; another session stays')
    assert.deepEqual((await listSessions(root)).map(c => c.id), [R2])
    assert.deepEqual(await deleteSession(root, R1), { ok: true, found: false }, 'gone already')
  } finally {
    await cleanup()
  }
})

test("a session that works as an account is recorded under the person who started it, not under the account its environment signs the project's commits as", async () => {
  const { root, cleanup } = await repo('Ada@Example.com')
  const identity = join(await realpath(await mkdtemp(join(tmpdir(), 'logs-store-account-'))), 'commits.gitconfig')
  await writeFile(identity, '[user]\n\tname = "octo-agent"\n\temail = "1+octo-agent@users.noreply.github.com"\n')
  const common = await realpath((await git(['rev-parse', '--path-format=absolute', '--git-common-dir'], root)).trim())
  // What a session's environment holds once it works as an account (`sessionEnv`, @openagt/github).
  const account = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: `includeIf.gitdir:${common}.path`, GIT_CONFIG_VALUE_0: identity, GIT_CONFIG_KEY_1: `includeIf.gitdir:${common}/**.path`, GIT_CONFIG_VALUE_1: identity }
  const before = Object.fromEntries(Object.keys(account).map(key => [key, process.env[key]]))
  Object.assign(process.env, account)
  try {
    assert.equal((await git(['config', 'user.email'], root)).trim(), '1+octo-agent@users.noreply.github.com', 'the commits made there are the account\'s')
    assert.equal((await writeSession(root, card(R1), [])).ok, true)
    assert.deepEqual((await listSessions(root)).map(c => [c.id, c.person]), [[R1, 'ada@example.com']])
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(join(identity, '..'), RETRIED_RM)
    await cleanup()
  }
})

test('on a computer shared by a team, a session is recorded under its person, as GitHub knows them, not under the computer’s git user', async () => {
  const { root, cleanup } = await repo('Computer@Example.com')
  try {
    const startedFor = { login: 'suleimansh', id: 13323859, owner: false, owners: ['nitedani'] }
    assert.equal((await writeSession(root, card(R1, { caller: { runner: { host: 'h', startedFor } } }), [])).ok, true)
    assert.equal((await writeSession(root, card(R2), [])).ok, true)
    assert.deepEqual((await listSessions(root)).map(c => [c.id, c.person]), [
      [R2, 'computer@example.com'],
      [R1, '13323859+suleimansh@users.noreply.github.com'],
    ])
  } finally {
    await cleanup()
  }
})

test('a session recorded again stays where it sits, even under another person; a card that does not parse is skipped', async () => {
  const { root, cleanup } = await repo('me@example.com')
  try {
    // Another person's session, filed under them.
    await writeData(await dataScopeAt(root), async dir => {
      await writeFileWhole(join(dir, SESSIONS_DIR, 'them@example.com', `${R3}.json`), JSON.stringify(card(R3, { status: 'running' })))
      await writeFileWhole(join(dir, SESSIONS_DIR, 'them@example.com', `${R3}.jsonl`), '')
      await writeFileWhole(join(dir, SESSIONS_DIR, 'them@example.com', 'broken.json'), '{not json')
    })
    assert.deepEqual((await listSessions(root)).map(c => [c.id, c.status]), [[R3, 'running']])
    // Ended here: the card stays under them, not under me.
    assert.equal((await writeSession(root, card(R3, { status: 'stopped', endedAt: 'later' }), [{ kind: 'ended', status: 'stopped' }])).ok, true)
    const files = await sessionFiles(root, R3)
    assert.ok(files?.card.includes('/them@example.com/'))
    assert.equal((await findSession(root, R3))?.status, 'stopped')
    assert.deepEqual(await readDiary(root, R3), [{ kind: 'ended', status: 'stopped' }])
    assert.equal((await writeSession(root, { ...card('../escape'), id: '../escape' }, [])).ok, false, 'not an id: nothing written')
  } finally {
    await cleanup()
  }
})

test('a folder with no records has no sessions', async () => {
  assert.deepEqual(await listSessions('/nowhere'), [])
})

test("a session with no project is recorded in each listed project it has a copy of too, under sessions/: written, patched and deleted with its own record; a copy of a folder not on the list gets nothing", async () => {
  const listed = await repo()
  const unlisted = await repo()
  const config = await realpath(await mkdtemp(join(tmpdir(), 'logs-store-config-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = config
  try {
    const home = join(config, 'openagent-sessions')
    await mkdir(home, { recursive: true })
    const deps = { projects: async () => [listed.root] }
    const session = card(R1, { intent: 'both', caller: { runner: { host: 'h', repos: [{ name: 'a', from: listed.root }, { name: 'b', from: unlisted.root }] } } })
    assert.equal((await writeSession(home, session, [{ kind: 'said', text: 'hi' }], deps)).ok, true)
    const copies = async (root: string): Promise<string[]> => {
      const dir = join(await dataDir(await dataScopeAt(root)), ELSEWHERE_DIR)
      const files = await readdir(dir, { recursive: true }).catch((): string[] => [])
      return files.filter(file => /\.jsonl?$/.test(file)).sort().map(file => join(dir, file))
    }
    const [copy, diary] = await copies(listed.root)
    assert.ok(copy?.endsWith(`/${R1}.json`), 'its card is in the listed project')
    assert.deepEqual(JSON.parse(await readFile(copy!, 'utf8')), session)
    assert.equal(await readFile(diary!, 'utf8'), '{"kind":"said","text":"hi"}\n', 'and its diary')
    assert.deepEqual(await copies(unlisted.root), [], 'a folder not on the list gets nothing')
    assert.deepEqual(await listSessions(listed.root), [], "never among the project's own sessions")
    assert.deepEqual((await listCopiedSessions(listed.root)).map(session => session.id), [R1], 'listed apart, as the sessions that had a copy of it')
    assert.deepEqual(await listCopiedSessions(unlisted.root), [])

    assert.equal(await patchSession(home, R1, { pr: { number: 3, url: 'https://x/pull/3' } }, deps), true)
    assert.deepEqual(JSON.parse(await readFile(copy!, 'utf8')).pr, { number: 3, url: 'https://x/pull/3' }, 'a late fact reaches the copy')

    assert.equal((await deleteSession(home, R1, deps)).ok, true)
    assert.deepEqual(await copies(listed.root), [], 'deleted there too')
    assert.equal(copyHome(session), home, "a session with no project's copy goes on in the sessions home")
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await listed.cleanup()
    await unlisted.cleanup()
    await rm(config, RETRIED_RM)
  }
})

test("a session in a project is recorded in each other listed project it has a copy of too: by the folder its copy came from, or by the repository its copy opened a pull request on (#2770); its copy names its project", async () => {
  const app = await repo()
  const lib = await repo()
  const site = await repo()
  try {
    // Each its own name: the projects' data is kept by their addresses.
    const owner = `me-${Date.now().toString(36)}`
    await git(['remote', 'add', 'origin', `https://github.com/${owner.toUpperCase()}/Lib.git`], lib.root)
    await git(['remote', 'add', 'origin', `https://github.com/${owner}/app.git`], app.root)
    const deps = { projects: async () => [app.root, lib.root, site.root] }
    const copyOf = async (root: string): Promise<string[]> => {
      const dir = join(await dataDir(await dataScopeAt(root)), ELSEWHERE_DIR)
      return (await readdir(dir, { recursive: true }).catch((): string[] => [])).filter(file => /\.jsonl?$/.test(file)).sort()
    }
    // A clone its agent made itself: no folder it came from, nothing to tell until its pull request is known.
    assert.equal((await writeSession(app.root, card(R1, { status: 'running' }), [{ kind: 'said', text: 'cloning' }], deps)).ok, true)
    assert.deepEqual(await copyOf(lib.root), [])
    const copyPrs = [{ repo: 'lib', number: 59, url: `https://github.com/${owner}/lib/pull/59`, branch: 'agent-x' }]
    assert.equal(await patchSession(app.root, R1, { copyPrs }, deps), true)
    assert.deepEqual(await copyOf(lib.root), [`dev@example.com/${R1}.json`, `dev@example.com/${R1}.jsonl`], 'the pull request its copy opened makes it the repository\'s project\'s too, its diary with it')
    const copied = await findCopiedSession(lib.root, R1)
    assert.equal(copied?.projectDir, app.root, 'naming the project it is in')
    assert.equal(copyHome(copied!), app.root)
    assert.deepEqual(await readDiary(app.root, R1), [{ kind: 'said', text: 'cloning' }])
    assert.equal(await appendDiary(app.root, R1, [{ kind: 'said', text: 'answered' }], deps), true)
    const diary = join(await dataDir(await dataScopeAt(lib.root)), ELSEWHERE_DIR, 'dev@example.com', `${R1}.jsonl`)
    assert.equal(await readFile(diary, 'utf8'), '{"kind":"said","text":"cloning"}\n{"kind":"said","text":"answered"}\n')
    assert.deepEqual((await listCopiedSessions(lib.root)).map(session => session.id), [R1])
    assert.deepEqual(await listSessions(lib.root), [], "never among that project's own sessions")
    assert.deepEqual(await copyOf(app.root), [], 'nor among its own project\'s copies')
    assert.deepEqual(await copyOf(site.root), [], 'a project it has no copy of gets nothing')
    assert.equal((await findSession(app.root, R1))?.projectDir, undefined, 'its own record names no project')

    // A copy made from a project's folder (`branches add`, a repo ticked in Context).
    await writeSession(app.root, card(R2, { caller: { runner: { host: 'h', repos: [{ name: 'site', from: site.root }] } } }), [], deps)
    assert.deepEqual((await listCopiedSessions(site.root)).map(session => [session.id, session.projectDir]), [[R2, app.root]])

    assert.equal((await deleteSession(app.root, R1, deps)).ok, true)
    assert.deepEqual(await copyOf(lib.root), [], 'deleted there too')
  } finally {
    await app.cleanup()
    await lib.cleanup()
    await site.cleanup()
  }
})
