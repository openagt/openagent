import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import type { GhRunner } from './gh.js'
import { openRequest, requestNumber } from './open.js'
import { mergeRequest } from './merge.js'

// Opening and landing a request, with gh scripted: the assertion is about what is asked of GitHub
// and what the answer becomes. Real git only for the current branch.

const git = nodeGitRunner()

async function repo(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-open-')))
  await git(['init', '-q', '-b', 'agent-fix'], dir)
  await git(['config', 'user.email', 't@t'], dir)
  await git(['config', 'user.name', 't'], dir)
  await writeFile(join(dir, 'a.txt'), 'a\n')
  await git(['add', '-A'], dir)
  await git(['commit', '-q', '-m', 'init'], dir)
  return dir
}

/** A gh that records every call: no request open at first, then the one it "created". */
function fakeGh(over: { merge?: (args: string[]) => Promise<string>; view?: object; required?: string[] } = {}): { gh: GhRunner; calls: string[][] } {
  const calls: string[][] = []
  let opened: { number: number; url: string } | undefined
  const gh: GhRunner = async args => {
    calls.push(args)
    if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify(opened && args[args.indexOf('--head') + 1] === 'agent-fix' ? [{ number: opened.number, url: opened.url, state: 'OPEN', headRefName: 'agent-fix' }] : [])
    if (args[0] === 'pr' && args[1] === 'create') {
      opened = { number: 42, url: 'https://github.com/o/r/pull/42' }
      return `Creating pull request…\n${opened.url}\n`
    }
    if (args[0] === 'pr' && args[1] === 'merge') return over.merge ? over.merge(args) : ''
    if (args[0] === 'pr' && args[1] === 'checks') return over.required ? JSON.stringify(over.required.map(name => ({ name }))) : Promise.reject(new Error("no required checks reported on the 'agent-fix' branch"))
    if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ state: 'OPEN', isDraft: false, ...over.view })
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  return { gh, calls }
}

test('open: the request is opened with the given words on the current branch, and armed on request; a second open answers the open one', async () => {
  const dir = await repo()
  try {
    const { gh, calls } = fakeGh()
    const first = await openRequest(dir, { title: 'Fix it', body: 'Fixed.', merge: true, gh })
    assert.deepEqual(first, { ok: true, branch: 'agent-fix', request: { number: 42, url: 'https://github.com/o/r/pull/42' }, existing: false, merge: { outcome: 'auto-armed' } })
    assert.deepEqual(calls[0]!.slice(0, 6), ['pr', 'list', '--state', 'open', '--head', 'agent-fix'])
    assert.deepEqual(calls[1], ['pr', 'create', '--head', 'agent-fix', '--title', 'Fix it', '--body', 'Fixed.'])
    // Asked first where it goes, for the rulesets there, and whom the issues it closes were opened by: it closes none.
    assert.deepEqual(calls[2], ['pr', 'view', '42', '--json', 'url,baseRefName'])
    assert.deepEqual(calls[3], ['pr', 'view', '42', '--json', 'url,body,closingIssuesReferences'])
    assert.deepEqual(calls[4], ['pr', 'view', '42', '--json', 'mergeStateStatus'])
    assert.deepEqual(calls[5], ['pr', 'merge', '42', '--squash', '--auto'])

    const again = await openRequest(dir, { title: 'ignored', gh })
    assert.deepEqual(again, { ok: true, branch: 'agent-fix', request: { number: 42, url: 'https://github.com/o/r/pull/42' }, existing: true })
    assert.equal(calls.filter(c => c[1] === 'create').length, 1, 'no second request')

    const named = await openRequest(dir, { branch: 'other', title: 'Other', gh })
    assert.equal(named.ok && named.branch, 'other')
    assert.deepEqual(calls.at(-1)!.slice(0, 8), ['pr', 'create', '--head', 'other', '--title', 'Other', '--body', ''])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("open: from the branch's checkout, the latest of the branch it goes into is merged in and pushed before the request opens, so it is never born conflicting; one that conflicts opens nothing (#2885)", async () => {
  const dir = await repo()
  try {
    const origin = `${dir}-origin.git`
    await git(['init', '-q', '--bare', '-b', 'main', origin], dir)
    await git(['remote', 'add', 'origin', origin], dir)
    await git(['push', '-q', 'origin', 'agent-fix:main'], dir)
    await git(['remote', 'set-head', 'origin', 'main'], dir)
    await writeFile(join(dir, 'b.txt'), 'b\n')
    await git(['add', '-A'], dir)
    await git(['commit', '-q', '-m', 'fix'], dir)
    await git(['push', '-q', 'origin', 'agent-fix'], dir)
    // Main moves while the agent works, in another file.
    const moveMain = async (file: string, text: string): Promise<string> => {
      await git(['switch', '-q', '-c', `main-${file}`, 'origin/main'], dir)
      await writeFile(join(dir, file), text)
      await git(['add', '-A'], dir)
      await git(['commit', '-q', '-m', `main: ${file}`], dir)
      await git(['push', '-q', 'origin', 'HEAD:main'], dir)
      await git(['fetch', '-q', 'origin'], dir)
      await git(['switch', '-q', 'agent-fix'], dir)
      return (await git(['rev-parse', 'origin/main'], dir)).trim()
    }
    const moved = await moveMain('c.txt', 'c\n')
    const { gh, calls } = fakeGh()
    const opened = await openRequest(dir, { title: 'Fix it', gh })
    assert.equal(opened.ok, true)
    const pushed = (await git(['rev-parse', 'refs/heads/agent-fix'], origin)).trim()
    assert.equal(pushed, (await git(['rev-parse', 'HEAD'], dir)).trim(), 'the merge is pushed')
    await git(['merge-base', '--is-ancestor', moved, pushed], dir)
    assert.equal(calls.filter(c => c[1] === 'create').length, 1)

    // Main changes the line the branch changed: nothing is opened nor pushed, and it says what to do.
    await writeFile(join(dir, 'b.txt'), 'b, the fix\n')
    await git(['commit', '-q', '-am', 'more'], dir)
    await git(['push', '-q', 'origin', 'agent-fix'], dir)
    const head = (await git(['rev-parse', 'HEAD'], dir)).trim()
    await moveMain('b.txt', 'b, main\n')
    const later = fakeGh()
    const refused = await openRequest(dir, { title: 'Fix it', gh: later.gh })
    assert.equal(refused.ok === false && refused.reason, 'conflict')
    assert.deepEqual(refused.ok === false && refused.reason === 'conflict' ? refused.files : [], ['b.txt'])
    assert.deepEqual(later.calls, [], 'GitHub is asked nothing')
    assert.equal((await git(['rev-parse', 'HEAD'], dir)).trim(), head, 'the merge undone')
    assert.equal((await git(['rev-parse', 'refs/heads/agent-fix'], origin)).trim(), head)
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(`${dir}-origin.git`, { recursive: true, force: true })
  }
})

test("open: from the branch's checkout, a branch origin lacks is pushed before the request opens, though main brought nothing: never pushed, or with a commit not pushed yet (#3093)", async () => {
  const dir = await repo()
  try {
    const origin = `${dir}-origin.git`
    await git(['init', '-q', '--bare', '-b', 'main', origin], dir)
    await git(['remote', 'add', 'origin', origin], dir)
    await git(['push', '-q', 'origin', 'agent-fix:main'], dir)
    await git(['remote', 'set-head', 'origin', 'main'], dir)
    await writeFile(join(dir, 'b.txt'), 'b\n')
    await git(['add', '-A'], dir)
    await git(['commit', '-q', '-m', 'fix'], dir)
    const tipOn = (where: string): Promise<string> => git(['rev-parse', '--verify', '--quiet', 'refs/heads/agent-fix'], where).then(out => out.trim(), () => '')
    assert.equal(await tipOn(origin), '', 'never pushed')
    const first = fakeGh()
    assert.equal((await openRequest(dir, { title: 'Fix it', gh: first.gh })).ok, true)
    assert.equal(await tipOn(origin), await tipOn(dir), 'pushed before the request opened')
    assert.equal(first.calls.filter(c => c[1] === 'create').length, 1)
    // A commit made since, not pushed: pushed too.
    await writeFile(join(dir, 'b.txt'), 'b, the fix\n')
    await git(['commit', '-q', '-am', 'more'], dir)
    await openRequest(dir, { title: 'Fix it', gh: fakeGh().gh })
    assert.equal(await tipOn(origin), await tipOn(dir))
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(`${dir}-origin.git`, { recursive: true, force: true })
  }
})

test('open: a named base is the branch the request goes into; with none, gh is told none and the default branch takes it', async () => {
  const dir = await repo()
  try {
    const into = fakeGh()
    await openRequest(dir, { title: 'Fix it', base: 'login-page', gh: into.gh })
    const create = into.calls.find(c => c[1] === 'create')!
    assert.equal(create[create.indexOf('--base') + 1], 'login-page')
    const plain = fakeGh()
    await openRequest(dir, { title: 'Fix it', gh: plain.gh })
    assert.equal(plain.calls.find(c => c[1] === 'create')!.includes('--base'), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("open: a branch on a fork the checkout does not push to, named with --fork, is opened from there, and nothing is pushed to origin (#3121)", async () => {
  const dir = await repo()
  try {
    const origin = `${dir}-origin.git`
    await git(['init', '-q', '--bare', '-b', 'main', origin], dir)
    await git(['remote', 'add', 'origin', origin], dir)
    await git(['push', '-q', 'origin', 'agent-fix:main'], dir)
    await git(['remote', 'set-head', 'origin', 'main'], dir)
    await writeFile(join(dir, 'b.txt'), 'b\n')
    await git(['add', '-A'], dir)
    await git(['commit', '-q', '-m', 'fix'], dir)
    const { gh, calls } = fakeGh()
    assert.equal((await openRequest(dir, { title: 'Fix it', fork: 'octo-agent/r-1', gh })).ok, true)
    const create = calls.find(c => c[1] === 'create')!
    assert.equal(create[create.indexOf('--head') + 1], 'octo-agent:agent-fix')
    assert.equal((await git(['branch', '--list', 'agent-fix'], origin)).trim(), '', 'origin has no such branch')
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(`${dir}-origin.git`, { recursive: true, force: true })
  }
})

test("a branch pushed to a fork, origin's push address, is opened from that fork", async () => {
  const dir = await repo()
  try {
    await git(['remote', 'add', 'origin', 'https://github.com/brillout/gemskills.git'], dir)
    await git(['remote', 'set-url', '--push', 'origin', 'https://github.com/brillout-agent/gemskills.git'], dir)
    const { gh, calls } = fakeGh()
    assert.equal((await openRequest(dir, { title: 'Fix it', gh })).ok, true)
    assert.deepEqual(calls.find(c => c[1] === 'create')!.slice(0, 4), ['pr', 'create', '--head', 'brillout-agent:agent-fix'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a draft is a draft unless the merge is armed; a detached working directory with no --branch is no-branch; a create gh refuses is open-failed with its line', async () => {
  const dir = await repo()
  try {
    const { gh, calls } = fakeGh()
    assert.equal((await openRequest(dir, { title: 'D', draft: true, gh })).ok, true)
    assert.ok(calls.find(c => c[1] === 'create')!.includes('--draft'))
    const { gh: gh2, calls: calls2 } = fakeGh()
    assert.equal((await openRequest(dir, { title: 'D', draft: true, merge: true, gh: gh2 })).ok, true)
    assert.ok(!calls2.find(c => c[1] === 'create')!.includes('--draft'))

    await git(['checkout', '-q', '--detach'], dir)
    assert.deepEqual(await openRequest(dir, { title: 'x', gh }), { ok: false, reason: 'no-branch' })

    const refusing: GhRunner = async args => {
      if (args[1] === 'list') return '[]'
      throw new Error('GraphQL: No commits between main and agent-fix')
    }
    assert.deepEqual(await openRequest(dir, { branch: 'agent-fix', title: 'x', gh: refusing }), { ok: false, reason: 'open-failed', branch: 'agent-fix', detail: 'GraphQL: No commits between main and agent-fix' })
    // A branch never pushed: GitHub says four things of it, and none is what to do.
    const unpushed: GhRunner = async args => {
      if (args[1] === 'list') return '[]'
      throw new Error("pull request create failed: GraphQL: Head sha can't be blank, Base sha can't be blank, No commits between main and agent-fix, Head ref must be a branch (createPullRequest)")
    }
    assert.deepEqual(await openRequest(dir, { branch: 'agent-fix', title: 'x', gh: unpushed }), { ok: false, reason: 'open-failed', branch: 'agent-fix', detail: 'GitHub does not have the branch: commit your work, push it with `branches push`, then open it again' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('where GitHub will not arm auto-merge: an already green request is merged at once, a repository without auto-merge gets the watcher, any other refusal is merge-failed beside the open request', async () => {
  const dir = await repo()
  try {
    const green = fakeGh({ merge: async args => (args.includes('--auto') ? Promise.reject(new Error('Pull request is in clean status')) : '') })
    const merged = await openRequest(dir, { title: 'x', merge: true, gh: green.gh })
    assert.deepEqual(merged.ok && merged.merge, { outcome: 'merged' })
    assert.deepEqual(green.calls.filter(c => c[1] === 'merge'), [['pr', 'merge', '42', '--squash', '--auto'], ['pr', 'merge', '42', '--squash']])

    const watched: string[] = []
    const off = fakeGh({ merge: async () => Promise.reject(new Error('Pull request auto-merge is not allowed for this repository')) })
    const watching = await openRequest(dir, { title: 'x', merge: true, gh: off.gh, watch: async (r, n) => void watched.push(`${r}#${n}`) })
    assert.deepEqual(watching.ok && watching.merge, { outcome: 'watching' })
    assert.deepEqual(watched, [`${dir}#42`])

    const other = fakeGh({ merge: async () => Promise.reject(new Error('Pull request is not mergeable')) })
    assert.deepEqual(await openRequest(dir, { title: 'x', merge: true, gh: other.gh }), { ok: false, reason: 'merge-failed', branch: 'agent-fix', request: { number: 42, url: 'https://github.com/o/r/pull/42' }, detail: 'Pull request is not mergeable' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("where GitHub requires no check, and so would merge at once: a check still running is waited for by the watcher, a failed one stops an agent's merge, and a person's goes; where it requires some, only those count", async () => {
  const ran = (conclusion: string) => [{ __typename: 'CheckRun', name: 'test', status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion }]
  const watched: number[] = []
  const land = async (statusCheckRollup: object[], how: { byPerson?: true; says?: string; required?: string[] } = {}) => {
    // What GitHub works out of a request just opened it says a moment later: then its refusal says it.
    const { gh, calls } = fakeGh({ ...(how.required ? { required: how.required } : {}), view: { mergeStateStatus: how.says ? 'UNKNOWN' : 'UNSTABLE', statusCheckRollup }, merge: async args => (how.says && args.includes('--auto') ? Promise.reject(new Error(how.says)) : '') })
    const outcome = await mergeRequest('/r', 5, { gh, watch: async (_repo, number) => void watched.push(number), ...(how.byPerson ? { byPerson: true } : {}) })
    return { outcome, merged: calls.filter(call => call[1] === 'merge' && !(how.says && call.includes('--auto'))).length }
  }
  const says = 'GraphQL: Pull request Pull request is in unstable status (enablePullRequestAutoMerge)'
  assert.deepEqual(await land(ran('')), { outcome: { outcome: 'watching' }, merged: 0 })
  assert.deepEqual(await land(ran(''), { says }), { outcome: { outcome: 'watching' }, merged: 0 })
  assert.deepEqual(await land(ran(''), { byPerson: true }), { outcome: { outcome: 'watching' }, merged: 0 })
  assert.deepEqual(watched, [5, 5, 5])
  assert.deepEqual(await land(ran('FAILURE')), { outcome: { outcome: 'failed', error: 'its checks failed: test' }, merged: 0 })
  assert.deepEqual(await land(ran('FAILURE'), { says }), { outcome: { outcome: 'failed', error: 'its checks failed: test' }, merged: 0 })
  assert.equal((await land(ran('FAILURE'), { byPerson: true })).merged, 1)
  assert.deepEqual(await land(ran('SUCCESS'), { says }), { outcome: { outcome: 'merged' }, merged: 1 })
  for (const conclusion of ['', 'FAILURE']) assert.equal((await land(ran(conclusion), { required: ['build'] })).merged, 1)
})

test('a request GitHub lists no checks of yet, pushed a moment ago, is left to the watcher, which waits for them; one that has had none for minutes is merged at once', async () => {
  const says = 'GraphQL: Pull request Pull request is in clean status (enablePullRequestAutoMerge)'
  const land = async (agoMs: number, mergeStateStatus: string) => {
    const { gh, calls } = fakeGh({ view: { mergeStateStatus, statusCheckRollup: [], updatedAt: new Date(Date.now() - agoMs).toISOString() }, merge: async args => (mergeStateStatus === 'UNKNOWN' && args.includes('--auto') ? Promise.reject(new Error(says)) : '') })
    const { outcome } = await mergeRequest('/r', 5, { gh, watch: async () => {} })
    return [outcome, calls.filter(call => call[1] === 'merge' && !(mergeStateStatus === 'UNKNOWN' && call.includes('--auto'))).length]
  }
  for (const status of ['CLEAN', 'UNKNOWN']) {
    assert.deepEqual(await land(3_000, status), ['watching', 0], status)
    assert.equal((await land(10 * 60_000, status))[1], 1, status)
  }
})

test('a repository that allows no squash gets a merge commit, or a rebase where it allows only that; any other refusal is said', async () => {
  const allowing = (method: string, refusal: (how: string) => string) => fakeGh({ merge: async args => (args.includes(method) ? '' : Promise.reject(new Error(refusal(args[3]!)))) })
  const off = (how: string) => ({ '--squash': 'GraphQL: Squash merges are not allowed on this repository. (mergePullRequest)', '--merge': 'GraphQL: Merge commits are not allowed on this repository. (mergePullRequest)', '--rebase': 'GraphQL: Rebase merges are not allowed on this repository. (mergePullRequest)' })[how]!
  for (const method of ['--merge', '--rebase']) assert.deepEqual(await mergeRequest('/r', 5, { gh: allowing(method, off).gh }), { outcome: 'auto-armed' }, method)
  const conflicting = allowing('--merge', () => 'Pull request is not mergeable: the merge commit cannot be cleanly created')
  assert.equal((await mergeRequest('/r', 5, { gh: conflicting.gh })).outcome, 'failed')
  assert.equal(conflicting.calls.filter(call => call[1] === 'merge').length, 1)
})

test('merge: a draft is marked ready, then the merge is armed as --merge arms it; a request not open is said; a view that fails is a failure', async () => {
  const calls: string[][] = []
  const gh = (view: unknown): GhRunner => async args => {
    calls.push(args)
    if (args[1] === 'view') return JSON.stringify(view)
    return ''
  }
  assert.deepEqual(await mergeRequest('/r', 5, { gh: gh({ state: 'OPEN', isDraft: true }) }), { outcome: 'auto-armed' })
  assert.deepEqual(calls, [['pr', 'view', '5', '--json', 'state,isDraft'], ['pr', 'view', '5', '--json', 'url,baseRefName'], ['pr', 'view', '5', '--json', 'url,body,closingIssuesReferences'], ['pr', 'ready', '5'], ['pr', 'view', '5', '--json', 'mergeStateStatus'], ['pr', 'merge', '5', '--squash', '--auto'], ['pr', 'view', '5', '--json', 'state']])
  calls.length = 0
  assert.deepEqual(await mergeRequest('/r', 5, { gh: gh({ state: 'OPEN', isDraft: false }), byPerson: true }), { outcome: 'auto-armed' })
  assert.deepEqual(calls.map(c => c[1]), ['view', 'view', 'view', 'merge', 'view'], "a person's merge asks nothing of the issues it closes")
  assert.deepEqual(await mergeRequest('/r', 5, { gh: gh({ state: 'MERGED' }) }), { outcome: 'not-open', state: 'MERGED' })
  const failing: GhRunner = async () => {
    throw new Error('gh: not logged in')
  }
  assert.deepEqual(await mergeRequest('/r', 5, { gh: failing }), { outcome: 'failed', error: 'gh: not logged in' })
  assert.equal(requestNumber('https://github.com/o/r/pull/42'), 42)
  assert.equal(requestNumber('https://github.com/o/r/pulls'), undefined)
})

/**
 * GitHub with request 42 open, closing the issues `closes` links, its body `body`; each issue's author
 * by number, and the authors who can write to the project.
 */
function closingGh(opts: { body?: string; closes?: number[]; authors: Record<number, string | null>; writers: string[]; prs?: number[] }): { gh: GhRunner; calls: string[][] } {
  const calls: string[][] = []
  const gh: GhRunner = async args => {
    calls.push(args)
    if (args[1] === 'view' && args.includes('url,body,closingIssuesReferences')) {
      return JSON.stringify({ url: 'https://github.com/o/r/pull/42', body: opts.body ?? '', closingIssuesReferences: (opts.closes ?? []).map(number => ({ number, repository: { name: 'r', owner: { login: 'o' } } })) })
    }
    if (args[1] === 'view') return JSON.stringify({ state: 'OPEN', isDraft: true })
    const issue = /^repos\/o\/r\/issues\/(\d+)$/.exec(args[1] ?? '')
    if (args[0] === 'api' && issue) {
      const number = Number(issue[1])
      return JSON.stringify({ by: opts.authors[number] ?? null, url: `https://github.com/o/r/issues/${number}`, pr: opts.prs?.includes(number) ?? false })
    }
    const permission = /^repos\/o\/r\/collaborators\/([^/]+)\/permission$/.exec(args[1] ?? '')
    if (args[0] === 'api' && permission) return opts.writers.includes(permission[1]!) ? 'write\n' : 'read\n'
    if (args[1] === 'merge' || args[1] === 'ready') return ''
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  return { gh, calls }
}

test("an agent's request for an issue opened by someone who cannot write to the project is never armed to merge by itself, by open --merge or merge; a person's merge is", async () => {
  const outsider = closingGh({ body: 'The fix.\n\nCloses #9\nFixes: https://github.com/o/r/issues/11\nCloses other/repo#3', closes: [9], authors: { 9: 'dani', 11: 'rom' }, writers: ['rom'] })
  assert.deepEqual(await mergeRequest('/r', 42, { gh: outsider.gh }), { outcome: 'refused', why: { issues: [{ number: 9, url: 'https://github.com/o/r/issues/9', by: 'dani' }] } })
  assert.deepEqual(outsider.calls.filter(c => c[1] === 'ready' || c[1] === 'merge'), [], 'a refused draft is left a draft, and nothing is armed')
  // A link GitHub has not made yet: the body's words count.
  const unlinked = closingGh({ body: 'resolves #9', authors: { 9: 'dani' }, writers: [] })
  assert.equal((await mergeRequest('/r', 42, { gh: unlinked.gh })).outcome, 'refused')
  // An issue whose author GitHub names no more counts as an outsider's.
  assert.deepEqual((await mergeRequest('/r', 42, { gh: closingGh({ closes: [9], authors: { 9: null }, writers: [] }).gh })), { outcome: 'refused', why: { issues: [{ number: 9, url: 'https://github.com/o/r/issues/9' }] } })

  // A maintainer's issue, a pull request the body names, another repository's issue: armed.
  const own = closingGh({ body: 'Closes #11, fixes #12', closes: [11], authors: { 11: 'rom', 12: 'dani' }, writers: ['rom'], prs: [12] })
  assert.deepEqual(await mergeRequest('/r', 42, { gh: own.gh }), { outcome: 'auto-armed' })
  assert.equal(own.calls.filter(c => c[1] === 'repos/o/r/collaborators/rom/permission').length, 1)

  assert.deepEqual(await mergeRequest('/r', 42, { gh: closingGh({ closes: [9], authors: { 9: 'dani' }, writers: [] }).gh, byPerson: true }), { outcome: 'auto-armed' }, "a person's own merge: they looked")

  const dir = await repo()
  try {
    const opened = closingGh({ closes: [9], authors: { 9: 'dani' }, writers: [] })
    const list = opened.gh
    let made = false
    const gh: GhRunner = async (args, cwd) => {
      if (args[1] === 'list') return JSON.stringify(made ? [{ number: 42, url: 'https://github.com/o/r/pull/42', state: 'OPEN', headRefName: 'agent-fix' }] : [])
      if (args[1] === 'create') return (made = true), 'https://github.com/o/r/pull/42\n'
      return list(args, cwd)
    }
    assert.deepEqual(await openRequest(dir, { title: 'Fix it', body: 'Closes #9', merge: true, gh }), { ok: false, reason: 'merge-refused', branch: 'agent-fix', request: { number: 42, url: 'https://github.com/o/r/pull/42' }, issues: [{ number: 9, url: 'https://github.com/o/r/issues/9', by: 'dani' }] })
    assert.deepEqual(opened.calls.filter(c => c[1] === 'merge'), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("whom the issues are by that GitHub cannot say holds the merge back: a failure, said, never an arming", async () => {
  const gh: GhRunner = async args => {
    if (args[1] === 'view' && args.includes('url,body,closingIssuesReferences')) return JSON.stringify({ url: 'https://github.com/o/r/pull/42', body: 'Closes #9' })
    if (args[1] === 'view') return JSON.stringify({ state: 'OPEN' })
    if (args[0] === 'api') throw new Error('HTTP 502')
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  const failed = await mergeRequest('/r', 42, { gh })
  assert.equal(failed.outcome, 'failed')
  assert.match(failed.outcome === 'failed' ? failed.error : '', /could not be read: HTTP 502/)
})

test('a request into a branch whose ruleset forbids the account to update it is never armed, a person\'s either, and a draft stays one; one into another branch is, and so is one whose rulesets GitHub cannot say (#3225)', async () => {
  /** GitHub with request 42, a draft into `base`: only the branch `main` has a ruleset that keeps the account out. */
  const into = (base: string, rules: () => string = () => (base === 'main' ? '1\n' : '')): { gh: GhRunner; calls: string[][] } => {
    const calls: string[][] = []
    let made = false
    const gh: GhRunner = async args => {
      calls.push(args)
      if (args[1] === 'list') return JSON.stringify(made ? [{ number: 42, url: 'https://github.com/o/r/pull/42', state: 'OPEN', headRefName: 'agent-fix' }] : [])
      if (args[1] === 'create') return (made = true), 'https://github.com/o/r/pull/42\n'
      if (args[1] === 'view') return JSON.stringify({ url: 'https://github.com/o/r/pull/42', baseRefName: base, body: '', state: 'OPEN', isDraft: true })
      if (args[1] === `repos/o/r/rules/branches/${base}?per_page=100`) return rules()
      if (args[1] === 'repos/o/r/rulesets/1') return JSON.stringify({ name: 'Protect main', bypass: 'never', url: 'https://github.com/o/r/rules/1' })
      if (args[1] === 'merge' || args[1] === 'ready') return ''
      throw new Error(`unexpected gh ${args.join(' ')}`)
    }
    return { gh, calls }
  }
  const acted = (calls: string[][]) => calls.filter(c => c[1] === 'ready' || c[1] === 'merge').map(c => c[1])
  const ruleset = { name: 'Protect main', branch: 'main', url: 'https://github.com/o/r/rules/1' }
  for (const byPerson of [false, true]) {
    const main = into('main')
    assert.deepEqual(await mergeRequest('/r', 42, { gh: main.gh, byPerson }), { outcome: 'refused', why: { ruleset } })
    assert.deepEqual(acted(main.calls), [])
  }
  const dev = into('dev')
  assert.deepEqual(await mergeRequest('/r', 42, { gh: dev.gh }), { outcome: 'auto-armed' })
  assert.deepEqual(acted(dev.calls), ['ready', 'merge'])
  const unsaid = into('main', () => {
    throw new Error('HTTP 502')
  })
  assert.deepEqual(await mergeRequest('/r', 42, { gh: unsaid.gh }), { outcome: 'auto-armed' })

  const dir = await repo()
  try {
    const opened = into('main')
    assert.deepEqual(await openRequest(dir, { title: 'Fix it', merge: true, gh: opened.gh }), { ok: false, reason: 'merge-refused', branch: 'agent-fix', request: { number: 42, url: 'https://github.com/o/r/pull/42' }, ruleset })
    assert.deepEqual(acted(opened.calls), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
