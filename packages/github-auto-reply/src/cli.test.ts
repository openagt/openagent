import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GhRunner } from '@openagt/github'
import { runCli, USAGE, type CliDeps } from './cli.js'
import { OWED_ENV, owe, owedForPath, owedPath, readOwed, updateOwed } from './owed.js'
import { listReplies, seenArgs, workingArgs } from './replies.js'
import replies from './module.js'
import type { RunContext } from '@openagt/hooks'

// The command the plugin's scheduler row checks GitHub with: JSON on stdout, a line for a person on
// stderr, an exit code that says refusal or usage error. gh is scripted throughout.

/** A run's environment: the account it was given, one of OpenAgent's, so gh works as it. */
const IN_A_RUN = { XDG_CONFIG_HOME: '/cfg', GH_CONFIG_DIR: '/cfg/openagent-github/octo' }

async function run(cwd: string, argv: string[], deps: CliDeps = {}): Promise<{ code: number; out: unknown; err: string }> {
  const outLines: string[] = []
  const errLines: string[] = []
  const code = await runCli(argv, { cwd, stdout: line => outLines.push(line), stderr: line => errLines.push(line) }, { ...deps, env: { ...IN_A_RUN, ...deps.env } })
  return { code, out: outLines.length ? JSON.parse(outLines.join('\n')) : undefined, err: errLines.join('\n') }
}

test('no command: the usage; an unknown command, a bad flag, a --since that is no time: what was wrong; exit 2', async () => {
  const none = await run('/r', [])
  assert.equal(none.code, 2)
  assert.ok(none.err.startsWith(USAGE))
  assert.match((await run('/r', ['frobnicate'])).err, /^unknown command: frobnicate\nRun `github-auto-reply --help` for usage\.$/m)
  assert.match((await run('/r', ['replies', '--nope'])).err, /^unknown option: --nope$/m)
  const since = await run('/r', ['replies', '--since', 'yesterday'])
  assert.deepEqual([since.code, since.out], [2, undefined])
  assert.match(since.err, /--since is a time, like 2026-10-09T10:00:00Z, not "yesterday"/)
})

test('replies asks GitHub as the account the run was given, and a GitHub that cannot answer is a git-host-failed refusal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-cli-'))
  try {
    const asked: { args: string[]; env: Record<string, string> | undefined }[] = []
    const gh: GhRunner = async (args, _cwd, env) => {
      asked.push({ args, env })
      throw new Error('gh: not logged in')
    }
    const failed = await run(dir, ['replies', '--since', '2026-10-09T10:00:00Z'], { gh })
    assert.deepEqual([failed.code, failed.out], [1, { ok: false, reason: 'git-host-failed', detail: 'gh: not logged in' }])
    assert.equal(failed.err, 'the pull requests could not be read: gh: not logged in')
    assert.equal(asked[0]?.env?.['GH_CONFIG_DIR'], IN_A_RUN.GH_CONFIG_DIR, 'as the run’s account, never the person’s gh')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('issues lists the open issues opened since --since, as the account the run was given: [{ for, text }]; no --since is a usage error, a GitHub that cannot answer a git-host-failed refusal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-issues-'))
  try {
    assert.equal((await run(dir, ['issues'])).code, 2)
    const asked: { args: string[]; env: Record<string, string> | undefined }[] = []
    const issue = (number: number, createdAt: string) => ({ number, title: `Issue ${number}`, url: `https://github.com/o/r/issues/${number}`, createdAt, body: 'It breaks.', author: { login: 'dani' }, authorAssociation: 'COLLABORATOR', comments: { nodes: [] } })
    const gh: GhRunner = async (args, _cwd, env) => {
      asked.push({ args, env })
      return JSON.stringify({ data: { repository: { issues: { nodes: [issue(9, '2026-10-09T10:05:00Z'), issue(8, '2026-10-09T09:00:00Z')] } } } })
    }
    const listed = await run(dir, ['issues', '--since', '2026-10-09T10:00:00Z'], { gh })
    assert.deepEqual([listed.code, listed.out], [0, [{ for: 'https://github.com/o/r/issues/9', text: 'A new issue: #9, "Issue 9" (https://github.com/o/r/issues/9), opened by @dani, who can write to the project.', by: 'dani', guest: true }]])
    assert.equal(asked[0]?.env?.['GH_CONFIG_DIR'], IN_A_RUN.GH_CONFIG_DIR, 'as the run’s account, never the person’s gh')
    const failed = await run(dir, ['issues', '--since', '2026-10-09T10:00:00Z'], { gh: async () => { throw new Error('gh: not logged in') } })
    assert.deepEqual([failed.code, failed.out], [1, { ok: false, reason: 'git-host-failed', detail: 'gh: not logged in' }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('answering lists the issues an answer-issue run is answering now, and answered the ones one answered, from the project\'s run records: none in a project with no runs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-answering-'))
  try {
    const listed = await run(dir, ['answering'])
    assert.deepEqual([listed.code, listed.out], [0, []])
    assert.equal((await run(dir, ['answering', 'extra'])).code, 2)
    const ended = await run(dir, ['answered'])
    assert.deepEqual([ended.code, ended.out], [0, []])
    assert.equal((await run(dir, ['answered', 'extra'])).code, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("owed lists what the run owes, and owed done clears one by its address, saying how; outside a run, or for an address it does not owe, it refuses", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-owed-'))
  try {
    const path = join(dir, 'r1.github-owed.json')
    const env = { [OWED_ENV]: path }
    await updateOwed(path, () => [
      { url: 'https://github.com/o/r/pull/1#discussion_r1', said: '@rom on #1, a.ts line 3: Why?', handed: '2026-12-06T15:00:00.000Z' },
      { url: 'https://github.com/o/r/pull/1#issuecomment-2', said: '@rom on #1: Apply the review skill.', handed: '2026-12-06T15:01:00.000Z' },
    ])
    assert.deepEqual((await run(dir, ['owed'], { env })).out, [
      { url: 'https://github.com/o/r/pull/1#discussion_r1', said: '@rom on #1, a.ts line 3: Why?', handed: '2026-12-06T15:00:00.000Z' },
      { url: 'https://github.com/o/r/pull/1#issuecomment-2', said: '@rom on #1: Apply the review skill.', handed: '2026-12-06T15:01:00.000Z' },
    ])
    const done = await run(dir, ['owed', 'done', 'https://github.com/o/r/pull/1#issuecomment-2', '--how', 'applied it in abc123'], { env })
    assert.deepEqual([done.code, done.out], [0, { ok: true, open: 1 }])
    assert.equal((await readOwed(path))[1]!.done?.how, 'applied it in abc123')
    assert.deepEqual((await run(dir, ['owed'], { env })).out, [{ url: 'https://github.com/o/r/pull/1#discussion_r1', said: '@rom on #1, a.ts line 3: Why?', handed: '2026-12-06T15:00:00.000Z' }])

    const again = await run(dir, ['owed', 'done', 'https://github.com/o/r/pull/1#issuecomment-2'], { env })
    assert.deepEqual([again.code, again.out], [1, { ok: false, reason: 'not-owed', owed: ['https://github.com/o/r/pull/1#discussion_r1'] }])
    assert.match(again.err, /no open comment is at https:\/\/github.com\/o\/r\/pull\/1#issuecomment-2; these are: https:\/\/github.com\/o\/r\/pull\/1#discussion_r1/)
    assert.equal((await run(dir, ['owed', 'finished', 'x'], { env })).code, 2)
    const outside = await run(dir, ['owed'])
    assert.deepEqual([outside.code, outside.out], [1, { ok: false, reason: 'not-in-a-run' }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("working puts 🚀, as the run's account, on a comment the run owes, by its id on GitHub, clearing nothing, or on an issue, by its address; a comment it does not owe, or handed with no id, is refused", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-working-'))
  try {
    const path = join(dir, 'r1.github-owed.json')
    const env = { [OWED_ENV]: path }
    const call = 'https://github.com/o/r/pull/1#issuecomment-2'
    const old = 'https://github.com/o/r/pull/1#issuecomment-1'
    await updateOwed(path, () => [
      { url: old, said: '@rom on #1: Why?', handed: '2026-12-06T15:00:00.000Z' },
      { url: call, said: '@rom on #1: Make it faster.', id: 'IC_2', handed: '2026-12-06T15:01:00.000Z' },
    ])
    const asked: { args: string[]; env: Record<string, string> | undefined }[] = []
    const gh: GhRunner = async (args, _cwd, env) => (asked.push({ args, env }), '{}')
    const working = await run(dir, ['working', call], { gh, env })
    assert.deepEqual([working.code, working.out], [0, { ok: true }])
    assert.deepEqual(asked.map(one => one.args), [workingArgs('IC_2')])
    assert.equal(workingArgs('IC_2').at(-1), 'query=mutation { addReaction(input: { subjectId: "IC_2", content: ROCKET }) { clientMutationId } }')
    assert.equal(asked[0]!.env?.['GH_CONFIG_DIR'], IN_A_RUN.GH_CONFIG_DIR, 'as the run’s account, never the person’s gh')
    assert.equal((await readOwed(path)).filter(line => line.done !== undefined).length, 0, 'still owed: the answer comes later')

    // The new issue an answer-issue run fixes: owed or not, by its address.
    asked.length = 0
    const issue = await run(dir, ['working', 'https://github.com/o/r/issues/77'], { gh, env: {} })
    assert.deepEqual([issue.code, issue.out], [0, { ok: true }])
    assert.deepEqual(asked.map(one => one.args), [['api', '--hostname', 'github.com', '-X', 'POST', 'repos/o/r/issues/77/reactions', '-f', 'content=rocket']])
    assert.equal(asked[0]!.env?.['GH_CONFIG_DIR'], IN_A_RUN.GH_CONFIG_DIR)

    asked.length = 0
    const none = await run(dir, ['working', `${call}0`], { gh, env })
    assert.deepEqual([none.code, none.out], [1, { ok: false, reason: 'not-owed', owed: [old, call] }])
    const noId = await run(dir, ['working', old], { gh, env })
    assert.deepEqual([noId.code, noId.out], [1, { ok: false, reason: 'no-id' }])
    assert.deepEqual(asked, [])
    assert.equal((await run(dir, ['working'], { gh, env })).code, 2)
    assert.equal((await run(dir, ['owed', 'working', call], { gh, env })).code, 2, 'owed only lists and clears')
    const failed = await run(dir, ['working', call], { gh: async () => { throw new Error('gh: HTTP 403') }, env })
    assert.deepEqual([failed.code, failed.out], [1, { ok: false, reason: 'git-host-failed', detail: 'gh: HTTP 403' }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a run started for a thread owes, from its start, the call it was started for: owed done clears it, though no look has seen the run yet (suleimansh/ticket-platform#23)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-started-'))
  try {
    const url = 'https://github.com/o/r/issues/23'
    const call = `${url}#issuecomment-7465027577`
    const issue = { id: 'I_23', number: 23, title: 'Mention test', url, author: { login: 'rom' }, authorAssociation: 'OWNER', body: 'Something.', createdAt: '2026-12-06T21:00:00Z', comments: { nodes: [{ id: 'IC_1', author: { login: 'rom' }, authorAssociation: 'OWNER', body: '@octo-agent what is the last line of README.md?', createdAt: '2026-12-06T21:11:49Z', url: call }] } }
    const gh: GhRunner = async args => (args[1] === 'graphql' ? JSON.stringify({ data: { repository: { issues: { nodes: [issue] }, pullRequests: { nodes: [] } } } }) : 'HTTP/2.0 200 OK\n\n[]')
    // The check tells the scheduler to start a run for the thread: the run has no id yet.
    const told = await listReplies(dir, { gh, host: 'this-box', runs: async () => [], cache: join(dir, 'look.json'), since: '2026-12-06T21:10:00Z', agents: () => ['octo-agent'], calledAs: async () => undefined })
    assert.deepEqual(told.map(one => ('for' in one ? one.for : one.run)), [url])
    // The run starts for it, and takes what waited under the thread's address onto its own list.
    const [step] = replies.hooks['run.step']!
    const ctx = { id: 'r23', project: { id: 'p', dir }, for: url, options: {}, env: {}, context: [] } as unknown as RunContext
    await step!.run(ctx)
    assert.equal(ctx.env[OWED_ENV], owedPath(dir, 'r23'))
    assert.deepEqual((await readOwed(owedPath(dir, 'r23'))).map(line => [line.url, line.id, line.done]), [[call, 'IC_1', undefined]], 'with its id on GitHub, for the 🚀')
    assert.equal(await stat(owedForPath(dir, url)).then(() => true, () => false), false, 'nothing waits any more')
    // Its agent answers at once, before any look: the comment is its to clear.
    const done = await run(dir, ['owed', 'done', call], { env: { [OWED_ENV]: owedPath(dir, 'r23') } })
    assert.deepEqual([done.code, done.out], [0, { ok: true, open: 0 }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
