import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import type { GhRunner } from '@openagt/github'
import { CALLER_ENV } from '@openagt/team'
import { dataScopeAt, dataDir } from '@openagt/local-data'
import { boardsByHand, noteByHand } from './byhand.js'
import { runCli, type CliDeps } from './cli.js'
import { writeComments } from './comments.js'
import { sessionPuts } from './puts.js'

const git = nodeGitRunner()
const FOLDER = '2026-12-11_checkout-page'

async function repo() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-cli-')))
  await git(['init', '-q', '-b', 'main'], root)
  await git(['config', 'user.email', 's@s'], root)
  await git(['config', 'user.name', 'Sam Person'], root)
  await writeFile(join(root, 'README.md'), '# r\n')
  await git(['add', '-A'], root)
  await git(['commit', '-q', '-m', 'init'], root)
  return { root, cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10 }) }
}

/** git, with the person's own name in their global settings: Sam Person. */
const withPerson: typeof git = (args, cwd) => (args.join(' ') === 'config --global user.name' ? Promise.resolve('Sam Person\n') : git(args, cwd))

async function run(cwd: string, argv: string[], stdin = '', env: NodeJS.ProcessEnv = {}, deps: Omit<CliDeps, 'git'> = {}) {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(argv, { cwd, env, stdin: async () => stdin, stdout: line => out.push(line), stderr: line => err.push(line) }, { git: withPerson, ...deps })
  return { code, json: out.length ? JSON.parse(out.join('\n')) : undefined, stderr: err.join('\n') }
}

const DESIGN = { title: 'Checkout page', boards: [{ file: 'a.html', title: 'A · One column' }, { file: 'b.html', title: 'B · Side summary' }] }

test("put writes a design into the project's data, not the repository: design.json completed with who asked, the session and when, and each board whole", async () => {
  const { root, cleanup } = await repo()
  try {
    const put = await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN), { OPENAGENT_SESSION_ID: 'session-1' })
    assert.equal(put.code, 0, put.stderr)
    const data = join(await dataDir(await dataScopeAt(root)), 'designs', FOLDER)
    const written = JSON.parse(await readFile(join(data, 'design.json'), 'utf8'))
    assert.ok(!existsSync(join(root, 'designs')), 'nothing in the repository')
    assert.equal(written.asked, 'Sam Person', "the person's own name in git, on a computer of one person")
    assert.equal(written.session, 'session-1')
    assert.equal(written.status, 'open')
    assert.match(written.made, /^\d{4}-\d{2}-\d{2}T/)
    assert.equal((await run(root, ['put', `${FOLDER}/a.html`], '<h1>A</h1>')).code, 0)
    assert.equal(await readFile(join(data, 'a.html'), 'utf8'), '<h1>A</h1>')

    const shown = await run(root, ['show', FOLDER])
    assert.equal(shown.json.design.title, 'Checkout page')
    assert.deepEqual(Object.keys(shown.json.written), ['a.html'], 'the boards written so far')
    assert.deepEqual((await run(root, ['list'])).json.map((design: { folder: string }) => design.folder), [FOLDER])

    // Picked by the person; the agent puts its design.json again, saying nothing of where it stands.
    const picked = await run(root, ['pick', FOLDER, 'b'])
    assert.equal(picked.json.design.picked, 'b.html')
    const again = await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify({ ...DESIGN, title: 'Checkout page, again' }), { OPENAGENT_SESSION_ID: 'session-2', [CALLER_ENV]: JSON.stringify({ login: 'octo', owner: true, first: true, owners: ['octo'] }) })
    assert.equal(again.json.design.status, 'picked', 'the pick is kept')
    assert.equal(again.json.design.session, 'session-1', 'and so is the session that made it')
    assert.equal(again.json.design.made, written.made)
  } finally {
    await cleanup()
  }
})

test('put with nothing on its input is refused, and the board there is stays: the file it was to read was not there', async () => {
  const { root, cleanup } = await repo()
  try {
    await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN))
    await run(root, ['put', `${FOLDER}/a.html`], '<h1>A</h1>')
    const put = await run(root, ['put', `${FOLDER}/a.html`], '')
    assert.deepEqual([put.code, put.json.reason], [1, 'no-text'])
    assert.equal(await readFile(join(await dataDir(await dataScopeAt(root)), 'designs', FOLDER, 'a.html'), 'utf8'), '<h1>A</h1>')
  } finally {
    await cleanup()
  }
})

test("a session's puts are noted, each with its file and when, wherever its command line had them: its chat draws the design's card by them; a put refused, or by no session, is not", async () => {
  const { root, cleanup } = await repo()
  try {
    const before = Date.now()
    await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN), { OPENAGENT_SESSION_ID: 'session-1' })
    await run(root, ['put', `${FOLDER}/a.html`], '<h1>A</h1>', { OPENAGENT_SESSION_ID: 'session-1' })
    await run(root, ['put', `${FOLDER}/b.html`], '<h1>B</h1>', { OPENAGENT_SESSION_ID: 'session-2' })
    // By a person, at their own terminal; and one the command refused.
    await run(root, ['put', `${FOLDER}/a.html`], '<h1>A, by hand</h1>')
    assert.equal((await run(root, ['put', `${FOLDER}/design.json`], '{"title":"x"}', { OPENAGENT_SESSION_ID: 'session-1' })).code, 1)
    const data = await dataDir(await dataScopeAt(root))
    const puts = await sessionPuts(data, 'session-1')
    assert.deepEqual(puts.map(put => [put.folder, put.file]), [[FOLDER, 'design.json'], [FOLDER, 'a.html']])
    for (const put of puts) assert.ok(Date.parse(put.at) >= before && Date.parse(put.at) <= Date.now(), put.at)
    assert.deepEqual((await sessionPuts(data, 'session-2')).map(put => put.file), ['b.html'])
    assert.deepEqual(await sessionPuts(data, 'session-3'), [])
    assert.deepEqual(Object.keys((await run(root, ['show', FOLDER])).json.written), ['a.html', 'b.html'], 'the note is no board')
  } finally {
    await cleanup()
  }
})

test('who asked is the caller on a computer shared by a team', async () => {
  const { root, cleanup } = await repo()
  try {
    const put = await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN), { [CALLER_ENV]: JSON.stringify({ login: 'octo', owner: false, owners: ['boss'] }) })
    assert.equal(put.json.design.asked, 'octo')
  } finally {
    await cleanup()
  }
})

test('put, pick and show refuse what is no design, in words', async () => {
  const { root, cleanup } = await repo()
  try {
    const path = await run(root, ['put', 'checkout/a.html'], 'x')
    assert.equal(path.code, 1)
    assert.equal(path.json.reason, 'invalid-path')
    const wrong = await run(root, ['put', `${FOLDER}/design.json`], '{"title":"x"}')
    assert.equal(wrong.json.reason, 'invalid-design')
    assert.match(wrong.stderr, /boards/)
    assert.equal((await run(root, ['show', FOLDER])).json.reason, 'no-design')
    await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN))
    const pick = await run(root, ['pick', FOLDER, 'z'])
    assert.equal(pick.json.reason, 'invalid-design')
    assert.match(pick.stderr, /a\.html, b\.html/)
    assert.equal((await run(root, ['pick', FOLDER])).code, 2, 'a usage error')
  } finally {
    await cleanup()
  }
})

/** gh as GitHub answers it, each call kept: a pull request's body, and its edits, with the files each attaches. */
function fakeGh(body: string, failAttach = false) {
  const calls: { args: string[]; attached: string[] }[] = []
  const gh: GhRunner = async (args, cwd) => {
    const attached = args.flatMap((arg, at) => (args[at - 1] === '--attach' ? [arg] : []))
    // gh reads each file attached, from where it runs.
    for (const file of attached) assert.ok(existsSync(join(cwd, file.split('#')[0]!)), `${file} is there to upload`)
    calls.push({ args, attached })
    if (args[1] === 'view') return `${body}\n`
    if (failAttach && attached.length > 0) throw new Error('upload failed: 422')
    return 'https://github.com/o/r/pull/12\n'
  }
  return { gh: async () => gh, calls, bodies: () => calls.filter(call => call.args[1] === 'edit').map(call => call.args[call.args.indexOf('--body') + 1]!) }
}

test("built says so in the design, and in the pull request's body: a link to the design, and a picture of the board picked, attached through gh", async () => {
  const { root, cleanup } = await repo()
  try {
    await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN))
    await run(root, ['put', `${FOLDER}/b.html`], '<h1>B</h1>')
    await run(root, ['pick', FOLDER, 'B'])
    const github = fakeGh('Builds the checkout.')
    const drawn: string[] = []
    const picture = async (board: { file: string }) => (drawn.push(board.file), Buffer.from('png'))
    const env = { XDG_CONFIG_HOME: join(root, 'no-address') }
    const built = await run(root, ['built', FOLDER, 'https://github.com/o/r/pull/12'], '', env, { gh: github.gh, picture })
    assert.equal(built.code, 0, built.stderr)
    assert.equal(built.json.design.status, 'built')
    assert.deepEqual(built.json.request, { edited: true, picture: 'attached' })
    assert.deepEqual(drawn, ['b.html'])
    const [edit] = github.calls.filter(call => call.args[1] === 'edit')
    assert.deepEqual(edit!.attached, ['./b.png#B · Side summary'])
    const [body] = github.bodies()
    assert.match(body!, /^Builds the checkout\.\n\n<!-- openagent:design -->/, 'after what the body said')
    assert.match(body!, new RegExp(`\\*\\*Design:\\*\\* \\[Checkout page\\]\\(http://localhost:4200/designs-cli-[^/]+/designs/${FOLDER}\\) · picked B · Side summary`))
    assert.match(body!, /!\[B · Side summary\]\(\.\/b\.png\)/, 'the picture, by the file gh writes the address of')

    // Built again, its upload refused: the body keeps the link, in place of the part it had, and says the picture is missing.
    const again = fakeGh(`Builds the checkout.\n\n${body}`, true)
    const second = await run(root, ['built', FOLDER, 'https://github.com/o/r/pull/12'], '', env, { gh: again.gh, picture })
    assert.equal(second.json.request.picture, 'missing')
    assert.match(second.json.request.error, /upload failed/)
    const last = again.bodies().at(-1)!
    assert.equal(last.split('<!-- openagent:design -->').length, 2, 'one part, replaced')
    assert.match(last, /\[Checkout page\]\(http:/)
    assert.match(last, /The picture of B · Side summary is missing/)
  } finally {
    await cleanup()
  }
})

test("answer puts the agent's answer in a comment's thread, naming the boards it put since, and keeps the boards as it leaves them; comments shows what is owed", async () => {
  const { root, cleanup } = await repo()
  try {
    await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN))
    await run(root, ['put', `${FOLDER}/a.html`], '<h1>A</h1>')
    await run(root, ['put', `${FOLDER}/b.html`], '<h1>B</h1>')
    const data = await dataDir(await dataScopeAt(root))
    // Asked once both boards were put: the one put again after is the one the answer changed.
    await new Promise(resolve => setTimeout(resolve, 20))
    const made = new Date().toISOString()
    await new Promise(resolve => setTimeout(resolve, 20))
    await writeComments(data, FOLDER, [
      { id: 'c1', kind: 'ask', board: 'b.html', at: [0, 0], marks: [], by: { name: 'Ana' }, made, text: 'Bigger', kept: 'comments/c1/0', replies: [] },
      { id: 'c2', kind: 'note', board: 'a.html', at: [0, 0], marks: [], by: { name: 'Ana' }, made, text: 'For Bo', replies: [] },
    ])
    assert.deepEqual((await run(root, ['comments', FOLDER])).json.comments.map((each: { id: string; owed: boolean }) => [each.id, each.owed]), [
      ['c1', true],
      ['c2', false],
    ])
    await run(root, ['put', `${FOLDER}/b.html`], '<h1 style="font-size:4em">B</h1>')
    const answered = await run(root, ['answer', FOLDER, 'c1'], 'Made B bigger.\n', { OPENAGENT_SESSION_ID: 'session-1' })
    assert.equal(answered.code, 0, answered.stderr)
    assert.deepEqual(answered.json.comment.replies.map((reply: object) => ({ ...reply, at: undefined })), [{ by: { name: 'Agent', session: 'session-1' }, at: undefined, text: 'Made B bigger.', agent: true, changed: ['b.html'] }])
    assert.equal(await readFile(join(data, 'designs', FOLDER, 'comments/c1/0/after/b.html'), 'utf8'), '<h1 style="font-size:4em">B</h1>', 'what its Undo takes out')
    assert.equal((await run(root, ['comments', FOLDER])).json.comments[0].owed, false)
    assert.equal((await run(root, ['answer', FOLDER, 'c9'], 'x')).json.reason, 'no-comment')
    assert.equal((await run(root, ['answer', FOLDER, 'c1'], '  ')).json.reason, 'no-text')
    // The thread shows words plain: the marks of markdown are taken out.
    const marked = await run(root, ['answer', FOLDER, 'c1'], 'Made **B** bigger, with `font-size` and __more__ room.')
    assert.equal(marked.json.comment.replies.at(-1).text, 'Made B bigger, with font-size and more room.')
  } finally {
    await cleanup()
  }
})

test('look draws the boards as they were put, each at its size and in its state, a page board at the width asked', async () => {
  const { root, cleanup } = await repo()
  try {
    const design = { title: 'Pay', boards: [{ file: 'page.html', title: 'The page', page: true, w: 1280, h: 900 }, { file: 'phone.html', title: 'Phone', w: 390, h: 844 }], options: [{ id: 'a', board: 'page.html', state: 'tabs' }, { id: 'b', board: 'page.html', state: 'card' }] }
    await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(design))
    await run(root, ['put', `${FOLDER}/page.html`], '<!doctype html><html><head></head><body>page</body></html>')
    await run(root, ['pick', FOLDER, 'b'])
    const drawn: Array<{ html: string; size: { w: number; h: number } }> = []
    const look = async (html: string, size: { w: number; h: number }) => (drawn.push({ html, size }), Buffer.from('png'))
    const env = { TMPDIR: root }
    const looked = await run(root, ['look', FOLDER, '--width', '390'], '', env, { look })
    assert.equal(looked.code, 0, looked.stderr)
    assert.deepEqual(looked.json.drawn.map((each: { board: string; state?: string; error?: string }) => [each.board, each.state ?? each.error]), [
      ['page.html', 'card'],
      ['phone.html', 'not written yet'],
    ])
    assert.equal(await readFile(looked.json.drawn[0].picture, 'utf8'), 'png')
    assert.deepEqual(drawn[0]!.size, { w: 390, h: 900 })
    assert.match(drawn[0]!.html, /state: "card"/, 'in the state of the option picked')
    const one = await run(root, ['look', FOLDER, 'page', '--state', 'tabs'], '', env, { look })
    assert.equal(one.json.drawn.length, 1)
    assert.match(drawn[1]!.html, /state: "tabs"/)
    assert.deepEqual(drawn[1]!.size, { w: 1280, h: 900 })
    assert.equal((await run(root, ['look', FOLDER, 'z'], '', env, { look })).json.reason, 'no-board')
  } finally {
    await cleanup()
  }
})

test('a design with no board left, its page deleted by a person, is still read, so the agent can put it again', async () => {
  const { root, cleanup } = await repo()
  try {
    await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN))
    const data = await dataDir(await dataScopeAt(root))
    await writeFile(join(data, 'designs', FOLDER, 'design.json'), JSON.stringify({ ...DESIGN, boards: [] }))
    await noteByHand(data, FOLDER, 'design.json')
    const got = await run(root, ['get', FOLDER], '', { TMPDIR: root })
    assert.equal(got.code, 0, got.stderr)
    assert.deepEqual(got.json.boards, [])
    const named = await run(root, ['get', FOLDER, 'a'], '', { TMPDIR: root })
    assert.equal(named.stderr, `a is none of the boards of ${FOLDER}: it has none yet`)
    assert.equal((await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN))).code, 0)
  } finally {
    await cleanup()
  }
})

test('a board changed by hand is not put over from the copy the agent has: get gives it as it is now, and then it is put', async () => {
  const { root, cleanup } = await repo()
  try {
    await run(root, ['put', `${FOLDER}/design.json`], JSON.stringify(DESIGN))
    await run(root, ['put', `${FOLDER}/a.html`], '<h1>A</h1>')
    await run(root, ['put', `${FOLDER}/b.html`], '<h1>B</h1>')
    const data = await dataDir(await dataScopeAt(root))
    // A person changed A's words on the canvas.
    await writeFile(join(data, 'designs', FOLDER, 'a.html'), '<h1>A, by hand</h1>')
    await noteByHand(data, FOLDER, 'a.html')
    assert.deepEqual(await boardsByHand(data, FOLDER), ['a.html'])

    const over = await run(root, ['put', `${FOLDER}/a.html`], '<h1>A, again</h1>')
    assert.equal(over.code, 1)
    assert.equal(over.json.reason, 'changed-by-hand')
    assert.match(over.stderr, new RegExp(`designs get ${FOLDER} a\\.html`))
    assert.equal(await readFile(join(data, 'designs', FOLDER, 'a.html'), 'utf8'), '<h1>A, by hand</h1>', 'their change stays')
    assert.equal((await run(root, ['put', `${FOLDER}/b.html`], '<h1>B2</h1>')).code, 0, 'a board nobody changed is put as ever')

    const got = await run(root, ['get', FOLDER], '', { TMPDIR: root })
    assert.equal(got.code, 0, got.stderr)
    assert.deepEqual(got.json.boards.map((each: { board: string; byHand?: boolean }) => [each.board, each.byHand ?? false]), [
      ['a.html', true],
      ['b.html', false],
    ])
    assert.equal(await readFile(got.json.boards[0].file, 'utf8'), '<h1>A, by hand</h1>')
    assert.equal(await readFile(got.json.boards[1].file, 'utf8'), '<h1>B2</h1>')
    // Read as it is now, it is the agent's to put again.
    assert.deepEqual(await boardsByHand(data, FOLDER), [])
    assert.equal((await run(root, ['put', `${FOLDER}/a.html`], '<h1>A, by hand, and more</h1>')).code, 0)

    // One board named, by its file or its name; one the design has not is refused, as is a folder that is no design.
    await noteByHand(data, FOLDER, 'b.html')
    const one = await run(root, ['get', FOLDER, 'a'], '', { TMPDIR: root })
    assert.deepEqual(one.json.boards.map((each: { board: string }) => each.board), ['a.html'])
    assert.deepEqual(await boardsByHand(data, FOLDER), ['b.html'], 'a board not read stays on the list')
    assert.equal((await run(root, ['get', FOLDER, 'zz.html'], '', { TMPDIR: root })).json.reason, 'no-board')
    assert.equal((await run(root, ['get', '2026-01-01_none'], '', { TMPDIR: root })).json.reason, 'no-design')
  } finally {
    await cleanup()
  }
})
