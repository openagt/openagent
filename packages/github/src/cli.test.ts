import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { excludeFromGit, nodeGitRunner, worktreePath } from '@openagt/git-branches'
import { projectDataDir, writeFileWhole } from '@openagt/store-filesystem'
import type { GitRunner } from '@openagt/hooks'
import type { GhRunner } from './gh.js'
import { runCli, USAGE, type CliDeps } from './cli.js'
import { ASSETS_URL, bylineOf, commentArgs, commentText, startedIn, writerOf, type Writer } from './comment.js'
import { noteOpened, openedNoteIn, readOpened } from './opened.js'

// The command line OpenAgent, the scheduler and an agent run: JSON on stdout, a line for a
// person on stderr, an exit code that says refusal or usage error. gh is scripted throughout.

interface Ran {
  code: number
  out: unknown
  err: string
}

/** A run's environment: the account it was given, one of OpenAgent's, so gh works as it. */
const IN_A_RUN = { XDG_CONFIG_HOME: '/cfg', GH_CONFIG_DIR: '/cfg/openagent-github/octo' }

async function run(cwd: string, argv: string[], deps: CliDeps = {}): Promise<Ran> {
  const outLines: string[] = []
  const errLines: string[] = []
  const code = await runCli(argv, { cwd, stdout: line => outLines.push(line), stderr: line => errLines.push(line) }, { ...deps, env: { ...IN_A_RUN, ...deps.env } })
  return { code, out: outLines.length ? JSON.parse(outLines.join('\n')) : undefined, err: errLines.join('\n') }
}

const row = (over: Record<string, unknown> = {}) => ({ number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', title: 'T', isDraft: false, headRefName: 'agent-x', headRefOid: 'abc', createdAt: '2026-09-20T10:00:00Z', ...over })

test('no command: the usage; an unknown command, a bad flag: what was wrong and where the usage is; exit 2', async () => {
  const none = await run('/r', [])
  assert.equal(none.code, 2)
  assert.ok(none.err.startsWith(USAGE))
  assert.match((await run('/r', ['frobnicate'])).err, /^unknown command: frobnicate\nRun `github --help` for usage\.$/m)
  const bad = await run('/r', ['requests', '--nope'])
  assert.equal(bad.code, 2)
  assert.match(bad.err, /^unknown option: --nope\nRun `github --help` for usage\.$/m)
  assert.equal((await run('/r', ['merge', 'seven'])).code, 2)
  assert.equal((await run('/r', ['open'])).code, 2, '--title is required')
  assert.equal((await run('/r', ['open', '--title', 'x', '--base', ' '])).code, 2, '--base names a branch')
  assert.equal((await run('/r', ['requests', '--state', 'draft'])).code, 2)
})

test('requests: the flags become one gh listing, the rows come back as requests, and a gh that cannot answer is a git-host-failed refusal', async () => {
  const asked: string[][] = []
  const gh: GhRunner = async args => {
    asked.push(args)
    return JSON.stringify([row({ number: 8, state: 'MERGED', mergedAt: '2026-09-22T00:00:00Z', createdAt: '2026-09-21T00:00:00Z' }), row()])
  }
  const all = await run('/r', ['requests'], { gh })
  assert.equal(all.code, 0)
  assert.deepEqual((all.out as { number: number; state: string }[]).map(r => [r.number, r.state]), [[8, 'merged'], [7, 'open']])
  assert.deepEqual(asked[0]!.slice(0, 4), ['pr', 'list', '--state', 'all'])

  const some = await run('/r', ['requests', '--branch', 'agent-x', '--state', 'merged', '--since', '2026-09-22T00:00:00Z'], { gh })
  assert.deepEqual(asked[1]!.slice(0, 6), ['pr', 'list', '--state', 'merged', '--head', 'agent-x'])
  assert.deepEqual((some.out as { number: number }[]).map(r => r.number), [8])

  // Another repository's, by its name on GitHub, wherever it is asked from: one with no folder here.
  await run('/r', ['requests', '--repo', 'vikejs/vike-react'], { gh })
  assert.deepEqual(asked[2]!.slice(0, 6), ['pr', 'list', '--repo', 'vikejs/vike-react', '--state', 'all'])
  assert.equal((await run('/r', ['requests', '--repo', 'vike-react'], { gh })).code, 2)

  const failed = await run('/r', ['requests'], { gh: async () => Promise.reject(new Error('gh: not logged in')) })
  assert.equal(failed.code, 1)
  assert.deepEqual(failed.out, { ok: false, reason: 'git-host-failed', detail: 'gh: not logged in' })
  assert.match(failed.err, /could not be read: gh: not logged in/)
})

test('open: on the current branch or --branch, with the words given; --merge arms; the open one is answered as it is; the refusals', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  const git = nodeGitRunner()
  try {
    await git(['init', '-q', '-b', 'agent-fix'], dir)
    await git(['config', 'user.email', 't@t'], dir)
    await git(['config', 'user.name', 't'], dir)
    await writeFile(join(dir, 'a'), 'a')
    await git(['add', '-A'], dir)
    await git(['commit', '-q', '-m', 'init'], dir)

    const calls: string[][] = []
    let opened = false
    const gh: GhRunner = async args => {
      calls.push(args)
      if (args[1] === 'list') return JSON.stringify(opened ? [row({ number: 42, url: 'https://github.com/o/r/pull/42' })] : [])
      if (args[1] === 'create') {
        opened = true
        return 'https://github.com/o/r/pull/42\n'
      }
      if (args[1] === 'merge') throw new Error('auto-merge is not allowed for this repository')
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const watched: number[] = []
    const first = await run(dir, ['open', '--title', 'Fix it', '--body', 'Fixed.', '--merge'], { gh, env: {}, watch: async (_r, n) => void watched.push(n) })
    assert.equal(first.code, 0)
    assert.deepEqual(first.out, { ok: true, branch: 'agent-fix', request: { number: 42, url: 'https://github.com/o/r/pull/42' }, existing: false, merge: { outcome: 'watching' } })
    // The body opens with the line a comment opens with: here no run record, so the 🤖 line.
    assert.deepEqual(calls[1], ['pr', 'create', '--head', 'agent-fix', '--title', 'Fix it', '--body', '🤖 *automated*\n\nFixed.'])
    assert.deepEqual(watched, [42])

    const again = await run(dir, ['open', '--title', 'x', '--draft'], { gh })
    assert.deepEqual(again.out, { ok: true, branch: 'agent-fix', request: { number: 42, url: 'https://github.com/o/r/pull/42' }, existing: true })

    const other = await run(dir, ['open', '--branch', 'agent-other', '--title', 'Other'], { gh: async args => (args[1] === 'list' ? '[]' : Promise.reject(new Error('no commits between main and agent-other'))) })
    assert.equal(other.code, 1)
    assert.deepEqual(other.out, { ok: false, reason: 'open-failed', branch: 'agent-other', detail: 'no commits between main and agent-other' })
    assert.match(other.err, /agent-other could not be opened/)

    await git(['checkout', '-q', '--detach'], dir)
    const detached = await run(dir, ['open', '--title', 'x'], { gh })
    assert.equal(detached.code, 1)
    assert.deepEqual(detached.out, { ok: false, reason: 'no-branch' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("open, pressed in the dashboard for a session: the body is signed with the session's agent, as the agent signs a request it opens itself, over any run record", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  const git = nodeGitRunner()
  try {
    await git(['init', '-q', '-b', 'agent-fix'], dir)
    await git(['config', 'user.email', 't@t'], dir)
    await git(['config', 'user.name', 't'], dir)
    await writeFile(join(dir, 'a'), 'a')
    await git(['add', '-A'], dir)
    await git(['commit', '-q', '-m', 'init'], dir)
    await writeFile(join(dir, 'r1.json'), JSON.stringify({ id: 'r1', driver: 'codex', model: 'gpt-5.6' }))
    const created: string[][] = []
    const gh: GhRunner = async args => {
      if (args[1] === 'list') return '[]'
      if (args[1] === 'create') return (created.push(args), 'https://github.com/o/r/pull/42\n')
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const body = '- Fix it\n\nOpened from OpenAgent session `r1`.'
    const opened = await run(dir, ['open', '--title=Fix it', `--body=${body}`], { gh, env: { AGENT_DIARY: join(dir, 'r1.jsonl') }, writer: { driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high' } })
    assert.equal(opened.code, 0)
    assert.equal(created[0]!.at(-1), `<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> (opus-5-5, high effort)\n\n${body}`)

    // With the tickets it closes, each a link to its page on the dashboard, the project by its folder's name; and the automation that opened it,
    // a link to its run. The dashboard is where people reach it: the name its secure address's certificate is for, here a Tailscale name.
    const config = await mkdtemp(join(tmpdir(), 'github-cli-config-'))
    makeCertificate(join(config, 'openagent-address'), 'experiment.tail928322.ts.net')
    const closing = 'Fixed.\n\nCloses tickets/2026-12-06_fix-it.md\nCloses #7'
    // The line that closes the ticket links its page too (#2933).
    const closingAt = (at: string): string => `Fixed.\n\nCloses [tickets/2026-12-06_fix-it.md](${at}/tickets/2026-12-06_fix-it.md)\nCloses #7`
    const automatic = await run(dir, ['open', '--title=Fix it', `--body=${closing}`], { gh, env: { XDG_CONFIG_HOME: config, GH_CONFIG_DIR: join(config, 'openagent-github', 'octo') }, writer: { driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high', run: 'r9', started: { automation: 'work-queue' } } })
    assert.equal(automatic.code, 0, automatic.err)
    const project = `https://experiment.tail928322.ts.net/${basename(dir).toLowerCase().replace(/[^a-z0-9-]/g, '-')}`
    assert.equal(created[1]!.at(-1), `<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> (opus-5-5, high effort) · [Ticket](${project}/tickets/2026-12-06_fix-it.md) · [Agent session](${project}/r9)\n\n${closingAt(project)}`)
    // A person's session, by their username on a machine shared by a team; with no secure address here, the reader's own dashboard.
    await run(dir, ['open', '--title=Fix it', `--body=${closing}`], { gh, env: { XDG_CONFIG_HOME: join(config, 'nowhere'), GH_CONFIG_DIR: join(config, 'nowhere', 'openagent-github', 'octo') }, writer: { run: 'r10', started: { person: true, login: 'rom' } } })
    const installed = project.replace('https://experiment.tail928322.ts.net', 'http://localhost:4200')
    assert.equal(created[2]!.at(-1), `🤖 *automated* · [Ticket](${installed}/tickets/2026-12-06_fix-it.md) · [@rom's session](${installed}/r10)\n\n${closingAt(installed)}`)
    // A run whose log does not say who started it, such as one the dashboard's "Open PR" opened: still a link to its session.
    await run(dir, ['open', '--title=Fix it', '--body=Fixed.'], { gh, env: { XDG_CONFIG_HOME: join(config, 'nowhere'), GH_CONFIG_DIR: join(config, 'nowhere', 'openagent-github', 'octo') }, writer: { run: 'r11' } })
    assert.equal(created[3]!.at(-1), `🤖 *automated* · [session](${installed}/r11)\n\nFixed.`)
    await rm(config, { recursive: true, force: true })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('open: an issue named after "does not close" in a sentence stays open, in the title and the body, and stderr says what was changed (#2861)', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  const git = nodeGitRunner()
  try {
    await git(['init', '-q', '-b', 'agent-fix'], dir)
    const created: string[][] = []
    const gh: GhRunner = async args => {
      if (args[1] === 'list') return '[]'
      if (args[1] === 'create') return (created.push(args), 'https://github.com/o/r/pull/42\n')
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const part = await run(dir, ['open', '--branch', 'agent-fix', '--title', 'Part of the fix: resolves #7 later', '--body', 'So this does not close #2861.\n\nCloses #9'], { gh })
    assert.equal(part.code, 0, part.err)
    assert.equal(created[0]![created[0]!.indexOf('--title') + 1], 'Part of the fix: resolves issue #7 later')
    assert.ok(created[0]!.at(-1)!.endsWith('So this does not close issue #2861.\n\nCloses #9'), created[0]!.at(-1))
    assert.match(part.err, /put before its number in: resolves #7, close #2861\. /)
    const whole = await run(dir, ['open', '--branch', 'agent-fix', '--title', 'Fix it', '--body', 'Closes #9'], { gh })
    assert.deepEqual([whole.code, whole.err], [0, ''])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("open --merge and merge, in an agent's run: the uncertainty the body rates after the work decides, whatever the ticket's plan says; with none, a run the scheduler started is refused and a person's session goes by the plan; a person's own is armed", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  const git = nodeGitRunner()
  try {
    await git(['init', '-q', '-b', 'agent-fix'], dir)
    await git(['config', 'user.email', 't@t'], dir)
    await git(['config', 'user.name', 't'], dir)
    await writeFile(join(dir, 'a'), 'a')
    await git(['add', '-A'], dir)
    await git(['commit', '-q', '-m', 'init'], dir)
    const tickets = join(await projectDataDir(dir), 'tickets')
    await writeFileWhole(join(tickets, '2026-12-17_unsure.md'), '# Unsure\n')
    await writeFileWhole(join(tickets, '2026-12-17_unsure.plan.md'), 'Effort: 2\nUncertainty: 4\n\n# [Plan] Unsure\n')
    await writeFileWhole(join(tickets, '2026-12-17_sure.md'), '# Sure\n')
    await writeFileWhole(join(tickets, '2026-12-17_sure.plan.md'), 'Effort: 1\nUncertainty: 1\n\n# [Plan] Sure\n')
    const calls: string[][] = []
    let open: { number: number; body: string } | undefined
    const gh: GhRunner = async args => {
      calls.push(args)
      if (args[1] === 'list') return JSON.stringify(open ? [row({ number: 42, url: 'https://github.com/o/r/pull/42' })] : [])
      if (args[1] === 'create') return (open = { number: 42, body: args.at(-1)! }, 'https://github.com/o/r/pull/42\n')
      if (args[1] === 'view' && args.at(-1) === 'body') return JSON.stringify({ body: open?.body ?? '' })
      if (args[1] === 'view' && args.includes('url,body,closingIssuesReferences')) return JSON.stringify({ url: 'https://github.com/o/r/pull/42', body: open?.body ?? '' })
      if (args[1] === 'view') return JSON.stringify({ state: 'OPEN', isDraft: false })
      if (args[1] === 'merge') return ''
      if (args[1] === 'repos/{owner}/{repo}/issues/42/comments') return JSON.stringify({ id: 9, url: 'https://github.com/o/r/pull/42#issuecomment-9' })
      if (/^repos\/\{owner\}\/\{repo\}\/discussions\/\d+$/.test(args[1] ?? '')) throw new Error('gh: Not Found (HTTP 404)')
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const inRun = { AGENT_DIARY: join(dir, 'r1.jsonl') }
    const writer = { driver: 'claude-code', run: 'r1' }
    const merges = (): number => calls.filter(c => c[1] === 'merge').length
    const WAITS = "**Waits for a review:** its ticket's plan rates the uncertainty above 1 (tickets/2026-12-17_unsure.md at 4), and only one with low uncertainty, 1 or less, merges by itself: a person reviews and merges it."

    const held = await run(dir, ['open', '--title', 'Fix it', '--body', 'Fixed.\n\nCloses tickets/2026-12-17_unsure.md', '--merge'], { gh, env: inRun, writer })
    assert.equal(held.code, 1)
    assert.deepEqual(held.out, { ok: false, reason: 'merge-unsure', branch: 'agent-fix', request: { number: 42, url: 'https://github.com/o/r/pull/42' }, tickets: [{ file: '2026-12-17_unsure.md', effort: 2, uncertainty: 4 }] })
    assert.equal(held.err, "pull request 42 is open, and does not merge by itself: its ticket's plan rates the uncertainty above 1 (tickets/2026-12-17_unsure.md at 4), and only one with low uncertainty, 1 or less, merges by itself: a person reviews and merges it")
    assert.match(open!.body, /\n\nCloses \[tickets\/2026-12-17_unsure\.md\]\(http\S+\/tickets\/2026-12-17_unsure\.md\)\n\n\*\*Waits/)
    assert.ok(open!.body.endsWith(`\n\n${WAITS}`), open!.body)
    assert.equal(merges(), 0, 'nothing is armed')

    // Asked again on the request now open, which keeps its body: a comment says why it waits.
    const again = await run(dir, ['open', '--title', 'Fix it', '--body', 'Closes tickets/2026-12-17_unsure.md', '--merge'], { gh, env: inRun, writer })
    assert.deepEqual([again.code, (again.out as { reason?: string }).reason], [1, 'merge-unsure'])
    assert.match(calls.find(c => c[1] === 'repos/{owner}/{repo}/issues/42/comments')![3]!, new RegExp(`\n\n${WAITS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\n\n<!-- openagent -->$`))
    // So is `merge`, asked by an agent for the same request.
    const landing = await run(dir, ['merge', '42'], { gh, env: inRun, writer })
    assert.deepEqual([landing.code, (landing.out as { reason?: string }).reason, merges()], [1, 'merge-unsure', 0])
    assert.equal(calls.filter(c => c[1] === 'repos/{owner}/{repo}/issues/42/comments').length, 2)

    // A person's own, outside any run, is theirs to merge: armed.
    const pressed = await run(dir, ['merge', '42'], { gh })
    assert.deepEqual([pressed.code, merges()], [0, 1])

    // One with low uncertainty, at 1, merges by itself.
    open = undefined
    const sure = await run(dir, ['open', '--title', 'Fix it', '--body', 'Closes tickets/2026-12-17_sure.md', '--merge'], { gh, env: inRun, writer })
    assert.equal(sure.code, 0, sure.err)
    assert.ok(!open!.body.includes('Waits for a review'))
    assert.equal(merges(), 2)

    // The uncertainty after the work, once the body rates it, decides alone, in any agent's run (#2911).
    const UNSURE = 'Closes tickets/2026-12-17_unsure.md'
    const automation = { ...writer, started: { automation: 'work-queue' } }
    const forPerson = { ...writer, started: { person: true as const, login: 'rom', scheduled: true as const } }
    const inSession = { ...writer, started: { person: true as const, login: 'rom' } }
    /** `body` opened with --merge, then asked of `merge` with GitHub holding it: how each ended, and how many merges it armed. */
    const asked = async (body: string, writer: Writer): Promise<{ open: unknown[]; merge: unknown[]; body: string | undefined }> => {
      const said = (ran: Awaited<ReturnType<typeof run>>, before: number): unknown[] => [ran.code, (ran.out as { reason?: string }).reason, merges() - before]
      open = undefined
      let before = merges()
      const opened = said(await run(dir, ['open', '--title', 'Fix it', '--body', body, '--merge'], { gh, env: inRun, writer }), before)
      const created = open as { body: string } | undefined
      open = { number: 42, body }
      before = merges()
      return { open: opened, merge: said(await run(dir, ['merge', '42'], { gh, env: inRun, writer }), before), body: created?.body }
    }
    const armed = [0, undefined, 1]
    for (const line of ['Uncertainty after the work: 1/10', '**Uncertainty after the work: 0/10**', '## Uncertainty after the work: 1/10', '**Uncertainty after the work: 1/10**\r\n- One bullet.']) {
      const { open, merge } = await asked(`Fixed.\n\n${line}`, automation)
      assert.deepEqual([open, merge], [armed, armed], `with no ticket, as #2988: ${line}`)
    }
    const planUnsure = await asked(`${UNSURE}\n\n**Uncertainty after the work: 1/10**`, automation)
    assert.deepEqual([planUnsure.open, planUnsure.merge], [armed, armed], "the plan's 4 no longer holds it")

    const RATED = "**Waits for a review:** its uncertainty after the work is 2, and only one with low uncertainty, 1 or less, merges by itself: a person reviews and merges it."
    for (const by of [automation, inSession]) {
      const above = await asked('Closes tickets/2026-12-17_sure.md\n\n**Uncertainty after the work: 2/10**', by)
      assert.deepEqual([above.open, above.merge], [[1, 'merge-unsure', 0], [1, 'merge-unsure', 0]])
      assert.ok(above.body!.endsWith(`\n\n${RATED}`), above.body)
    }
    assert.deepEqual((await asked('Uncertainty after the work: 1/10\n\nUncertainty after the work: 10/10', automation)).open, [1, 'merge-unsure', 0], 'rated twice, the highest')

    // No such line, as #2832: a run the scheduler started, for a person too, is refused with nothing opened.
    for (const by of [automation, forPerson]) {
      for (const body of [UNSURE, 'Fixed.', 'Uncertainty after the work: 1.', 'I rate it: Uncertainty after the work: 1/10']) {
        const unrated = await asked(body, by)
        assert.deepEqual([unrated.open, unrated.merge, unrated.body], [[1, 'merge-unrated', 0], [1, 'merge-unrated', 0], undefined], body)
      }
    }
    open = undefined
    const taught = await run(dir, ['open', '--title', 'Fix it', '--merge'], { gh, env: inRun, writer: automation })
    assert.match(taught.err, /on a line of its own: \*\*Uncertainty after the work: <n>\/10\*\*\./)
    // Opened for review, nothing is asked of it.
    assert.equal((await run(dir, ['open', '--title', 'Fix it', '--body', 'Fixed.'], { gh, env: inRun, writer: automation })).code, 0)

    // A session a person started goes by its tickets' plans.
    const person = await asked(UNSURE, inSession)
    assert.deepEqual([person.open, person.merge], [[1, 'merge-unsure', 0], [1, 'merge-unsure', 0]])
    const noTicket = await asked('Fixed.', inSession)
    assert.deepEqual([noTicket.open, noTicket.merge], [armed, armed])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("open, in an agent's run, from a clone outside its session: the request is noted beside the run's log, once, so the session lists it after the clone is gone (#2664)", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  const git = nodeGitRunner()
  try {
    const clone = join(dir, 'vike-react')
    mkdirSync(clone)
    await git(['init', '-q', '-b', 'bump'], clone)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'bump'], clone)
    const live = join(dir, 'checkout', '.openagent')
    mkdirSync(live, { recursive: true })
    const env = { AGENT_DIARY: join(live, 'r9.jsonl') }
    const note = join(live, 'r9.github-opened.jsonl')
    const listed: string[] = []
    const gh: GhRunner = async args => {
      if (args[1] === 'list') return JSON.stringify(listed.map(url => row({ url, number: Number(url.split('/').at(-1)), headRefName: 'bump' })))
      if (args[1] === 'create') {
        const url = args.includes('--draft') ? 'https://github.com/vikejs/vike-vue/pull/250' : 'https://github.com/vikejs/vike-react/pull/263'
        listed.push(url)
        return `${url}\n`
      }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    assert.equal((await run(clone, ['open', '--title=Bump'], { gh, env })).code, 0)
    // Opened again, it is answered as it is, and noted once.
    assert.equal((await run(clone, ['open', '--title=Bump'], { gh, env })).code, 0)
    listed.length = 0
    assert.equal((await run(clone, ['open', '--title=Bump', '--draft'], { gh, env })).code, 0)
    const lines = (await readFile(note, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as unknown)
    assert.deepEqual(lines, [
      { repo: 'vike-react', number: 263, url: 'https://github.com/vikejs/vike-react/pull/263', branch: 'bump' },
      { repo: 'vike-vue', number: 250, url: 'https://github.com/vikejs/vike-vue/pull/250', branch: 'bump' },
    ])
    assert.deepEqual(await readOpened(note), lines)

    // A press of the dashboard's records its request itself, and a person's open is no run's: neither is noted.
    listed.length = 0
    await run(clone, ['open', '--title=Bump'], { gh, env, writer: { run: 'r9' } })
    listed.length = 0
    await run(clone, ['open', '--title=Bump'], { gh })
    assert.equal((await readOpened(note)).length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/** A certificate for `name` alone, made in `dir` as the install makes the secure address's. */
function makeCertificate(dir: string, name: string): void {
  mkdirSync(dir, { recursive: true })
  const config = join(dir, 'openssl.cnf')
  writeFileSync(config, `[req]\ndistinguished_name = dn\nprompt = no\n[dn]\nCN = ${name}\n[ext]\nsubjectAltName = DNS:${name}\n`)
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1', '-config', config, '-extensions', 'ext'], { stdio: 'ignore' })
}

test('merge: a number, a draft marked ready first, then armed; not-open and merge-failed are refusals with their detail', async () => {
  const calls: string[][] = []
  const gh = (view: unknown, merge: () => Promise<string> = async () => ''): GhRunner => async args => {
    calls.push(args)
    if (args[1] === 'view') return JSON.stringify(view)
    if (args[1] === 'merge') return merge()
    return ''
  }
  const landed = await run('/r', ['merge', '5'], { gh: gh({ state: 'OPEN', isDraft: true }) })
  assert.equal(landed.code, 0)
  assert.deepEqual(landed.out, { ok: true, number: 5, outcome: 'auto-armed' })
  assert.deepEqual(calls.map(c => c[1]), ['view', 'ready', 'merge', 'view'], 'GitHub is asked whether the arming merged it at once')

  const closed = await run('/r', ['merge', '5'], { gh: gh({ state: 'MERGED' }) })
  assert.equal(closed.code, 1)
  assert.deepEqual(closed.out, { ok: false, reason: 'not-open', number: 5, state: 'MERGED' })
  assert.equal(closed.err, 'pull request 5 is merged, not open')

  const stuck = await run('/r', ['merge', '5'], { gh: gh({ state: 'OPEN' }, async () => Promise.reject(new Error('Pull request is not mergeable'))) })
  assert.deepEqual(stuck.out, { ok: false, reason: 'merge-failed', number: 5, detail: 'Pull request is not mergeable' })
  assert.match(stuck.err, /could not be landed: Pull request is not mergeable/)
})

test("merge and watch, in an agent's run: a request for an issue opened by someone who cannot write to the project is refused, said with the issue; a person's merge, outside any run, is armed", async () => {
  const gh: GhRunner = async args => {
    if (args[1] === 'view' && args.includes('url,body,closingIssuesReferences')) return JSON.stringify({ url: 'https://github.com/o/r/pull/5', body: 'Closes #9' })
    if (args[1] === 'view') return JSON.stringify({ state: 'OPEN', isDraft: false })
    if (args[1] === 'repos/o/r/issues/9') return JSON.stringify({ by: 'dani', url: 'https://github.com/o/r/issues/9', pr: false })
    if (args[1] === 'repos/o/r/collaborators/dani/permission') return 'read\n'
    if (args[1] === 'merge') return ''
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  const inRun = { AGENT_DIARY: '/runs/r1.jsonl' }
  const refused = await run('/r', ['merge', '5'], { gh, env: inRun })
  assert.equal(refused.code, 1)
  assert.deepEqual(refused.out, { ok: false, reason: 'merge-refused', number: 5, issues: [{ number: 9, url: 'https://github.com/o/r/issues/9', by: 'dani' }] })
  assert.equal(refused.err, 'pull request 5 does not merge by itself: it closes an issue opened by someone who cannot write to the project (#9 by @dani): a person with write access merges it')
  const watched = await run('/r', ['watch', '5'], { gh, env: inRun })
  assert.deepEqual([watched.code, (watched.out as { reason?: string }).reason], [1, 'merge-refused'])
  const pressed = await run('/r', ['merge', '5'], { gh })
  assert.deepEqual(pressed.out, { ok: true, number: 5, outcome: 'auto-armed' })
})

test("merge: a request merged at once brings the project's folder, clean and on main, up to the merge, so it is not left behind, and closes the tickets it closes", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-merge-folder-')))
  const git = nodeGitRunner()
  try {
    const bare = join(root, 'remote.git')
    await git(['init', '-q', '--bare', '-b', 'main', bare], root)
    const clone = async (dir: string) => {
      await git(['clone', '-q', bare, dir], root)
      await git(['config', 'user.email', 't@t'], dir)
      await git(['config', 'user.name', 't'], dir)
    }
    const github = join(root, 'github')
    await clone(github)
    await writeFile(join(github, 'README.md'), '# r\n')
    await git(['add', '-A'], github)
    await git(['commit', '-q', '-m', 'first'], github)
    await git(['push', '-q', 'origin', 'HEAD:main'], github)
    const folder = join(root, 'project')
    await clone(folder)
    const checkout = join(folder, '.branches', 'agent-x')
    await git(['worktree', 'add', '-q', '-b', 'agent-x', checkout], folder)
    await excludeFromGit(folder, '/.branches', undefined, git)
    // The ticket the request is for, in review: the agent that opened it wrote its PR: line (ticket-platform's PR #11, 2026-12-03).
    const tickets = join(await projectDataDir(folder), 'tickets')
    const url = 'https://github.com/o/r/pull/5'
    await writeFileWhole(join(tickets, '2026-12-03_clean-event-urls.md'), `PR: [#5](${url})\n\n# Clean event URLs\n`)
    await writeFileWhole(join(tickets, '2026-12-03_other.md'), '# Other\n')
    // GitHub merges the request: main has its squashed commit.
    const gh: GhRunner = async args => {
      if (args[1] === 'view') return JSON.stringify({ state: 'OPEN', isDraft: false, url, body: 'The fix.' })
      if (args[1] === 'merge' && args.includes('--auto')) throw new Error('Pull request is in clean status')
      if (args[1] === 'merge') {
        await writeFile(join(github, 'fix.md'), 'fixed\n')
        await git(['add', '-A'], github)
        await git(['commit', '-q', '-m', 'The fix (#5)'], github)
        await git(['push', '-q', 'origin', 'HEAD:main'], github)
      }
      return ''
    }
    const landed = await run(checkout, ['merge', '5'], { gh })
    assert.deepEqual(landed.out, { ok: true, number: 5, outcome: 'merged', closedTickets: ['2026-12-03_clean-event-urls.md'] })
    assert.equal((await git(['rev-parse', 'HEAD'], folder)).trim(), (await git(['rev-parse', 'HEAD'], github)).trim(), 'the folder has the merge')
    // Closed by the merge, not at the next update from the tracker: the Tickets page lists it no more, and its own page still opens, as closed.
    assert.deepEqual((await readdir(tickets)).sort(), ['2026-12-03_other.md', 'closed'])
    assert.deepEqual(await readdir(join(tickets, 'closed')), ['2026-12-03_clean-event-urls.md'])
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test("close-tickets: a request merged otherwise than by merge (GitHub's auto-merge) closes the tickets it closes, as merge does; one not merged is refused; watch's merge on green closes them too (#2810)", async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'github-close-tickets-')))
  const git = nodeGitRunner()
  try {
    await git(['init', '-q', '-b', 'main', folder], folder)
    const tickets = join(await projectDataDir(folder), 'tickets')
    // The answer-issue run of #2810 wrote its ticket and named it in its request's body, which GitHub merged by itself.
    await writeFileWhole(join(tickets, '2026-12-14_updates-page-reloads.md'), '# Settings › Updates loads the new build at once\n')
    await writeFileWhole(join(tickets, '2026-12-14_watched.md'), '# Watched\n')
    await writeFileWhole(join(tickets, '2026-12-14_other.md'), '# Other\n')
    let state = 'OPEN'
    const views: Record<string, string> = { '2811': 'Closes tickets/2026-12-14_updates-page-reloads.md', '12': 'The fix.\n\nCloses tickets/2026-12-14_watched.md' }
    const gh: GhRunner = async args => {
      if (args[1] === 'view' && args.includes('state,statusCheckRollup')) return JSON.stringify({ state: 'OPEN', statusCheckRollup: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] })
      if (args[1] === 'view') return JSON.stringify({ state: args[2] === '12' ? 'MERGED' : state, url: `https://github.com/o/r/pull/${args[2]}`, body: views[args[2]!] })
      if (args[1] === 'merge') return ''
      throw new Error(`unexpected gh ${args.join(' ')}`)
    }
    const open = await run(folder, ['close-tickets', '2811'], { gh })
    assert.equal(open.code, 1)
    assert.deepEqual(open.out, { ok: false, reason: 'not-merged', number: 2811, state: 'OPEN' })
    assert.equal(open.err, 'pull request 2811 is open, not merged')
    state = 'MERGED'
    assert.deepEqual((await run(folder, ['close-tickets', '2811'], { gh })).out, { ok: true, number: 2811, closedTickets: ['2026-12-14_updates-page-reloads.md'] })
    assert.deepEqual((await run(folder, ['close-tickets', '2811'], { gh })).out, { ok: true, number: 2811, closedTickets: [] }, 'closed already: nothing to do')
    // The merge-on-green watcher, where the repository allows no auto-merge, is OpenAgent's own merge: it closes them as merge does.
    const watched = await run(folder, ['watch', '12'], { gh, env: {} })
    assert.deepEqual(watched.out, { ok: true, number: 12, outcome: 'merged', closedTickets: ['2026-12-14_watched.md'] })
    assert.deepEqual((await readdir(tickets)).sort(), ['2026-12-14_other.md', 'closed'])
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 10 })
  }
})

test("close-tickets closes a ticket the session that opened the request holds while it works: `github open` noted it in the session's checkout", async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'github-close-held-')))
  const id = '2026-12-18T14-18-07-017Z'
  try {
    await nodeGitRunner()(['init', '-q', '-b', 'main', folder], folder)
    const data = await projectDataDir(folder)
    await writeFileWhole(join(data, 'tickets', 'a.md'), '# A\n')
    await writeFileWhole(join(data, 'tickets', 'a.lock.md'), `CLAIMED: ${id}\n`)
    await writeFileWhole(join(data, 'agents', 's@s', `${id}.json`), JSON.stringify({ id, status: 'running' }))
    const note = openedNoteIn(worktreePath(folder, id), id)
    await mkdir(dirname(note), { recursive: true })
    await noteOpened(note, { number: 7, url: 'https://github.com/o/r/pull/7' }, 'agent-seat-map')
    const gh: GhRunner = async args => JSON.stringify({ state: 'MERGED', url: `https://github.com/o/r/pull/${args[2]}`, body: 'Closes tickets/a.md' })
    assert.deepEqual((await run(folder, ['close-tickets', '8'], { gh })).out, { ok: true, number: 8, closedTickets: [] }, "another session's request leaves it open")
    assert.deepEqual((await run(folder, ['close-tickets', '7'], { gh })).out, { ok: true, number: 7, closedTickets: ['a.md'] })
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('close: a number, closed when open; not-open and close-failed are refusals with their detail', async () => {
  const calls: string[][] = []
  const gh = (view: unknown, close: () => Promise<string> = async () => ''): GhRunner => async args => {
    calls.push(args)
    if (args[1] === 'view') return JSON.stringify(view)
    if (args[1] === 'close') return close()
    return ''
  }
  const closed = await run('/r', ['close', '10'], { gh: gh({ state: 'OPEN' }) })
  assert.equal(closed.code, 0)
  assert.deepEqual(closed.out, { ok: true, number: 10, outcome: 'closed' })
  assert.deepEqual(calls.map(c => c.slice(0, 3)), [['pr', 'view', '10'], ['pr', 'close', '10']], 'its branch is left alone')

  const merged = await run('/r', ['close', '10'], { gh: gh({ state: 'MERGED' }) })
  assert.deepEqual(merged.out, { ok: false, reason: 'not-open', number: 10, state: 'MERGED' })
  assert.equal(merged.err, 'pull request 10 is merged, not open')

  const refused = await run('/r', ['close', '10'], { gh: gh({ state: 'OPEN' }, async () => Promise.reject(new Error('Resource not accessible'))) })
  assert.deepEqual(refused.out, { ok: false, reason: 'close-failed', number: 10, detail: 'Resource not accessible' })
})

test('home: the project page from origin, with the git host named; no origin, or not GitHub, is no-remote', async () => {
  const home = await run('/r', ['home'], { git: async () => 'git@github.com:o/r.git\n' })
  assert.equal(home.code, 0)
  assert.deepEqual(home.out, { ok: true, url: 'https://github.com/o/r', name: 'GitHub' })
  const gitlab = await run('/r', ['home'], { git: async () => 'git@gitlab.com:o/r.git\n' })
  assert.equal(gitlab.code, 1)
  assert.deepEqual(gitlab.out, { ok: false, reason: 'no-remote' })
  const none = await run('/r', ['home'], { git: async () => Promise.reject(new Error('fatal: No such remote')) })
  assert.deepEqual(none.out, { ok: false, reason: 'no-remote' })
})

test('create: only for a project with no origin; --check names the repository; the real one creates it private, as origin, pushed; each refusal in words', async () => {
  const noOrigin: GitRunner = async () => ''
  const calls: string[][] = []
  const gh: GhRunner = async args => {
    calls.push(args)
    return args[0] === 'api' ? 'suleiman\n' : 'https://github.com/suleiman/shop\n'
  }
  const offer = await run('/work/shop', ['create', '--check'], { gh, git: noOrigin })
  assert.equal(offer.code, 0)
  assert.deepEqual(offer.out, { ok: true, repository: 'suleiman/shop', name: 'GitHub' })
  assert.deepEqual(calls, [['api', 'user', '--jq', '.login']], 'a check creates nothing')

  calls.length = 0
  const created = await run('/work/shop', ['create'], { gh, git: noOrigin })
  assert.equal(created.code, 0)
  assert.deepEqual(created.out, { ok: true, repository: 'suleiman/shop', url: 'https://github.com/suleiman/shop', name: 'GitHub' })
  assert.deepEqual(calls[1], ['repo', 'create', 'suleiman/shop', '--private', '--source', '.', '--remote', 'origin', '--push'], 'private, set as origin, pushed')

  calls.length = 0
  const has = await run('/work/shop', ['create'], { gh, git: async () => 'origin\n' })
  assert.equal(has.code, 1)
  assert.deepEqual(has.out, { ok: false, reason: 'has-remote' })
  assert.equal(has.err, 'this project already has an origin remote')
  assert.deepEqual(calls, [], 'GitHub is not asked for a project that is already somewhere')

  const loggedOut = await run('/work/shop', ['create', '--check'], { gh: async () => Promise.reject(new Error('gh: not logged in')), git: noOrigin })
  assert.deepEqual(loggedOut.out, { ok: false, reason: 'not-logged-in', detail: 'gh: not logged in' })
  const taken = await run('/work/shop', ['create'], { gh: async args => (args[0] === 'api' ? 'suleiman\n' : Promise.reject(new Error('Name already exists on this account'))), git: noOrigin })
  assert.deepEqual(taken.out, { ok: false, reason: 'create-failed', detail: 'Name already exists on this account' })
  assert.equal(taken.err, 'the repository could not be created: Name already exists on this account')
})

test("profile: a GitHub user's public profile, read with no login at all; no such user, or no login word, is a refusal", async () => {
  const asked: { url: string; headers: Record<string, string> }[] = []
  const answer = (status: number, body: unknown) => async (url: string, init: { headers: Record<string, string> }) => (asked.push({ url, headers: init.headers }), { ok: status < 300, status, json: async () => body })
  const gh: GhRunner = async () => assert.fail('gh is never asked: no account is used')
  const found = await run('/r', ['profile', 'octo'], { gh, fetch: answer(200, { login: 'Octo', name: 'Octo Cat', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }) })
  assert.equal(found.code, 0)
  assert.deepEqual(found.out, { ok: true, login: 'Octo', name: 'Octo Cat', avatar: 'https://avatars.githubusercontent.com/u/1?v=4' })
  assert.equal(asked[0]?.url, 'https://api.github.com/users/octo')
  assert.equal(asked[0]?.headers['authorization'], undefined)
  const plain = await run('/r', ['profile', 'octo'], { gh, fetch: answer(200, { login: 'octo', name: null, avatar_url: 'javascript:alert(1)' }) })
  assert.deepEqual(plain.out, { ok: true, login: 'octo' }, 'no name, and a picture address that is no https one is dropped')
  const nobody = await run('/r', ['profile', 'nobody-here'], { gh, fetch: answer(404, {}) })
  assert.equal(nobody.code, 1)
  assert.deepEqual(nobody.out, { ok: false, reason: 'no-user', detail: 'GitHub has no user nobody-here' })
  assert.equal(((await run('/r', ['profile', '../etc'], { gh, fetch: answer(200, {}) })).out as { reason?: string }).reason, 'no-user')
  assert.equal(asked.length, 3, 'a word that is no login is never asked')
})

test("people: the GitHub account behind each commit email, by the newest commit signed with it; an email no account's commit carries is left out", async () => {
  const asked: string[][] = []
  const gh: GhRunner = async args => {
    asked.push(args)
    if (args[1]!.includes(encodeURIComponent('a+b@x.dev'))) return '{"login":"ab","avatar":"https://avatars.githubusercontent.com/u/2?v=4"}\n'
    if (args[1]!.includes('rom%40y.dev')) return '{"login":"rom","avatar":"javascript:alert(1)"}'
    return ''
  }
  const people = await run('/r', ['people', 'a+b@x.dev', 'rom@y.dev', 'nobody@z.dev', 'not-an-email'], { gh })
  assert.equal(people.code, 0)
  assert.deepEqual(people.out, [
    { email: 'a+b@x.dev', login: 'ab', avatar: 'https://avatars.githubusercontent.com/u/2?v=4' },
    { email: 'rom@y.dev', login: 'rom' },
  ])
  // The email is sent as a query's value; what is no email is never asked.
  assert.equal(asked.length, 3)
  assert.match(asked[0]![1]!, /^repos\/\{owner\}\/\{repo\}\/commits\?author=a%2Bb%40x\.dev&per_page=1$/)
  assert.equal((await run('/r', ['people'], { gh })).code, 2, 'no email: a usage error')
})

test("people: GitHub's own address for an account says the account, with no commit and no question, in its older form too", async () => {
  const gh: GhRunner = async () => {
    throw new Error('asked GitHub')
  }
  const people = await run('/r', ['people', '1005638+brillout@users.noreply.github.com', 'someone@users.noreply.github.com'], { gh })
  assert.deepEqual(people.out, [
    { email: '1005638+brillout@users.noreply.github.com', login: 'brillout', avatar: 'https://avatars.githubusercontent.com/u/1005638' },
    // Its older form, with no number: a guest's runs are kept under it.
    { email: 'someone@users.noreply.github.com', login: 'someone', avatar: 'https://github.com/someone.png' },
  ])
})

test('comment: a new one on a pull request; GitHub answers its id and url; the usage errors and the refusal', async () => {
  const asked: string[][] = []
  const gh: GhRunner = onIssues(async args => {
    asked.push(args)
    return JSON.stringify({ id: 99, url: 'https://github.com/o/r/pull/7#issuecomment-99' })
  })
  const posted = await run('/r', ['comment', '7', '--body', 'Working on it'], { gh, env: {} })
  assert.equal(posted.code, 0)
  assert.deepEqual(posted.out, { ok: true, id: 99, url: 'https://github.com/o/r/pull/7#issuecomment-99' })
  assert.deepEqual(asked[0]!.slice(0, 4), ['api', 'repos/{owner}/{repo}/issues/7/comments', '-f', 'body=🤖 *automated*\n\nWorking on it\n\n<!-- openagent -->'], 'no run record: the 🤖 line first; the hidden mark after the text')
  // Out of a project no ticket is linked: its line stays, the only place that names it.
  await run('/r', ['comment', '7', '--body', 'Ticket made.\n\nTicket: tickets/2026-12-08_x.md'], { gh, env: {} })
  assert.equal(asked[1]![3], 'body=🤖 *automated*\n\nTicket made.\n\nTicket: tickets/2026-12-08_x.md\n\n<!-- openagent -->')
  asked.length = 1

  // An agent a runner started: the run record beside its log says the coding agent, the model and the effort.
  const dir = await mkdtemp(join(tmpdir(), 'comment-byline-'))
  try {
    await writeFile(join(dir, 'r1.json'), JSON.stringify({ id: 'r1', driver: 'claude-code', model: 'claude-sonnet-5-5', effort: 'high' }))
    await run('/r', ['comment', '7', '--body', 'Done'], { gh, env: { AGENT_DIARY: join(dir, 'r1.jsonl') } })
    assert.equal(asked[1]![3], `body=<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> (sonnet-5-5, high effort)\n\nDone\n\n<!-- openagent -->`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  asked.length = 1

  assert.equal((await run('/r', ['comment', '7'], { gh })).code, 2, '--body is required')
  assert.equal((await run('/r', ['comment', '--body', 'x'], { gh })).code, 2, 'no pull request number')
  assert.equal((await run('/r', ['comment', 'abc', '--body', 'x'], { gh })).code, 2)
  assert.equal(asked.length, 1, 'a usage error asks GitHub nothing')

  const failed = await run('/r', ['comment', '7', '--body', 'x'], { gh: onIssues(async () => JSON.stringify({ message: 'Not Found' })) })
  assert.equal(failed.code, 1)
  assert.deepEqual(failed.out, { ok: false, reason: 'git-host-failed', detail: 'GitHub answered no comment' })
})

test('comment --edit: the comment, by its url or its id, written anew, opened and marked as a new one; no number nor --reply-to with it, nor another kind of comment', async () => {
  const asked: string[][] = []
  const gh: GhRunner = async args => (asked.push(args), JSON.stringify({ id: 99, url: 'https://github.com/o/r/pull/7#issuecomment-99' }))
  const edited = await run('/r', ['comment', '--edit', 'https://github.com/o/r/pull/7#issuecomment-99', '--body', 'Merged main in to fix the conflict; tests pass.'], { gh, env: {} })
  assert.equal(edited.code, 0, edited.err)
  assert.deepEqual(edited.out, { ok: true, id: 99, url: 'https://github.com/o/r/pull/7#issuecomment-99' })
  assert.deepEqual(asked[0]!.slice(0, 6), ['api', '-X', 'PATCH', 'repos/{owner}/{repo}/issues/comments/99', '-f', 'body=🤖 *automated*\n\nMerged main in to fix the conflict; tests pass.\n\n<!-- openagent -->'])
  await run('/r', ['comment', '--edit', '99', '--body', 'x'], { gh, env: {} })
  assert.equal(asked[1]![3], 'repos/{owner}/{repo}/issues/comments/99')

  assert.equal((await run('/r', ['comment', '7', '--edit', '99', '--body', 'x'], { gh })).code, 2, 'the comment says where it is')
  assert.equal((await run('/r', ['comment', '--edit', '99', '--reply-to', '5', '--body', 'x'], { gh })).code, 2)
  assert.equal((await run('/r', ['comment', '--edit', 'https://github.com/o/r/pull/7#discussion_r5', '--body', 'x'], { gh })).code, 2, 'a line comment is not edited')
  assert.equal((await run('/r', ['comment', '--edit', '99'], { gh })).code, 2, '--body is required')
  assert.equal((await run('/r', ['comment', '--body', 'x'], { gh })).code, 2, 'neither a number nor --edit')
  assert.equal(asked.length, 2, 'a usage error asks GitHub nothing')
})

test("comment in a project: the first line links the session that wrote it on the dashboard, as a pull request's does, a reply in a line comment's thread too", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  const config = await mkdtemp(join(tmpdir(), 'github-cli-config-'))
  try {
    await nodeGitRunner()(['init', '-q', '-b', 'main'], dir)
    makeCertificate(join(config, 'openagent-address'), 'experiment.tail928322.ts.net')
    const asked: string[][] = []
    const gh: GhRunner = onIssues(async args => (asked.push(args), JSON.stringify({ id: 99, url: 'https://github.com/o/r/pull/7#issuecomment-99' })))
    const env = { XDG_CONFIG_HOME: config, GH_CONFIG_DIR: join(config, 'openagent-github', 'octo') }
    const writer = { driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high', run: 'r9', started: { automation: 'reply' } }
    const project = `https://experiment.tail928322.ts.net/${basename(dir).toLowerCase().replace(/[^a-z0-9-]/g, '-')}`
    const first = `<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> (opus-5-5, high effort) · [Agent session](${project}/r9)`
    assert.equal((await run(dir, ['comment', '7', '--body', 'Done'], { gh, env, writer })).code, 0)
    assert.equal(asked[0]![3], `body=${first}\n\nDone\n\n<!-- openagent -->`)
    // A body naming a ticket closes none: a comment links no ticket.
    await run(dir, ['comment', '7', '--reply-to', '123', '--body', 'Closes tickets/2026-12-06_fix-it.md'], { gh, env, writer })
    assert.deepEqual(asked[1]!.slice(1, 4), ['repos/{owner}/{repo}/pulls/7/comments/123/replies', '-f', `body=${first}\n\nCloses tickets/2026-12-06_fix-it.md\n\n<!-- openagent -->`])
    // No run behind it: what wrote it alone.
    await run(dir, ['comment', '7', '--body', 'Done'], { gh, env, writer: { driver: 'claude-code' } })
    // A ticket it names as made for an issue: a link to its page, as a pull request links the tickets it closes, with its plan's effort and uncertainty (#2642).
    const tickets = join(await projectDataDir(dir), 'tickets')
    await writeFileWhole(join(tickets, '2026-12-08_auto-reply.md'), '# Auto reply\n')
    await writeFileWhole(join(tickets, '2026-12-08_auto-reply.plan.md'), 'Effort: 3\nUncertainty: 1\n\n# [Plan] Auto reply\n')
    // Its line is left out of the text, which the link says once: whoever opened the issue cannot open its path.
    await run(dir, ['comment', '8', '--body', 'Ticket made.\n\nTicket: tickets/2026-12-08_auto-reply.md\n\nThe work: one paragraph.'], { gh, env, writer })
    assert.equal(asked[3]![3], `body=${first.replace(' · [Agent session]', ` · [Ticket](${project}/tickets/2026-12-08_auto-reply.md) (effort=3, uncertainty=1) · [Agent session]`)}\n\nTicket made.\n\nThe work: one paragraph.\n\n<!-- openagent -->`)
    assert.equal(asked[2]![3], `body=<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code">\n\nDone\n\n<!-- openagent -->`)
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(config, { recursive: true, force: true })
  }
})

test("comment from a run's copy of a repo its project adds: the first line links the session and the tickets in the run's project, not in one named as the copy (#2657)", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  try {
    const git = nodeGitRunner()
    const vike = join(dir, 'vike')
    const checkout = join(vike, '.branches', 'agent-r9')
    const config = join(dir, 'config')
    const sessions = join(config, 'openagent-sessions')
    const copy = join(sessions, 'r9', 'vike-react')
    for (const repo of [vike, checkout, copy]) (mkdirSync(repo, { recursive: true }), await git(['init', '-q', '-b', 'main'], repo))
    makeCertificate(join(config, 'openagent-address'), 'experiment.tail928322.ts.net')
    // The run's log is kept in its checkout of the project, its record beside it.
    mkdirSync(join(checkout, '.openagent'))
    writeFileSync(join(checkout, '.openagent', 'r9.json'), JSON.stringify({ id: 'r9', driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high' }))
    writeFileSync(join(checkout, '.openagent', 'r9.jsonl'), `${JSON.stringify({ kind: 'start', by: { openagent: 'scheduler', row: 'answer-issue' } })}\n`)
    const tickets = join(await projectDataDir(vike), 'tickets')
    await writeFileWhole(join(tickets, '2026-12-09_meta.md'), '# Meta\n')
    await writeFileWhole(join(tickets, '2026-12-09_meta.plan.md'), 'Effort: 1\nUncertainty: 1\n\n# [Plan] Meta\n')
    const asked: string[][] = []
    const gh: GhRunner = onIssues(async args => (asked.push(args), JSON.stringify({ id: 99, url: 'https://github.com/o/r/issues/7#issuecomment-99' })))
    const env = { XDG_CONFIG_HOME: config, GH_CONFIG_DIR: join(config, 'openagent-github', 'octo'), AGENT_DIARY: join(checkout, '.openagent', 'r9.jsonl') }
    assert.equal((await run(copy, ['comment', '7', '--body', 'Ticket: tickets/2026-12-09_meta.md'], { gh, env })).code, 0)
    const project = 'https://experiment.tail928322.ts.net/vike'
    assert.equal(asked[0]![3], `body=<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> (opus-5-5, high effort) · [Ticket](${project}/tickets/2026-12-09_meta.md) (effort=1, uncertainty=1) · [Agent session](${project}/r9)\n\nTicket: tickets/2026-12-09_meta.md\n\n<!-- openagent -->`)
    // The dashboard's Open PR names the project itself.
    await run(copy, ['comment', '7', '--body', 'Done'], { gh, env: { ...env, AGENT_DIARY: undefined }, writer: { run: 'r9', project: vike } })
    assert.equal(asked[1]![3], `body=🤖 *automated* · [session](${project}/r9)\n\nDone\n\n<!-- openagent -->`)
    // A session with no project keeps its log in its own folder: its copy is no project's, and its own page is linked.
    const own = join(sessions, 'r10', 'vike-react')
    mkdirSync(join(sessions, 'r10', '.openagent'), { recursive: true })
    mkdirSync(own)
    await git(['init', '-q', '-b', 'main'], own)
    await run(own, ['comment', '7', '--body', 'Done'], { gh, env: { ...env, AGENT_DIARY: join(sessions, 'r10', '.openagent', 'r10.jsonl') }, writer: { run: 'r10' } })
    assert.equal(asked[2]![3], `body=🤖 *automated* · [session](https://experiment.tail928322.ts.net/session/r10)\n\nDone\n\n<!-- openagent -->`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("comment and open from a session with no project: the first line links the session's own page on the dashboard, /session/<id>", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  try {
    const git = nodeGitRunner()
    const config = join(dir, 'config')
    makeCertificate(join(config, 'openagent-address'), 'experiment.tail928322.ts.net')
    // The session a ping of suleimansh-agent on suleimansh/test-project#59 started: its log in its own folder, its clone beside it.
    const session = join(config, 'openagent-sessions', '2026-12-13T08-00-00-000Z')
    const clone = join(session, 'test-project')
    mkdirSync(join(session, '.openagent'), { recursive: true })
    mkdirSync(clone)
    await git(['init', '-q', '-b', 'agent-fix'], clone)
    await git(['config', 'user.email', 't@t'], clone)
    await git(['config', 'user.name', 't'], clone)
    await git(['commit', '-q', '--allow-empty', '-m', 'init'], clone)
    const diary = join(session, '.openagent', '2026-12-13T08-00-00-000Z.jsonl')
    writeFileSync(diary.replace(/\.jsonl$/, '.json'), JSON.stringify({ id: '2026-12-13T08-00-00-000Z', driver: 'claude-code', model: 'claude-opus-5-5', effort: 'high' }))
    writeFileSync(diary, `${JSON.stringify({ kind: 'start', by: { openagent: 'scheduler', row: 'reply', for: 'suleimansh' } })}\n`)
    const asked: string[][] = []
    const created: string[][] = []
    const gh: GhRunner = onIssues(async args => {
      if (args[1] === 'list') return '[]'
      if (args[1] === 'create') return (created.push(args), 'https://github.com/suleimansh/test-project/pull/60\n')
      return (asked.push(args), JSON.stringify({ id: 99, url: 'https://github.com/suleimansh/test-project/issues/59#issuecomment-99' }))
    })
    const env = { XDG_CONFIG_HOME: config, GH_CONFIG_DIR: join(config, 'openagent-github', 'suleimansh-agent'), AGENT_DIARY: diary }
    const first = `<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> (opus-5-5, high effort) · [@suleimansh's session](https://experiment.tail928322.ts.net/session/2026-12-13T08-00-00-000Z)`
    assert.deepEqual((await run(clone, ['header'], { gh, env })).out, { header: first }, 'what it posts any other way opens with the same')
    const commented = await run(clone, ['comment', '59', '--body', 'Done'], { gh, env })
    assert.equal(commented.code, 0, commented.err)
    assert.equal(asked[0]![3], `body=${first}\n\nDone\n\n<!-- openagent -->`)
    const opened = await run(clone, ['open', '--title=Fix it', '--body=Closes #59'], { gh, env })
    assert.equal(opened.code, 0, opened.err)
    assert.equal(created[0]!.at(-1), `${first}\n\nCloses #59`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("header: what a comment opens with, for what an agent posts any other way, the session named the same: an automation's is an agent session (#3052)", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'github-cli-')))
  try {
    const project = join(dir, 'vike')
    const config = join(dir, 'config')
    const logs = join(project, '.branches', 'agent-r9', '.openagent')
    // A clone outside the project, as the agent opens an issue on another repository from.
    const clone = join(dir, 'clone')
    for (const repo of [project, dirname(logs), clone]) (mkdirSync(repo, { recursive: true }), await nodeGitRunner()(['init', '-q', '-b', 'main'], repo))
    mkdirSync(logs)
    makeCertificate(join(config, 'openagent-address'), 'experiment.tail928322.ts.net')
    writeFileSync(join(logs, 'r9.json'), JSON.stringify({ id: 'r9', driver: 'claude-code', model: 'claude-opus-5-6', effort: 'high' }))
    writeFileSync(join(logs, 'r9.jsonl'), `${JSON.stringify({ kind: 'start', by: { openagent: 'scheduler', row: 'work-queue' } })}\n`)
    const asked: string[][] = []
    const gh: GhRunner = onIssues(async args => (asked.push(args), JSON.stringify({ id: 99, url: 'https://github.com/o/r/issues/7#issuecomment-99' })))
    const env = { XDG_CONFIG_HOME: config, GH_CONFIG_DIR: join(config, 'openagent-github', 'octo'), AGENT_DIARY: join(logs, 'r9.jsonl') }
    const header = `<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> (opus-5-6, high effort) · [Agent session](https://experiment.tail928322.ts.net/vike/r9)`
    for (const cwd of [project, clone]) assert.deepEqual((await run(cwd, ['header'], { gh, env })).out, { header }, cwd)
    assert.deepEqual(asked, [], 'GitHub is asked nothing')
    await run(project, ['comment', '7', '--body', 'Done'], { gh, env })
    assert.equal(asked[0]![3], `body=${header}\n\nDone\n\n<!-- openagent -->`)
    assert.equal((await run(project, ['header', '7'], { gh, env })).code, 2, 'it takes nothing')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('comment on an issue of a repository with Discussions disabled: GitHub answers 410 for the discussion, and the comment goes on the issue', async () => {
  const asked: string[][] = []
  const gh: GhRunner = async args => {
    asked.push(args)
    if (args[1] === 'repos/{owner}/{repo}/discussions/24') throw new Error('gh: Discussions are disabled for this repo (HTTP 410)')
    return JSON.stringify({ id: 5, url: 'https://github.com/o/r/issues/24#issuecomment-5' })
  }
  const posted = await run('/r', ['comment', '24', '--body', 'On it'], { gh, env: {} })
  assert.deepEqual(posted.out, { ok: true, id: 5, url: 'https://github.com/o/r/issues/24#issuecomment-5' })
  assert.equal(asked.at(-1)![1], 'repos/{owner}/{repo}/issues/24/comments')
})

test("comment --reply-to: a reply in a line comment's thread, the line comment named by its id or the address a woken agent is told; anything else is a usage error", async () => {
  const asked: string[][] = []
  const gh: GhRunner = onIssues(async args => {
    asked.push(args)
    return JSON.stringify({ id: 124, url: 'https://github.com/o/r/pull/7#discussion_r124' })
  })
  const posted = await run('/r', ['comment', '7', '--reply-to', 'https://github.com/o/r/pull/7#discussion_r123', '--body', 'A better type does not help here: the map may miss it.'], { gh, env: {} })
  assert.equal(posted.code, 0)
  assert.deepEqual(posted.out, { ok: true, id: 124, url: 'https://github.com/o/r/pull/7#discussion_r124' })
  assert.deepEqual(asked[0]!.slice(0, 4), ['api', 'repos/{owner}/{repo}/pulls/7/comments/123/replies', '-f', 'body=🤖 *automated*\n\nA better type does not help here: the map may miss it.\n\n<!-- openagent -->'], 'opened and marked as any comment')
  await run('/r', ['comment', '7', '--reply-to', '123', '--body', 'Done.'], { gh, env: {} })
  await run('/r', ['comment', '7', '--reply-to', 'https://github.com/o/r/pull/7/files#r123', '--body', 'Done.'], { gh, env: {} })
  assert.deepEqual(asked.slice(1).map(a => a[1]), ['repos/{owner}/{repo}/pulls/7/comments/123/replies', 'repos/{owner}/{repo}/pulls/7/comments/123/replies'])

  for (const wrong of ['abc', '0', 'https://github.com/o/r/pull/7#issuecomment-9', 'https://example.com/o/r/pull/7#discussion_r1', 'https://github.com/o/r/discussions/7#discussioncomment-x']) {
    assert.equal((await run('/r', ['comment', '7', '--reply-to', wrong, '--body', 'x'], { gh })).code, 2, wrong)
  }
  assert.equal(asked.length, 3, 'a usage error asks GitHub nothing')
})

/** `gh` where no number is a discussion's: GitHub's discussions answer 404 for an issue's or a pull request's number, which they share. */
const onIssues = (gh: GhRunner): GhRunner => async (args, ...rest) => {
  if (/^repos\/\{owner\}\/\{repo\}\/discussions\/\d+$/.test(args[1] ?? '')) throw new Error('gh: Not Found (HTTP 404)')
  return gh(args, ...rest)
}

test("comment on a discussion, by its number: a comment there, or with --reply-to a comment of it or a reply under one, a reply in that comment's thread, GitHub having one level of them; a discussion's comment is no line comment, a line comment no discussion's (#2631)", async () => {
  const asked: string[][] = []
  const url = 'https://github.com/o/r/discussions/3869'
  const gh: GhRunner = async args => {
    asked.push(args)
    if (args[1] === 'repos/{owner}/{repo}/discussions/3869') return 'D_3869\n'
    if (args[1] === 'repos/{owner}/{repo}/discussions/7') throw new Error('gh: Not Found (HTTP 404)')
    if (args[2] === 'repos/{owner}/{repo}/discussions/3869/comments?per_page=100') return [{ id: 1, node_id: 'DC_1', parent_id: null }, { id: 3, node_id: 'DC_3', parent_id: 1 }].map(c => JSON.stringify(c)).join('\n')
    if (args[1] === 'graphql') return JSON.stringify({ id: 9, url: `${url}#discussioncomment-9` })
    throw new Error(`unexpected ${args.join(' ')}`)
  }
  const posted = await run('/r', ['comment', '3869', '--body', 'Here is how.'], { gh, env: {} })
  assert.deepEqual(posted.out, { ok: true, id: 9, url: `${url}#discussioncomment-9` })
  const mutation = asked.at(-1)!
  assert.match(mutation[3]!, /^query=mutation\(\$discussion: ID!, \$body: String!, \$replyTo: ID\) \{ addDiscussionComment\(input: \{ discussionId: \$discussion, body: \$body, replyToId: \$replyTo \}\)/)
  assert.deepEqual(mutation.slice(4, 8), ['-f', 'discussion=D_3869', '-f', 'body=🤖 *automated*\n\nHere is how.\n\n<!-- openagent -->'], 'opened and marked as any comment')
  assert.ok(!mutation.some(a => a.startsWith('replyTo=')), 'no --reply-to: a comment of the discussion')

  // The call was a reply under comment 1: the answer goes in comment 1's thread, the one level GitHub has.
  for (const said of [`${url}#discussioncomment-3`, 'https://github.com/orgs/o/discussions/3869#discussioncomment-3', '3', `${url}#discussioncomment-1`]) {
    asked.length = 0
    assert.equal((await run('/r', ['comment', '3869', '--reply-to', said, '--body', 'Done.'], { gh, env: {} })).code, 0, said)
    assert.ok(asked.at(-1)!.includes('replyTo=DC_1'), said)
  }
  assert.equal((await run('/r', ['comment', '3869', '--reply-to', `${url}#discussioncomment-42`, '--body', 'x'], { gh, env: {} })).code, 1, 'no such comment there')
  assert.equal((await run('/r', ['comment', '7', '--reply-to', `${url}#discussioncomment-3`, '--body', 'x'], { gh, env: {} })).code, 1, 'a discussion comment, and #7 no discussion')
  asked.length = 0
  await run('/r', ['comment', '7', '--reply-to', 'https://github.com/o/r/pull/7#discussion_r123', '--body', 'x'], { gh: async args => (asked.push(args), JSON.stringify({ id: 1, url: 'u' })), env: {} })
  assert.deepEqual(asked.map(a => a[1]), ['repos/{owner}/{repo}/pulls/7/comments/123/replies'], 'a line comment: no discussion is asked for')
})

test("a comment's first line: Codex's logo, light and dark, with its model as Codex names it; the model alone with no effort on the record; the 🤖 line for a coding agent with no logo, a record that cannot be read, or no log at all", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'comment-byline-'))
  try {
    const record = async (id: string, card: Record<string, unknown>) => (await writeFile(join(dir, `${id}.json`), JSON.stringify({ id, ...card })), join(dir, `${id}.jsonl`))
    assert.equal(bylineOf(await writerOf(await record('c', { driver: 'codex', model: 'gpt-5.6-terra', effort: 'medium' }))), `<picture><source media="(prefers-color-scheme: dark)" srcset="${ASSETS_URL}/codex-dark.svg"><img src="${ASSETS_URL}/codex-light.svg" width="16" height="16" align="top" alt="Codex"></picture> (gpt-5.6-terra, medium effort)`)
    assert.match(bylineOf(await writerOf(await record('n', { driver: 'claude-code', model: 'claude-opus-5-5' }))), /alt="Claude Code"> \(opus-5-5\)$/)
    assert.equal(bylineOf(await writerOf(await record('o', { driver: 'other-agent', model: 'x' }))), '🤖 *automated*')
    assert.equal(bylineOf(await writerOf(join(dir, 'missing.jsonl'))), '🤖 *automated*')
    assert.equal(bylineOf(await writerOf(undefined)), '🤖 *automated*')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a comment's text, as an agent wrote it: without the first line and the mark the command adds; any other comment whole", () => {
  const posted = commentArgs(7, '4 + 4 = 8.\n\nAsk me more.', bylineOf(undefined, { session: 'https://x/r/w' })).find(arg => arg.startsWith('body='))!.slice('body='.length)
  assert.equal(commentText(posted), '4 + 4 = 8.\n\nAsk me more.')
  assert.equal(commentText('  Looks good.\n\n🤖 Generated with Claude Code\n'), 'Looks good.\n\n🤖 Generated with Claude Code')
})

test("who started the run that writes, as its log's first prompt says: an automation by its row, a person by their username, whoever's words the scheduler started it for, or a person; nothing for no log", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'started-by-'))
  try {
    const log = async (id: string, ...lines: object[]) => (await writeFile(join(dir, `${id}.jsonl`), lines.map(line => JSON.stringify(line)).join('\n') + '\n'), join(dir, `${id}.jsonl`))
    const title = { kind: 'title', text: 'A name', at: '2026-12-07T00:00:00.000Z' }
    assert.deepEqual(await startedIn(await log('a', title, { kind: 'start', prompt: '/work-queue', by: { openagent: 'scheduler', row: 'work-queue' } }, { kind: 'start', prompt: 'more', by: { login: 'rom' } })), { automation: 'work-queue' })
    assert.deepEqual(await startedIn(await log('t', { kind: 'start', prompt: 'fix it', by: { login: 'rom', name: 'Rom' } })), { person: true, login: 'rom' })
    assert.deepEqual(await startedIn(await log('p', { kind: 'start', prompt: 'fix it' })), { person: true })
    assert.equal(await startedIn(await log('n', title)), undefined)
    assert.equal(await startedIn(join(dir, 'missing.jsonl')), undefined)
    await writeFile(join(dir, 'w.json'), JSON.stringify({ id: 'w', driver: 'claude-code', model: 'claude-opus-5-5' }))
    assert.deepEqual(await writerOf(await log('w', { kind: 'start', prompt: '/reply', by: { openagent: 'scheduler', row: 'reply', for: 'rom' } })), { driver: 'claude-code', model: 'claude-opus-5-5', effort: undefined, run: 'w', started: { person: true, login: 'rom', scheduled: true } })
    assert.equal(bylineOf(await writerOf(join(dir, 'w.jsonl')), { session: 'https://x/r/w' }).split(' · ').at(-1), "[@rom's session](https://x/r/w)", 'the session its caller started from GitHub is theirs')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('every logo a comment shows is served, as an image', { skip: process.env['OPENAGENT_NETWORK_TESTS'] !== '1' && 'reaches jsDelivr: OPENAGENT_NETWORK_TESTS=1' }, async () => {
  for (const logo of ['claude.svg', 'codex-dark.svg', 'codex-light.svg']) {
    const answer = await fetch(`${ASSETS_URL}/${logo}`)
    assert.equal(answer.status, 200, logo)
    assert.equal(answer.headers.get('content-type')?.split(';')[0], 'image/svg+xml', logo)
  }
})
