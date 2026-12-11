import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { CALLER_ENV } from '@openagt/hooks'
import { runCli } from './cli.js'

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

async function run(cwd: string, argv: string[], stdin = '', env: NodeJS.ProcessEnv = {}) {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(argv, { cwd, env, stdin: async () => stdin, stdout: line => out.push(line), stderr: line => err.push(line) }, withPerson)
  return { code, json: out.length ? JSON.parse(out.join('\n')) : undefined, stderr: err.join('\n') }
}

const DESIGN = { title: 'Checkout page', boards: [{ file: 'a.html', title: 'A · One column' }, { file: 'b.html', title: 'B · Side summary' }] }

test('put writes a design into the checkout: design.json completed with who asked, the session and when, and each board whole', async () => {
  const { root, cleanup } = await repo()
  try {
    const put = await run(join(root), ['put', `designs/${FOLDER}/design.json`], JSON.stringify(DESIGN), { AGENT_ID: 'run-1' })
    assert.equal(put.code, 0, put.stderr)
    const written = JSON.parse(await readFile(join(root, 'designs', FOLDER, 'design.json'), 'utf8'))
    assert.equal(written.asked, 'Sam Person', "the person's own name in git, on a machine of one person")
    assert.equal(written.session, 'run-1')
    assert.equal(written.status, 'open')
    assert.match(written.made, /^\d{4}-\d{2}-\d{2}T/)
    assert.equal((await run(root, ['put', `${FOLDER}/a.html`], '<h1>A</h1>')).code, 0)
    assert.equal(await readFile(join(root, 'designs', FOLDER, 'a.html'), 'utf8'), '<h1>A</h1>')

    const shown = await run(root, ['show', FOLDER])
    assert.equal(shown.json.design.title, 'Checkout page')
    assert.deepEqual(Object.keys(shown.json.written), ['a.html'], 'the boards written so far')
    assert.deepEqual((await run(root, ['list'])).json.map((design: { folder: string }) => design.folder), [FOLDER])

    // Picked by the person; the agent puts its design.json again, saying nothing of where it stands.
    const picked = await run(root, ['pick', FOLDER, 'b'])
    assert.equal(picked.json.design.picked, 'b.html')
    const again = await run(root, ['put', `designs/${FOLDER}/design.json`], JSON.stringify({ ...DESIGN, title: 'Checkout page, again' }), { AGENT_ID: 'run-2', [CALLER_ENV]: JSON.stringify({ login: 'octo', owner: true, teamOwner: 'octo' }) })
    assert.equal(again.json.design.status, 'picked', 'the pick is kept')
    assert.equal(again.json.design.session, 'run-1', 'and so is the session that made it')
    assert.equal(again.json.design.made, written.made)
    assert.equal((await run(root, ['built', FOLDER, 'https://github.com/o/r/pull/12'])).json.design.status, 'built')
  } finally {
    await cleanup()
  }
})

test('who asked is the caller on a machine shared by a team', async () => {
  const { root, cleanup } = await repo()
  try {
    const put = await run(root, ['put', `designs/${FOLDER}/design.json`], JSON.stringify(DESIGN), { [CALLER_ENV]: JSON.stringify({ login: 'octo', owner: false, teamOwner: 'boss' }) })
    assert.equal(put.json.design.asked, 'octo')
  } finally {
    await cleanup()
  }
})

test('put, pick and show refuse what is no design, in words', async () => {
  const { root, cleanup } = await repo()
  try {
    const path = await run(root, ['put', 'designs/checkout/a.html'], 'x')
    assert.equal(path.code, 1)
    assert.equal(path.json.reason, 'invalid-path')
    const wrong = await run(root, ['put', `designs/${FOLDER}/design.json`], '{"title":"x"}')
    assert.equal(wrong.json.reason, 'invalid-design')
    assert.match(wrong.stderr, /boards/)
    assert.equal((await run(root, ['show', FOLDER])).json.reason, 'no-design')
    await run(root, ['put', `designs/${FOLDER}/design.json`], JSON.stringify(DESIGN))
    const pick = await run(root, ['pick', FOLDER, 'z'])
    assert.equal(pick.json.reason, 'invalid-design')
    assert.match(pick.stderr, /a\.html, b\.html/)
    assert.equal((await run(root, ['pick', FOLDER])).code, 2, 'a usage error')
  } finally {
    await cleanup()
  }
})
