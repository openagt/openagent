import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { FIX_CHECK_ASK, FIX_COMMENT_ASK, FIX_CONFLICT_ASK } from '@openagt/github'
import replies, { BRINGS_COMMENTS, unheardDeps, unheardLifecycle, unheardResume, unheardRun, workOnIssue } from './module.js'
import { readRunLine, resumeArgs, runArgs, withPlugin } from '@openagt/agent-driver'
import { OWED_ENV, owedForPath, owedPath, readOwed, updateOwed } from './owed.js'
import { unheardPrompt } from './unheard.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHooks, type AppContext, type ProjectRef, type RunContext } from '@openagt/hooks'
import { memoryStore } from '@openagt/hooks/testing'

/** This OpenAgent's people, whom an `@` names. */
const people = async () => ['suleimansh']

// GitHub replies: its skill's row is the scheduler's, whose check runs this package's command.

test('its check runs the command OpenAgent ships, by name, never npx: the package is on no registry; its skill names that command, and switched on it brings Automations', async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  const when = /^\s*when: (.+)$/m.exec(skill)?.[1]
  assert.equal(when, 'github-auto-reply replies --since "$SWITCHED_ON"')
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { bin: Record<string, string> }
  assert.ok(manifest.bin['github-auto-reply'], 'the command is this package\'s')
  const given = await replies.hooks['run.skills']!({ options: {} })
  assert.deepEqual(given.map(one => ({ name: one.name, command: one.command, dir: fileURLToPath(one.dir) })), [
    { name: 'reply', command: 'github-auto-reply', dir: fileURLToPath(new URL('../', import.meta.url)) },
    { name: 'answer-issue', command: 'github-auto-reply', dir: fileURLToPath(new URL('../commands/answer-issue/', import.meta.url)) },
  ])
  const answering = await readFile(new URL('../commands/answer-issue/SKILL.md', import.meta.url), 'utf8')
  assert.equal(/^\s*when: (.+)$/m.exec(answering)?.[1], 'github-auto-reply issues --since "$SWITCHED_ON"')
  assert.deepEqual(replies.plugin?.needs, ['scheduled-agents'])
})

test("its skill tells a woken agent to answer every comment of its own pull request, /agent or not, each where it was written", async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /a pull request of yours .* a maintainer commented, reviewed or commented on a line, \/agent or not/)
  assert.match(skill, /also when your answer is that nothing changes/)
  assert.match(skill, /Answer each one where it was written.*a line comment .* with a reply in its own thread/)
})

test("its skill's rule against gh is about comments: a run updates its own pull request's title and body itself when its work changes what it does (#2856)", async () => {
  // #2839's agent read "Post on it only with your git host skill's comment command, never with `gh`" as covering the pull request's title and body, and left them stale.
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /^Comment on it only with your git host skill's comment command, never with `gh`/m)
  assert.match(skill, /That is about comments only: when your work changes what your own pull request does, you update its title and body yourself, as your git host skill says\./)
})

test('its row lets 4 runs work at once, each on a thread of its own: one busy thread holds up no other', async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /^schedule:\n {2}each: true\n {2}agents: 4\n/m)
})

test("no run is told to post a comment that only says it is on it, the 🚀 says so: neither the reply skill nor a session started off this machine's projects (#2821's \"On it\" comments)", async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  const unheard = unheardPrompt({ repo: 'o/r', number: 2, url: 'https://github.com/o/r/issues/2', kind: 'issue' }, 'rom', 'octo-agent')
  const lost = unheardPrompt({ repo: 'o/r', number: 5, url: 'https://github.com/o/r/pull/5', kind: 'pull request' }, 'rom', 'octo-agent', 'opened')
  for (const told of [skill, unheard, lost]) {
    assert.doesNotMatch(told, /first post a short comment|when finished/)
    assert.match(told, /Put 🚀 on [^:]+ before you start[^:]*: `github-auto-reply working <its address>`\. It says you are on it: post no comment that only says so/)
  }
})

test("an answer-issue run's agent puts no reaction on its issue itself, whatever its answer: OpenAgent put the 🚀 as the run started (#2829)", async () => {
  const answering = await readFile(new URL('../commands/answer-issue/SKILL.md', import.meta.url), 'utf8')
  assert.match(answering, /OpenAgent put 🚀 on the issue, and on the comments its opener wrote in it, as you started/)
  assert.doesNotMatch(answering, /github-auto-reply working/)
})

test("an answer-issue run queues settled work, uncertainty 1 or less and more than a quick win's effort, rather than doing it itself, and re-rates once a maintainer settles a choice (#2860)", async () => {
  // On #2855 the owner agreed to the plan, uncertainty fell to 1, and the run answered it would wait because the effort was 3.
  const answering = await readFile(new URL('../commands/answer-issue/SKILL.md', import.meta.url), 'utf8')
  assert.match(answering, /- \*\*settled\*\*, its plan's uncertainty 1 or less and effort above 2: [^\n]*from the agent queue, not in your run[^\n]*put it on the queue as the tickets skill says, and release your claim;/)
  assert.match(answering, /settled: "Queued: an agent takes it next; its pull request will close this issue\."/)
  assert.match(answering, /settles a choice the plan names, agreeing to the recommended options included: claim the ticket first, then write into the plan who settled what and where, rate it again/)
  const reply = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(reply, /one at uncertainty 1 or less and more effort, settled, you put on the agent queue/)
  // The merge reads the uncertainty from the body on GitHub: updated first (#2911).
  assert.match(reply, /rate the uncertainty after the work again, [^\n]*and update it in the body\.[^\n]*arm it with `github merge <number>`/)
})

test("each leg says that OpenAgent brings the run its pull requests' comments, how it puts its 🚀 on one it works on and how it clears one, for the session to hand a conversation that does not have it; each leg's agent is handed where its owed list is", async () => {
  const [step] = replies.hooks['run.step']!
  const leg = (resume?: RunContext['resume']) => ({ id: 'r1', project: { id: 'p', dir: '/projects/p' }, env: {}, context: [], ...(resume !== undefined ? { resume } : {}) }) as unknown as RunContext
  const first = leg()
  await step!.run(first)
  assert.deepEqual(first.context, [{ text: BRINGS_COMMENTS }])
  assert.equal(first.env[OWED_ENV], owedPath('/projects/p', 'r1'))
  assert.match(BRINGS_COMMENTS, /do not look for new ones on GitHub yourself/)
  assert.match(BRINGS_COMMENTS, /`github-auto-reply owed done <its address>`/)
  assert.match(BRINGS_COMMENTS, /Put 🚀 on each one you answer or act on, a short answer too, before you start on it, so its writer sees an agent works on it: `github-auto-reply working <its address>`/)
  const resumed = leg({ text: 'go on' })
  await step!.run(resumed)
  assert.deepEqual(resumed.context, [{ text: BRINGS_COMMENTS }], 'said again: the session drops it where the conversation has it, and a fresh conversation gets it')
  assert.equal(resumed.env[OWED_ENV], owedPath('/projects/p', 'r1'))
})

test('a run started for a thread takes, as it starts, the comments that waited under its address and its account; a resume takes none, nor a run as another account (#2671)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-module-'))
  try {
    const url = 'https://github.com/o/r/issues/5'
    const line = { url: `${url}#issuecomment-1`, said: '@rom on #5: /agent go', handed: '2026-12-06T21:00:00.000Z' }
    await updateOwed(owedForPath(dir, url), () => [line])
    const [step] = replies.hooks['run.step']!
    const resumed = { id: 'r5', project: { id: 'p', dir }, for: url, options: {}, env: {}, context: [], resume: { text: 'go on' } } as unknown as RunContext
    await step!.run(resumed)
    assert.deepEqual(await readOwed(owedPath(dir, 'r5')), [], 'a resume takes nothing: its list has what it was handed')
    const started = { id: 'r5', project: { id: 'p', dir }, for: url, options: {}, env: {}, context: [] } as unknown as RunContext
    await step!.run(started)
    assert.deepEqual(await readOwed(owedPath(dir, 'r5')), [line])
    assert.deepEqual(await readOwed(owedForPath(dir, url)), [])
    // Two accounts called on one thread: each run takes what waited for its own, and one that names none.
    const theirs = { ...line, url: `${url}#issuecomment-2` }
    const plain = { ...line, url: `${url}#issuecomment-3` }
    await updateOwed(owedForPath(dir, url, 'Brillout-Agent'), () => [theirs])
    await updateOwed(owedForPath(dir, url, 'suleimansh-agent'), () => [line])
    await updateOwed(owedForPath(dir, url), () => [plain])
    await step!.run({ ...started, id: 'r6', options: { github: { account: 'brillout-agent' } } } as unknown as RunContext)
    assert.deepEqual(await readOwed(owedPath(dir, 'r6')), [theirs, plain])
    assert.deepEqual(await readOwed(owedForPath(dir, url, 'suleimansh-agent')), [line], "another account's waits for its run")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("an answer-issue run puts 🚀 on its issue as it starts, as the run's account, whatever its answer will be (#2829); a resume, another command's run, or one with no account of OpenAgent's puts none", async () => {
  const asked: { args: string[]; env: Record<string, string> | undefined }[] = []
  const gh = async (args: string[], _cwd: string, env?: Record<string, string>) => (asked.push({ args, env }), '{}')
  const account = { GH_TOKEN: 'gho_octo', GH_CONFIG_DIR: '/cfg/openagent-github/octo' }
  const run = (over: Record<string, unknown> = {}) => ({ id: 'r9', project: { id: 'p', dir: '/projects/p' }, prompt: '/answer-issue', for: 'https://github.com/o/r/issues/9', env: { ...account }, context: [], ...over }) as unknown as RunContext
  await workOnIssue(run(), gh, people)
  assert.deepEqual(asked[0], { args: ['api', '--hostname', 'github.com', '-X', 'POST', 'repos/o/r/issues/9/reactions', '-f', 'content=rocket'], env: account })
  assert.equal(asked.length, 2, 'and its comments read: none')
  asked.length = 0
  await workOnIssue(run({ resume: { text: 'go on' } }), gh, people)
  await workOnIssue(run({ prompt: '/reply' }), gh, people)
  await workOnIssue(run({ env: {} }), gh, people)
  await workOnIssue(run({ for: 'https://github.com/o/r/pull/9' }), gh, people)
  assert.deepEqual(asked, [])
  // GitHub saying no leaves the run going.
  await workOnIssue(run(), async () => { throw new Error('HTTP 403') }, people)
  assert.ok(replies.hooks['run.step']!.some(step => step.name.includes('🚀')))
})

test("an answer-issue run puts 👀 and 🚀 on the comments its issue's opener wrote in it as it starts, as the run's account: it reads them with the issue (#2886)", async () => {
  // #2886: Rom's two comments, a few seconds after his issue, were read with it and got neither 👀 nor 🚀.
  const asked: { args: string[]; env: Record<string, string> | undefined }[] = []
  const comments = [
    { id: 'IC_1', author: { login: 'brillout' } },
    { id: 'IC_2', author: { login: 'Brillout' } },
    { id: 'IC_3', author: { login: 'eve' } },
    { id: 'IC_4', author: null },
    { id: 'IC_5', body: '@suleimansh What do you think?', author: { login: 'brillout' } },
    { id: 'IC_6', body: '@octo-agent It is on Linux.', author: { login: 'brillout' } },
  ]
  const read = { data: { viewer: { login: 'octo-agent' }, repository: { issue: { author: { login: 'brillout' }, comments: { nodes: comments } } } } }
  const gh = async (args: string[], _cwd: string, env?: Record<string, string>) => (asked.push({ args, env }), args.some(arg => arg.startsWith('query=query')) ? JSON.stringify(read) : '{}')
  const account = { GH_TOKEN: 'gho_octo' }
  const ctx = { id: 'r9', project: { id: 'p', dir: '/projects/p' }, prompt: '/answer-issue', for: 'https://github.com/o/r/issues/2886', env: { ...account }, context: [] } as unknown as RunContext
  await workOnIssue(ctx, gh, people)
  assert.deepEqual(asked[1]!.args.slice(0, 9), ['api', '--hostname', 'github.com', 'graphql', '-f', 'owner=o', '-f', 'name=r', '-F'])
  assert.equal(asked[1]!.args[9], 'number=2886')
  const put = asked[2]!
  assert.equal(put.env, ctx.env)
  assert.deepEqual([...put.args.at(-1)!.matchAll(/subjectId: "(\w+)", content: (\w+)/g)].map(m => `${m[1]} ${m[2]}`), ['IC_1 EYES', 'IC_2 EYES', 'IC_5 EYES', 'IC_6 EYES', 'IC_1 ROCKET', 'IC_2 ROCKET', 'IC_6 ROCKET'], "the opener's only, in one call: one written to a person gets its 👀, but no 🚀 (#2597, #2932)")
  assert.equal(asked.length, 3)
  // GitHub not answering the read leaves the run going, the issue's 🚀 put.
  asked.length = 0
  await workOnIssue(ctx, async (args, _cwd, env) => (asked.push({ args, env }), args.includes('graphql') ? Promise.reject(new Error('HTTP 502')) : '{}'), people)
  assert.equal(asked.length, 2)
})

test("for a report posted from the dashboard for a person, the comments that person wrote in it get 👀 and 🚀 as the run starts, as its opener's would (#2973)", async () => {
  const asked: string[][] = []
  const comments = [
    { id: 'IC_1', body: 'It is on the Safe page.', author: { login: 'suleimansh' } },
    { id: 'IC_2', body: 'Fixing it.', author: { login: 'suleimansh-agent' } },
  ]
  const issue = { author: { login: 'suleimansh-agent' }, body: "_Reported by Suleiman Shahbari (@suleimansh), from OpenAgent's dashboard._\n\nA Log out button.", comments: { nodes: comments } }
  const read = { data: { viewer: { login: 'suleimansh-agent' }, repository: { issue } } }
  const gh = async (args: string[]) => (asked.push(args), args.some(arg => arg.startsWith('query=query')) ? JSON.stringify(read) : '{}')
  const ctx = { id: 'r9', project: { id: 'p', dir: '/projects/p' }, prompt: '/answer-issue', for: 'https://github.com/o/r/issues/2971', env: { GH_TOKEN: 'gho_octo' }, context: [] } as unknown as RunContext
  await workOnIssue(ctx, gh, people, () => ['suleimansh-agent'])
  assert.deepEqual([...asked[2]!.at(-1)!.matchAll(/subjectId: "(\w+)", content: (\w+)/g)].map(m => `${m[1]} ${m[2]}`), ['IC_1 EYES', 'IC_1 ROCKET'])
})

test("the watcher of pings off this machine's projects looks while the plugin is on in some project, one look at a time, and stops with the app", async () => {
  const stop = new AbortController()
  let on: ProjectRef[] = []
  let looks = 0
  const app = { signal: stop.signal, projects: async () => on } as unknown as AppContext
  const lifecycle = unheardLifecycle(async () => void looks++, 5)
  await lifecycle.started!(app)
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(looks, 0, 'off everywhere: no look')
  on = [{ id: 'p', name: 'p', dir: '/p' }]
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.ok(looks > 0)
  stop.abort()
  await lifecycle.stopping!()
  const after = looks
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(looks, after, 'stopped')
  assert.equal(replies.hooks['app.lifecycle']?.started !== undefined, true)
})

// #2758 on experiment: the watcher started its sessions with --called-by and no --row, which
// agent-runner refuses, so no session ever ran; the tests had a stand-in for the start.

const CALL = { for: 'https://github.com/suleimansh/test-project/issues/58', account: 'suleimansh-agent', by: 'suleimansh', prompt: 'Do what the call asks.', attached: '- @suleimansh commented: @suleimansh-agent fix it' }

test("a session the watcher starts, and its resume, are lines agent-runner's run takes: the reply row's, for whose call it is, for the thread, as the account", () => {
  const run = unheardRun(CALL, undefined, '2026-12-12T21:00:00.000Z')
  const line = readRunLine(runArgs(run).slice(1))
  assert.deepEqual({ row: line.values.row, calledBy: line.calledBy, for: line.values.for, mark: line.values.mark, attach: line.values.attach }, { row: 'reply', calledBy: 'suleimansh', for: CALL.for, mark: true, attach: CALL.attached })
  assert.equal(run.gitAccount, 'suleimansh-agent')
  const resume = readRunLine(resumeArgs(unheardResume('2026-12-12T21-00-00-000Z', 'and the docs', 'suleimansh')).slice(1))
  assert.deepEqual({ resume: resume.values.resume, text: resume.positionals[0], row: resume.values.row, plugin: resume.values.plugin, calledBy: resume.calledBy }, { resume: '2026-12-12T21-00-00-000Z', text: 'and the docs', row: 'reply', plugin: 'github-auto-reply', calledBy: 'suleimansh' }, 'with the plugin: a run of a project that has it off goes on with it (#2770)')
  // Words of more than one person resume it for nobody in particular: still the reply row's.
  assert.equal(readRunLine(resumeArgs(unheardResume('2026-12-12T21-00-00-000Z', 'and the docs', undefined)).slice(1)).calledBy, undefined)
})

test("the watcher's start spawns the real agent-runner, which reads its line and goes on to load the run; a run it did not take is no start", async () => {
  const app = { signal: new AbortController().signal, projects: async () => [] } as unknown as AppContext
  // No distribution is handed down to a test: past its command line, the real process stops there, and says so.
  await assert.rejects(unheardDeps(app).start(CALL), (err: Error) => {
    assert.doesNotMatch(err.message, /--called-by|--row|usage/i)
    assert.match(err.message, /the run's process ended before it took the run: no distribution was handed down/)
    return true
  })
})

test("#2770: a run woken by the reply row of another project, in its own project where GitHub replies is off, still gets the command and its owed list, to clear what it answers", async () => {
  const hooks = createHooks([{ module: { name: 'store', hooks: { 'store.backend': memoryStore() } } }, { module: replies }])
  const app: ProjectRef = { id: 'vike-app', name: 'vike-app', dir: '/projects/vike-app' }
  const id = '2026-12-13T12-30-59-325Z'
  assert.equal(await hooks.enabled(replies.name, app), false, 'off in its project')
  assert.deepEqual(await hooks.steps({ project: app, options: {} }), [], 'a leg of its own gets nothing of it')
  // The resume of release-me's reply row names the plugin its skill is: the leg goes with it.
  assert.equal(readRunLine(resumeArgs({ id, text: '/reply', row: 'reply', plugin: replies.name }).slice(1)).values.plugin, 'github-auto-reply')
  const options = withPlugin({}, replies.name)
  assert.deepEqual((await hooks.skills({ project: app, options })).map(skill => [skill.name, skill.command]), [['reply', 'github-auto-reply'], ['answer-issue', 'github-auto-reply']], 'its command on the PATH')
  const leg = { id, project: app, options, env: {}, context: [], resume: { text: '/reply' } } as unknown as RunContext
  for (const step of await hooks.steps({ project: app, options })) await step.run(leg)
  assert.equal(leg.env[OWED_ENV], owedPath(app.dir, id), "its owed list, in its own project's, where the check writes it")
  assert.ok(leg.context.some(part => part.text === BRINGS_COMMENTS), 'told how to clear one')
})

test("a red check on its own pull request is the agent's job until green: one not of its change is re-run once, one red again fixed or said plainly it cannot be; the skill and the press that asks for a fix say it in the same words (#2800)", async () => {
  // #2800's agent read a flaky test's failure, said a re-run should let it merge, and stopped: auto-merge waited on a red check nobody re-ran.
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.ok(skill.includes(`\n${FIX_CHECK_ASK}\n`))
  assert.match(FIX_CHECK_ASK, /yours until its checks are green/)
  assert.match(FIX_CHECK_ASK, /outside your change[^.]*: re-run its failed jobs once, `gh run rerun <run id> --failed`/)
  assert.match(FIX_CHECK_ASK, /`gh run watch <run id> --exit-status`/)
  assert.match(FIX_CHECK_ASK, /Red again: fix its cause and push, or, where you cannot, leave it for a person\./)
})

test("a conflict or a red check being fixed is said on the pull request in one comment as it starts, written anew in one line with how it ended; the skill and the press say it in the same words (#2887)", async () => {
  // #2887's conflict came at 15:52; the agent's only comment, four paragraphs, came at 16:03 as it was done.
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8')
  for (const ask of [FIX_CONFLICT_ASK, FIX_COMMENT_ASK]) assert.ok(skill.includes(`\n${ask}\n`))
  assert.match(FIX_COMMENT_ASK, /As you start: `github comment <its number> --body "Fixing the conflict with <the base branch> now\."`, or "Fixing the red check now\."/)
  assert.match(FIX_COMMENT_ASK, /`github comment --edit <its url> --body "Merged main in to fix the conflict; tests pass\."`/)
  assert.match(FIX_COMMENT_ASK, /Only when you had to choose something[^.]*, add one line saying what you chose\./)
  assert.match(FIX_COMMENT_ASK, /One you cannot fix: that line says what is stuck and that it is left for a person\./)
  assert.match(skill, /never an edit of an earlier one[^\n]*The one exception is the comment you say a fix of a conflict or a red check in/)
})

test("a comment the reply check missed waits on the person, on its project, with the press that opens it; a launcher's box is told nothing of it (#3040)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'auto-reply-missed-'))
  try {
    const word = { id: 'IC_1', url: 'https://github.com/o/r/issues/7#issuecomment-1', by: 'rom', at: new Date().toISOString(), on: '#7', why: 'No session was started for it' }
    await mkdir(join(dir, '.git', 'openagent'), { recursive: true })
    await writeFile(join(dir, '.git', 'openagent', 'replies.json'), JSON.stringify({ etags: {}, check: { from: 0, at: 0, left: [], missed: [word] } }))
    const attention = replies.hooks['app.attention']!
    const app = {} as AppContext
    const project: ProjectRef = { id: 'p', name: 'p', dir }
    assert.deepEqual(await attention({ project }, app), [{ kind: 'waiting', scope: 'project', id: word.url, words: 'Comment missed', title: "@rom's comment on #7", detail: word.why, since: word.at, fix: { label: 'Open comment', href: word.url } }])
    assert.deepEqual(await attention({ project, options: {} }, app), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
