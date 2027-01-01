import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { GitPlugin } from '@openagt/git/plugin'
import { PERSON_INFO } from '@openagt/ui/person-info'
import type { Plugins } from '@openagt/plugins'
import type { TeamCaller } from '@openagt/team'
import { rpcKind, type RpcComputerHost } from '@openagt/ui/rpc'
import { computerRpcHost } from '@openagt/ui/testing'
import { fakePlugins, memorySettings } from '@openagt/plugins/testing'
import { GhFailed, type Gh } from './gh.js'
import { GH_TOO_OLD, noWriteAccess } from './repository.js'
import { POSTING_ALREADY, reportBugServer, type Outcome, type Report } from './server.js'
import { FILE_MAX, PART_MAX } from './limits.js'
import { reportBugDir, stagedRoot } from './staging.js'

// Posting a report, against a `gh` that a test scripts: what it is run with, as which account, and
// what the page is told. Nothing reaches GitHub.

const HELP = 'Create an issue on GitHub.\n\n      --attach file   Attach an image or video file\n  -t, --title string'
const OLD_HELP = 'Create an issue on GitHub.\n\n  -t, --title string'
const ISSUE = 'https://github.com/openagt/openagent/issues/2791\n'

interface Created {
  as: string
  args: string[]
  /** The body file as `gh` read it, and the files beside it. */
  body: string
  files: string[]
}

/**
 * A server whose `gh` answers as `create` says, and the host its functions are handed: OpenAgent's
 * accounts are `logins`, `runs` the one sessions use (`mine` says otherwise for one caller), each able to
 * write to the repository unless `readers` names it. `created` holds each issue asked for, `asked`
 * each time GitHub was asked what an account may do.
 */
function serving({ logins = ['suleimansh-agent'], forSessions = logins[0], mine, help = HELP, readers = [], create = async () => ISSUE }: { logins?: string[]; forSessions?: string | undefined; mine?: (caller: TeamCaller) => { logins: string[]; forSessions?: string }; help?: string; readers?: string[]; create?: (made: Created) => Promise<string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'report-bug-server-'))
  const root = join(dir, 'staged')
  mkdirSync(root)
  const created: Created[] = []
  const helped: string[][] = []
  const asked: { as: string; args: string[] }[] = []
  // What the host gives `gh` to work as an account says which one, as an account's folder does.
  const envOf = (login: string) => ({ GH_CONFIG_DIR: `/accounts/${login}` })
  const gh: Gh = async (args, cwd, env) => {
    if (env === undefined) {
      helped.push(args)
      return help
    }
    const as = env['GH_CONFIG_DIR']!.replace('/accounts/', '')
    if (args[0] === 'api') {
      asked.push({ as, args })
      return readers.includes(as) ? 'false\n' : 'true\n'
    }
    const made = { as, args, body: readFileSync(join(cwd, args[args.indexOf('--body-file') + 1]!), 'utf8'), files: readdirSync(cwd).sort() }
    created.push(made)
    return create(made)
  }
  /** The accounts as the module that keeps them answers one caller: theirs, and the one their sessions use. */
  const accountsOf = (caller: TeamCaller | undefined): Plugins => {
    const theirs = caller && mine ? mine(caller) : { logins, forSessions }
    return fakePlugins<GitPlugin>({ git: { accounts: {
      hosts: async () => [{ host: 'github.com', logins: theirs.logins }],
      runAs: async (folder, login) => {
        assert.equal(folder, undefined, 'asked in no project')
        const as = login ?? theirs.forSessions
        return as !== undefined && theirs.logins.includes(as) ? { ok: true, login: as, env: envOf(as) } : { ok: false, error: 'OpenAgent has no GitHub account' }
      },
    } } })
  }
  const host = (given: Partial<RpcComputerHost> = {}): RpcComputerHost => computerRpcHost({ plugins: accountsOf(given.caller), ...given })
  let now = Date.parse('2026-12-20T12:00:00Z')
  const server = reportBugServer({ gh, root, version: () => '0.1.14', now: () => now })
  return { server, host, root, created, helped, asked, later: (ms: number) => (now += ms), done: () => rmSync(dir, { recursive: true, force: true }) }
}

const report = (post: string, more: Partial<Report> = {}): Report => ({ post, title: 'The Designs tab is empty', text: 'It says no design.', page: '/shop/designs', browser: 'Chrome 143 on macOS', window: '1280×800', ...more })
const PNG = Buffer.from('a picture').toString('base64')

/** Ask how the post went until it is no longer under way. */
async function ended({ server, host }: Pick<ReturnType<typeof serving>, 'server' | 'host'>, post: string): Promise<Outcome> {
  for (let tries = 0; tries < 200; tries++) {
    const outcome = await server.outcome(host(), { post })
    if (outcome.state !== 'posting') return outcome
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('the post never ended')
}

test('reading the account and how a post went only reads; beginning, staging and posting change something', () => {
  const { server, host, done } = serving()
  assert.deepEqual([server.account, server.outcome, server.begin, server.stage, server.post].map(rpcKind), ['read', 'read', 'act', 'act', 'act'])
  done()
})

test('a report is posted as an issue on openagt/openagent: its title, its body from a file, and every file staged attached, in order', async () => {
  const { server, host, root, created, done } = serving()
  try {
    const { post } = await server.begin(host(), {})
    assert.deepEqual(await server.stage(host(), { post, type: 'image/png', data: PNG }), { file: 'picture-1.png' })
    assert.deepEqual(await server.stage(host(), { post, type: 'video/webm', data: PNG }), { file: 'video-2.webm' })
    assert.deepEqual(await server.stage(host(), { post, type: 'image/png', data: PNG }), { file: 'picture-3.png' })
    assert.deepEqual(await server.post(host(), report(post, { alts: ['Area', '', 'Page #2\n'] })), { state: 'posting' })
    assert.deepEqual(await ended({ server, host }, post), { state: 'posted', url: 'https://github.com/openagt/openagent/issues/2791', number: 2791, as: 'suleimansh-agent' })
    assert.equal(created.length, 1)
    assert.deepEqual(created[0]!.args, ['issue', 'create', '--repo', 'openagt/openagent', '--title', 'The Designs tab is empty', '--body-file', 'body.md', '--attach', './picture-1.png#Area', '--attach', './video-2.webm', '--attach', './picture-3.png#Page  2'])
    assert.deepEqual(created[0]!.files, ['body.md', 'picture-1.png', 'picture-3.png', 'video-2.webm'])
    assert.equal(created[0]!.body, 'It says no design.\n\n<sub>Page `/shop/designs` · OpenAgent 0.1.14 · Chrome 143 on macOS · 1280×800</sub>\n')
    assert.deepEqual(readdirSync(root), [], 'the folder is gone once it is posted')
  } finally {
    done()
  }
})

test('a report goes out as the person’s own GitHub account when OpenAgent has it; else as the one sessions use, its text opening with who reported it', async () => {
  const settings = memorySettings()
  await settings.set(PERSON_INFO, { name: 'Suleiman Shahbari', login: 'SuleimanSh' })
  const own = serving({ logins: ['suleimansh-agent', 'suleimansh'], forSessions: 'suleimansh-agent' })
  const agents = serving({ logins: ['suleimansh-agent', 'other-agent'], forSessions: 'other-agent' })
  try {
    assert.deepEqual(await own.server.account(own.host({ settings }), {}), { login: 'suleimansh', version: '0.1.14' })
    const first = (await own.server.begin(own.host(), {})).post
    await own.server.post(own.host({ settings }), report(first))
    assert.equal((await ended(own, first)).state, 'posted')
    assert.equal(own.created[0]!.as, 'suleimansh')
    assert.ok(own.created[0]!.body.startsWith('It says no design.'), 'their own issue names nobody')

    assert.deepEqual(await agents.server.account(agents.host({ settings }), {}), { login: 'other-agent', reporter: { name: 'Suleiman Shahbari', login: 'SuleimanSh' }, version: '0.1.14' })
    const second = (await agents.server.begin(agents.host(), {})).post
    await agents.server.post(agents.host({ settings }), report(second))
    await ended(agents, second)
    assert.equal(agents.created[0]!.as, 'other-agent')
    assert.ok(agents.created[0]!.body.startsWith("_Reported by Suleiman Shahbari (@SuleimanSh), from OpenAgent's dashboard._\n\nIt says no design."))
    // Nothing known of the person: nobody is named.
    assert.deepEqual(await agents.server.account(agents.host(), {}), { login: 'other-agent', version: '0.1.14' })
  } finally {
    own.done()
    agents.done()
  }
})

test('on a computer shared by a team, a person posts as their own sign-in’s account among the ones they may use, else as the one their sessions use; with none, as nobody', async () => {
  const DANI: TeamCaller = { login: 'nitedani', name: 'Dani', owner: true, first: true, owners: ['nitedani'] }
  const SULEIMAN: TeamCaller = { login: 'suleimansh', owner: false, owners: ['nitedani'] }
  const ROM: TeamCaller = { login: 'brillout', owner: false, owners: ['nitedani'] }
  // What each may use, as the module that keeps the accounts says: theirs, and the shared ones.
  const mine = (caller: TeamCaller) => ({ nitedani: { logins: ['dani-bot', 'nitedani'], forSessions: 'dani-bot' }, suleimansh: { logins: ['suleiman-bot'], forSessions: 'suleiman-bot' } })[caller.login] ?? { logins: [] }
  const { server, host, created, done } = serving({ mine })
  try {
    assert.deepEqual(await server.account(host({ caller: DANI }), {}), { login: 'nitedani', version: '0.1.14' })
    assert.deepEqual(await server.account(host({ caller: SULEIMAN }), {}), { login: 'suleiman-bot', reporter: { login: 'suleimansh' }, version: '0.1.14' })
    assert.deepEqual(await server.account(host({ caller: ROM }), {}), { version: '0.1.14' }, 'no account of theirs, and none shared')
    const { post } = await server.begin(host({ caller: SULEIMAN }), {})
    await server.post(host({ caller: SULEIMAN }), report(post))
    assert.equal((await ended({ server, host }, post)).state, 'posted')
    assert.equal(created[0]!.as, 'suleiman-bot', 'gh runs with what the host gave for that account')
    assert.ok(created[0]!.body.startsWith("_Reported by @suleimansh, from OpenAgent's dashboard._"))
  } finally {
    done()
  }
})

test('with no GitHub account in OpenAgent, nothing is posted, and the page is told where one is added', async () => {
  const { server, host, root, created, done } = serving({ logins: [], forSessions: undefined })
  try {
    assert.deepEqual(await server.account(host(), {}), { version: '0.1.14' })
    const { post } = await server.begin(host(), {})
    await server.stage(host(), { post, type: 'image/png', data: PNG })
    assert.deepEqual(await server.post(host(), report(post)), { state: 'failed', error: 'OpenAgent has no GitHub account to post as: add one in Settings › Accounts.' })
    assert.deepEqual([created.length, readdirSync(root).length], [0, 0])
  } finally {
    done()
  }
})

test('a gh too old to attach files: the page is told to update it, and nothing is posted; a text alone still goes', async () => {
  const { server, host, created, helped, done } = serving({ help: OLD_HELP })
  try {
    assert.deepEqual(await server.account(host(), {}), { login: 'suleimansh-agent', cannotAttach: 'gh-too-old', version: '0.1.14' })
    assert.deepEqual(helped[0], ['issue', 'create', '--help'])
    const { post } = await server.begin(host(), {})
    await server.stage(host(), { post, type: 'image/png', data: PNG })
    assert.deepEqual(await server.post(host(), report(post)), { state: 'failed', error: GH_TOO_OLD, cannot: 'gh-too-old' })
    assert.match(GH_TOO_OLD, /too old to attach .* update gh/)
    assert.equal(created.length, 0)

    const text = (await server.begin(host(), {})).post
    await server.post(host(), report(text))
    assert.equal((await ended({ server, host }, text)).state, 'posted')
    assert.deepEqual(created[0]!.args.includes('--attach'), false)
  } finally {
    done()
  }
})

test('a gh that says so only once it is run is too old all the same', async () => {
  const { server, host, done } = serving({ create: async () => Promise.reject(new GhFailed('unknown flag: --attach\n\nUsage:  gh issue create [flags]', '')) })
  try {
    const { post } = await server.begin(host(), {})
    await server.stage(host(), { post, type: 'image/png', data: PNG })
    await server.post(host(), report(post))
    assert.deepEqual(await ended({ server, host }, post), { state: 'failed', error: GH_TOO_OLD, cannot: 'gh-too-old' })
  } finally {
    done()
  }
})

test('when only some attachments upload, the issue is made all the same: its address is answered with what did not go', async () => {
  const { server, host, root, done } = serving({ create: async () => Promise.reject(new GhFailed('failed to upload video-2.webm: file is too large', ISSUE)) })
  try {
    const { post } = await server.begin(host(), {})
    await server.stage(host(), { post, type: 'image/png', data: PNG })
    await server.stage(host(), { post, type: 'video/webm', data: PNG })
    await server.post(host(), report(post))
    assert.deepEqual(await ended({ server, host }, post), { state: 'posted', url: 'https://github.com/openagt/openagent/issues/2791', number: 2791, as: 'suleimansh-agent', missing: 'failed to upload video-2.webm: file is too large' })
    assert.deepEqual(readdirSync(root), [])
  } finally {
    done()
  }
})

test('a post that fails says why in gh’s words, with nothing left behind; one that printed no issue is no post', async () => {
  const failing = serving({ create: async () => Promise.reject(new GhFailed('HTTP 403: Resource not accessible by personal access token', '')) })
  const silent = serving({ create: async () => 'done\n' })
  try {
    const first = (await failing.server.begin(failing.host(), {})).post
    await failing.server.post(failing.host(), report(first))
    assert.deepEqual(await ended(failing, first), { state: 'failed', error: 'HTTP 403: Resource not accessible by personal access token' })
    assert.deepEqual(readdirSync(failing.root), [])
    const second = (await silent.server.begin(silent.host(), {})).post
    await silent.server.post(silent.host(), report(second))
    assert.deepEqual(await ended(silent, second), { state: 'failed', error: 'gh did not say which issue it made: done' })
  } finally {
    failing.done()
    silent.done()
  }
})

test('a second Post of a report is refused while the first one runs, and posts nothing; once it ended, it is answered how it ended', async () => {
  let release!: () => void
  const held = new Promise<void>(resolve => (release = resolve))
  const { server, host, created, done } = serving({ create: async () => (await held, ISSUE) })
  try {
    const { post } = await server.begin(host(), {})
    await server.stage(host(), { post, type: 'image/png', data: PNG })
    // Both asked at once: the second comes while the first still reads its account and its files.
    const [first, second] = await Promise.allSettled([server.post(host(), report(post)), server.post(host(), report(post))])
    assert.deepEqual(first, { status: 'fulfilled', value: { state: 'posting' } })
    assert.equal(second.status === 'rejected' && (second.reason as Error).message, POSTING_ALREADY)
    // And later, while `gh` uploads.
    await assert.rejects(server.post(host(), report(post)), { message: 'That report is being posted already.' })
    assert.deepEqual(await server.outcome(host(), { post }), { state: 'posting' }, 'the refusal leaves the first one as it is')
    release()
    assert.equal((await ended({ server, host }, post)).state, 'posted')
    assert.equal((await server.post(host(), report(post))).state, 'posted')
    assert.equal(created.length, 1)
    assert.deepEqual(await server.outcome(host(), { post: '00000000-0000-4000-8000-000000000000' }), { state: 'unknown' })
  } finally {
    done()
  }
})

test('a report that was refused stays refused: its files are gone, and a Post of it again is told the same', async () => {
  const { server, host, root, created, done } = serving()
  try {
    const { post } = await server.begin(host(), {})
    await server.stage(host(), { post, type: 'image/png', data: PNG })
    const refused = { state: 'failed', error: 'A report needs a title.' }
    assert.deepEqual(await server.post(host(), report(post, { title: '' })), refused)
    assert.deepEqual(readdirSync(root), [])
    assert.deepEqual(await server.post(host(), report(post)), refused, 'not posted without its picture')
    assert.deepEqual(await server.outcome(host(), { post }), refused)
    assert.equal(created.length, 0)
  } finally {
    done()
  }
})

test('the files of a report wait in the plugin’s own folder, the user’s alone, never in the shared temp folder', async () => {
  assert.equal(reportBugDir({ XDG_CONFIG_HOME: '/home/someone/.config' }), '/home/someone/.config/openagent-report-bug')
  assert.equal(reportBugDir({ HOME: '/home/someone' }), '/home/someone/.openagent-report-bug')
  assert.equal(stagedRoot({ HOME: '/home/someone' }), '/home/someone/.openagent-report-bug/staged')
  // Made by the first report, with the folders above it: nobody else reads them, nor the files.
  const home = mkdtempSync(join(tmpdir(), 'report-bug-own-'))
  const root = stagedRoot({ HOME: home })
  const server = reportBugServer({ gh: async () => HELP, root, version: () => '0.1.14', now: Date.now })
  try {
    const { post } = await server.begin(computerRpcHost(), {})
    const { file } = await server.stage(computerRpcHost(), { post, type: 'image/png', data: PNG })
    const mode = (path: string) => statSync(path).mode & 0o777
    assert.deepEqual([reportBugDir({ HOME: home }), root, join(root, post)].map(mode), [0o700, 0o700, 0o700])
    assert.equal(mode(join(root, post, file)), 0o600)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('a report needs a title, of at most 256 characters', async () => {
  const { server, host, created, done } = serving()
  try {
    const { post } = await server.begin(host(), {})
    assert.deepEqual(await server.post(host(), report(post, { title: '   ' })), { state: 'failed', error: 'A report needs a title.' })
    const long = (await server.begin(host(), {})).post
    assert.deepEqual(await server.post(host(), report(long, { title: 'x'.repeat(257) })), { state: 'failed', error: 'A title is at most 256 characters.' })
    assert.equal(created.length, 0)
  } finally {
    done()
  }
})

test('a file comes a part at a time; one larger than GitHub takes, of another kind, or of no report is refused', async () => {
  const { server, host, root, done } = serving()
  try {
    const { post } = await server.begin(host(), {})
    const part = Buffer.alloc(PART_MAX, 7).toString('base64')
    const { file } = await server.stage(host(), { post, type: 'video/mp4', data: part })
    assert.equal(file, 'video-1.mp4')
    assert.deepEqual(await server.stage(host(), { post, file, data: part }), { file })
    assert.deepEqual(await server.stage(host(), { post, file, data: part }), { file })
    assert.equal(readFileSync(join(root, post, file)).length, 3 * PART_MAX)
    assert.ok(4 * PART_MAX > FILE_MAX)
    await assert.rejects(server.stage(host(), { post, file, data: part }), /at most 10 MB each/)
    await assert.rejects(server.stage(host(), { post, data: Buffer.alloc(PART_MAX + 1).toString('base64'), type: 'image/png' }), /at most 3 MB/)
    await assert.rejects(server.stage(host(), { post, type: 'image/svg+xml', data: PNG }), /PNG pictures, and MP4 or WebM videos/)
    await assert.rejects(server.stage(host(), { post, file: '../../etc/passwd', data: PNG }), /not of this report/)
    await assert.rejects(server.stage(host(), { post: '../elsewhere', type: 'image/png', data: PNG }), /no report/)
    await assert.rejects(server.stage(host(), { post: '00000000-0000-4000-8000-000000000000', type: 'image/png', data: PNG }), /The upload was interrupted/)
    assert.ok((server.stage.maxInput ?? 0) > (PART_MAX * 4) / 3, 'a part fits a call')
    assert.ok((server.stage.maxInput ?? 0) < 6 * 1024 * 1024, 'and a call fits a request to the dashboard')
  } finally {
    done()
  }
})

test('a report whose Post never came is swept a day later, when the next one begins', async () => {
  const { server, host, root, later, done } = serving()
  try {
    const { post: left } = await server.begin(host(), {})
    await server.stage(host(), { post: left, type: 'image/png', data: PNG })
    later(60 * 60 * 1000)
    const old = new Date('2026-12-19T11:00:00Z')
    utimesSync(join(root, left), old, old)
    const { post: recent } = await server.begin(host(), {})
    assert.equal(existsSync(join(root, left)), false)
    later(60 * 60 * 1000)
    const { post: next } = await server.begin(host(), {})
    assert.deepEqual(readdirSync(root).sort(), [recent, next].sort())
  } finally {
    done()
  }
})

test('an account that cannot write to the repository attaches no file: the page is told before, a Post with files posts nothing, and a text alone still goes', async () => {
  const { server, host, created, asked, later, done } = serving({ logins: ['outsider'], readers: ['outsider'] })
  try {
    assert.deepEqual(await server.account(host(), {}), { login: 'outsider', cannotAttach: 'no-write-access', version: '0.1.14' })
    assert.deepEqual(asked, [{ as: 'outsider', args: ['api', 'repos/openagt/openagent', '--jq', '.permissions.push'] }])
    // What GitHub said is kept a while: the panel reads the account every minute.
    await server.account(host(), {})
    assert.equal(asked.length, 1)
    later(11 * 60 * 1000)
    await server.account(host(), {})
    assert.equal(asked.length, 2)

    const { post } = await server.begin(host(), {})
    await server.stage(host(), { post, type: 'image/png', data: PNG })
    assert.deepEqual(await server.post(host(), report(post)), { state: 'failed', error: noWriteAccess('outsider'), cannot: 'no-write-access' })
    assert.equal(noWriteAccess('outsider'), '@outsider cannot attach pictures or videos: GitHub requires write access to openagt/openagent. Remove them to post the text alone.')
    assert.equal(created.length, 0)

    const text = (await server.begin(host(), {})).post
    await server.post(host(), report(text))
    assert.equal((await ended({ server, host }, text)).state, 'posted')
  } finally {
    done()
  }
})

test('a gh that refuses the files for want of write access only once it is run says the same, and no issue is made', async () => {
  const { server, host, done } = serving({ create: async () => Promise.reject(new GhFailed('attaching files requires write access to the repository', '')) })
  try {
    const { post } = await server.begin(host(), {})
    await server.stage(host(), { post, type: 'image/png', data: PNG })
    await server.post(host(), report(post))
    assert.deepEqual(await ended({ server, host }, post), { state: 'failed', error: noWriteAccess('suleimansh-agent'), cannot: 'no-write-access' })
  } finally {
    done()
  }
})
