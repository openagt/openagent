import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { ownedRequests } from './session-requests.js'
import { cachedChecks, cachedPrStates, cachedPrsForBranch } from './pulls.js'
import { FIX_CHECK_ASK, FIX_COMMENT_ASK, FIX_CONFLICT_ASK } from './checks.js'
import type { Request } from './requests.js'
import type { SessionStatus, SessionSummary } from '@openagt/sessions'
import { rpcHost } from '@openagt/ui/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cliWiring } from './host-accounts.js'
import type { InboxLine } from '@openagt/agent-driver'
import { checksHelp, fixPr, sessionPrs } from './server.js'

// The session's pull requests, as the row above its message box shows them.

/** A repository with no folder here is read at GitHub by its name (`requests --repo`): gh is scripted, as the account sessions use, and says what each was asked. */
const ghAsked: string[] = []
/** The repositories whose open requests' checks were read, by name, apart. */
const checksAsked: string[] = []
const GH_LISTS: Record<string, unknown[]> = {}
cliWiring.deps = {
  gh: async args => {
    const repo = args[args.indexOf('--repo') + 1]!
    if (args[0] === 'run') return 'test\tRun tests\t2026-12-11T10:00:00.0000000Z FAIL cart.test.ts\n'
    if (args.some(arg => arg.endsWith(',statusCheckRollup'))) {
      checksAsked.push(repo)
      return '[]'
    }
    ghAsked.push(repo)
    return JSON.stringify(GH_LISTS[repo] ?? [])
  },
  env: { XDG_CONFIG_HOME: '/cfg', GH_CONFIG_DIR: '/cfg/openagent-github/octo' },
}

const SESSION = '2026-11-26T00-43-44-681Z'
const found = (said: Partial<SessionSummary>) => async (): Promise<SessionSummary[]> => [sessionSummary(said)]

test("a session's copies' pull requests are its own too, after the project's: a session with no project has only theirs", async () => {
  const own = { number: 47, url: 'https://github.com/o/test-project/pull/47' }
  const copy = { repo: 'oa-newuser', number: 9, url: 'https://github.com/o/oa-newuser/pull/9' }
  const both = rpcHost({ root: '/nowhere', plugins: pluginsWithSessions({ list: found({ pr: own, copyPrs: [copy] }) }) })
  assert.deepEqual((await sessionPrs(both, { sessionId: SESSION })).map(pr => pr.number), [47, 9])
  const copiesOnly = rpcHost({ root: '/nowhere', plugins: pluginsWithSessions({ list: found({ copyPrs: [copy] }) }) })
  assert.deepEqual(await sessionPrs(copiesOnly, { sessionId: SESSION }), [{ number: 9, url: copy.url }])
})

test("a working session's requests are read off its checkout, as soon as each is opened: the one on the branch it is on, after the ones its account opened on the branches it left; they are kept as its own", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'session-prs-'))
  try {
    const git = (at: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: at } })
    git('2026-12-05T21:38:00Z', 'init', '-q', '-b', 'agent-merged-pr-leaves-queue')
    git('2026-12-05T21:38:00Z', 'remote', 'add', 'origin', 'https://github.com/o/shop.git')
    git('2026-12-05T21:38:00Z', 'commit', '-q', '--allow-empty', '-m', 'first')
    git('2026-12-05T21:57:00Z', 'switch', '-q', '-c', 'agent-session-copies-like-project')
    // A contributor's request, checked out to review it, and left.
    git('2026-12-05T22:01:00Z', 'switch', '-q', '-c', 'codex/literal-hash-fragment-links')
    git('2026-12-05T22:10:00Z', 'switch', '-q', '-c', 'agent-home-button-opens-home')
    const request = (number: number, branch: string, createdAt: string, author = 'me-agent'): Request => ({ number, url: `https://github.com/o/shop/pull/${number}`, state: 'open', title: `Request ${number}`, draft: false, branch, head: '', createdAt, author })
    const listed = [
      request(2400, 'agent-session-copies-like-project', '2026-12-01T10:00:00Z'),
      request(2508, 'agent-merged-pr-leaves-queue', '2026-12-05T21:51:44Z'),
      request(2509, 'agent-session-copies-like-project', '2026-12-05T22:10:01Z'),
      request(2510, 'agent-home-button-opens-home', '2026-12-05T22:13:53Z'),
      request(2507, 'codex/literal-hash-fragment-links', '2026-12-05T21:45:00Z', 'a-contributor'),
      { ...request(7, 'agent-merged-pr-leaves-queue', '2026-12-05T21:52:00Z'), url: 'https://github.com/someone/else/pull/7' },
    ]
    // The project's requests, and the branch's, as this process last read them.
    const gitHost = async () => ({ requests: async (query: { branch?: string }) => ({ ok: true as const, requests: listed.filter(pr => query.branch === undefined || pr.branch === query.branch) }) })
    await cachedPrStates(dir, gitHost)
    await cachedPrsForBranch(dir, 'agent-home-button-opens-home', gitHost)
    const record: Partial<SessionSummary> = { status: 'working', startedAt: '2026-12-05T21:38:42.875Z', branch: 'agent-home-button-opens-home', options: { github: { account: 'Me-Agent' } } }
    const working = rpcHost({ root: dir, plugins: pluginsWithSessions({ list: found({ ...record, checkout: dir }) }) })
    assert.deepEqual(await sessionPrs(working, { sessionId: SESSION }), [
      { number: 2508, url: 'https://github.com/o/shop/pull/2508', state: 'open' },
      { number: 2509, url: 'https://github.com/o/shop/pull/2509', state: 'open' },
      { number: 2510, url: 'https://github.com/o/shop/pull/2510', state: 'open' },
    ])
    const theirs = ownedRequests().filter(pr => pr.session === SESSION && pr.url.includes('/o/shop/')).map(pr => [pr.number, pr.branch, pr.session])
    assert.deepEqual(theirs.sort(), [
      [2508, 'agent-merged-pr-leaves-queue', SESSION],
      [2509, 'agent-session-copies-like-project', SESSION],
      [2510, 'agent-home-button-opens-home', SESSION],
    ])
    // Ended, its record names them, each once, its own last; nothing is read off its checkout.
    const ended = rpcHost({ root: dir, plugins: pluginsWithSessions({ list: found({ ...record, status: 'done', pr: { number: 2510, url: listed[3]!.url }, earlierPrs: [{ number: 2508, url: listed[1]!.url }, { number: 2509, url: listed[2]!.url }], checkout: dir }) }) })
    assert.deepEqual((await sessionPrs(ended, { sessionId: SESSION })).map(pr => pr.number), [2508, 2509, 2510])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a working session's requests from any branch of its copies are its own as soon as each is opened: one from a second checkout made in the copy too (vikejs/vike#3858, #2577)", async () => {
  const config = mkdtempSync(join(tmpdir(), 'session-prs-copies-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = config
  try {
    const vike = join(config, 'openagent-sessions', SESSION, 'vike')
    mkdirSync(vike, { recursive: true })
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: vike, encoding: 'utf8' })
    git('init', '-q', '-b', 'agent-session')
    git('remote', 'add', 'origin', 'https://github.com/vikejs/vike.git')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    git('worktree', 'add', '-q', '-b', 'agent-previous-page-context-hydration', join(vike, '.branches', 'agent-previous-page-context-hydration'))
    const request = (number: number, branch: string, createdAt: string, author = 'brillout-agent'): Request => ({ number, url: `https://github.com/vikejs/vike/pull/${number}`, state: 'open', title: `Request ${number}`, draft: false, branch, head: '', createdAt, author })
    const listed = [
      request(3857, 'agent-session', '2026-12-08T07:10:00Z'),
      request(3858, 'agent-previous-page-context-hydration', '2026-12-08T08:00:00Z'),
      request(3800, 'agent-previous-page-context-hydration', '2026-12-01T08:00:00Z'),
      request(3859, 'agent-session', '2026-12-08T08:05:00Z', 'someone-else'),
    ]
    // The copy's repository, as this process last read it.
    await cachedPrStates(vike, async () => ({ requests: async () => ({ ok: true as const, requests: listed }) }))
    const record: Partial<SessionSummary> = { status: 'working', startedAt: '2026-12-08T06:57:33.642Z', copyPrs: [{ repo: 'vike', number: 3857, url: listed[0]!.url }], options: { github: { account: 'brillout-agent' } } }
    const working = rpcHost({ root: '/nowhere', plugins: pluginsWithSessions({ list: found(record) }) })
    assert.deepEqual((await sessionPrs(working, { sessionId: SESSION })).map(pr => [pr.number, pr.state]), [
      [3857, 'open'],
      [3858, 'open'],
    ])
    const theirs = ownedRequests().filter(pr => pr.session === SESSION && pr.url.includes('/vikejs/vike/pull/385')).map(pr => [pr.number, pr.repo, pr.session])
    assert.deepEqual(theirs.sort(), [
      [3857, 'vike', SESSION],
      [3858, 'vike', SESSION],
    ])
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    rmSync(config, { recursive: true, force: true })
  }
})

test("a working session's requests opened from a clone outside it are its own as soon as each is opened, as it noted them: another repository's read at GitHub by its name, the project's own with its earlier ones (#2664)", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'session-prs-noted-'))
  try {
    execFileSync('git', ['init', '-q', '-b', 'agent-assets'], { cwd: dir })
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/vikejs/vike.git'], { cwd: dir })
    mkdirSync(join(dir, '.openagent'))
    const react = { repo: 'vike-react', number: 263, url: 'https://github.com/vikejs/vike-react/pull/263', branch: 'assets' }
    const own = { repo: 'vike', number: 3873, url: 'https://github.com/vikejs/vike/pull/3873', branch: 'bump' }
    writeFileSync(join(dir, '.openagent', `${SESSION}.github-opened.jsonl`), [react, own].map(pr => JSON.stringify(pr) + '\n').join(''))
    const row = (pr: typeof react) => ({ number: pr.number, url: pr.url, state: 'OPEN', title: 'Bump', isDraft: false, headRefName: pr.branch, headRefOid: '', createdAt: '2026-12-09T16:00:00Z' })
    GH_LISTS['vikejs/vike-react'] = [row(react)]
    await cachedPrStates(dir, async () => ({ requests: async () => ({ ok: true as const, requests: [{ ...row(own), state: 'open' as const, title: 'Bump', draft: false, branch: own.branch, head: '' }] }) }))
    const record: Partial<SessionSummary> = { status: 'working', startedAt: '2026-12-09T15:09:32.276Z', branch: 'agent-assets' }
    const working = rpcHost({ root: dir, plugins: pluginsWithSessions({ list: found({ ...record, checkout: dir }) }) })
    assert.deepEqual((await sessionPrs(working, { sessionId: SESSION })).map(pr => pr.number), [3873, 263])
    assert.deepEqual(ghAsked.filter(repo => repo.startsWith('vikejs/')), ['vikejs/vike-react'], 'the project is read as it always is; the other repository by its name')
    assert.deepEqual(checksAsked.filter(repo => repo.startsWith('vikejs/')), ['vikejs/vike-react'], "its open requests' checks too, in one read")
    // Read again, each stands as GitHub said, and both are kept as the session's.
    assert.deepEqual((await sessionPrs(working, { sessionId: SESSION })).map(pr => [pr.number, pr.state]), [
      [3873, 'open'],
      [263, 'open'],
    ])
    const theirs = ownedRequests().filter(pr => pr.session === SESSION && (pr.number === 263 || pr.number === 3873)).map(pr => [pr.number, pr.repo, pr.session])
    assert.deepEqual(theirs.sort(), [
      [263, 'vike-react', SESSION],
      [3873, undefined, SESSION],
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a failed check: a press asks the session, with the check's log, never while it works", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fix-checks-'))
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir })
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/o/fix.git'], { cwd: dir })
    const url = 'https://github.com/o/fix/pull/5'
    const job = 'https://github.com/o/fix/actions/runs/1/job/2'
    const conflicting = 'https://github.com/o/fix/pull/7'
    await cachedChecks(dir, 'o/fix', { read: async () => [{ url, checks: [{ name: 'lint', state: 'passed' }, { name: 'test', state: 'failed', url: job }] }, { url: conflicting, checks: [{ name: 'lint', state: 'passed' }], conflictsWith: 'main' }] })
    const project = { id: 'fix', name: 'fix', dir }
    const said: InboxLine[] = []
    let status: SessionStatus = 'done'
    const host = rpcHost({ root: dir, project: async () => project, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ status, branch: 'agent-fix', pr: { number: 5, url } })], steer: async (_run, line) => void said.push(line) }) })

    // The press is offered: whatever else may hand the session its red check, a press while it works is refused (#3003).
    assert.deepEqual(await checksHelp(host, { sessionId: SESSION, url }), { asked: false })

    // Never while it works.
    status = 'working'
    assert.deepEqual(await fixPr(host, { sessionId: SESSION, url }), { ok: false, error: 'This session is still working: ask again once it has finished.' })
    status = 'done'
    assert.equal((await fixPr(host, { sessionId: SESSION, url: 'https://github.com/o/fix/pull/6' })).ok, false, "another session's request")
    assert.deepEqual(await fixPr(host, { sessionId: SESSION, url }), { ok: true })
    assert.equal(said.length, 1)
    const line = said[0]!
    assert.equal(line.kind, 'message')
    assert.equal(
      line.kind === 'message' ? line.text : '',
      `On your pull request #5 (${url}):\n- The check "test" failed (${job}).\n  Its log:\n\n\`\`\`\nFAIL cart.test.ts\n\`\`\`\n\n${FIX_CHECK_ASK}\n${FIX_COMMENT_ASK}`,
    )
    assert.deepEqual(await checksHelp(host, { sessionId: SESSION, url }), { asked: true }, 'its hover says it is on it')

    // A conflict with the branch it goes into is fixed as a red check is.
    const other = { ...host, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ status, branch: 'agent-fix', pr: { number: 7, url: conflicting } })], steer: async (_run, line) => void said.push(line) }) }
    assert.deepEqual(await fixPr(other, { sessionId: SESSION, url: conflicting }), { ok: true })
    const conflict = said[1]!
    assert.equal(
      conflict.kind === 'message' ? conflict.text : '',
      `On your pull request #7 (${conflicting}):\n- It conflicts with main, which moved since.\n\n${FIX_CONFLICT_ASK}\n${FIX_COMMENT_ASK}`,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
