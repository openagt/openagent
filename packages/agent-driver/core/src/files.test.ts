import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { FILE_MAX_BYTES } from './file-bounds.js'
import { fileNameOf, filesDir, filesPart, hasFile, isFileName, keepFile, keptFilePath, keptName, refusedFiles } from './files.js'
import { promptSent, startEvent } from './session-support.js'

// The file store: the files of any kind a person's messages go with, kept on this computer outside
// any checkout, readable by that user only, under their content's hash and their own name.

async function home(): Promise<{ env: NodeJS.ProcessEnv; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'agent-driver-files-'))
  return { env: { HOME: dir }, dir }
}

const HASH = 'a'.repeat(64)

test('a file is kept once under its hash and its own name, in a folder of the user’s, readable by them alone', async () => {
  const { env, dir } = await home()
  try {
    assert.equal(filesDir(env), join(dir, '.openagent-files'))
    const bytes = Buffer.from('%PDF-1.7 a spec')
    const kept = await keepFile('spec.pdf', Readable.from([bytes]), env)
    assert.ok(kept.ok)
    assert.match(kept.name, /^[0-9a-f]{64}\/spec\.pdf$/)
    assert.equal(fileNameOf(kept.name), 'spec.pdf')
    assert.equal(keptFilePath(kept.name, env), join(filesDir(env), ...kept.name.split('/')))
    assert.deepEqual(await readFile(keptFilePath(kept.name, env)), bytes)
    assert.equal((await stat(filesDir(env))).mode & 0o777, 0o700)
    assert.equal((await stat(keptFilePath(kept.name, env))).mode & 0o777, 0o600)
    assert.ok(await hasFile(kept.name, env))
    // The same file again is the same name, and no second copy, nor a file left half written.
    assert.deepEqual(await keepFile('spec.pdf', Readable.from([bytes]), env), kept)
    assert.deepEqual(await readdir(filesDir(env)), [kept.name.split('/')[0]])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('an empty file and one past the bound are not kept, and leave nothing behind', async () => {
  const { env, dir } = await home()
  try {
    assert.deepEqual(await keepFile('none.txt', Readable.from([]), env), { ok: false, error: 'The file is empty' })
    const chunk = Buffer.alloc(1024 * 1024)
    const past = Readable.from((function* () {
      for (let i = 0; i <= FILE_MAX_BYTES / chunk.length; i++) yield chunk
    })())
    assert.deepEqual(await keepFile('big.zip', past, env), { ok: false, error: 'The file is larger than 100 MB' })
    assert.deepEqual(await readdir(filesDir(env)), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a file is named by its last part, with nothing a path or a terminal reads; nothing else is a file’s name', () => {
  assert.equal(keptName('../../etc/passwd'), 'passwd')
  assert.equal(keptName('C:\\Users\\me\\notes.txt'), 'notes.txt')
  assert.equal(keptName('re\u001b[31mport.pdf'), 're[31mport.pdf')
  assert.equal(keptName('..'), 'file')
  assert.equal(keptName('  '), 'file')
  // A disk takes 255 bytes for a name, and a Japanese letter is three of them: cut to what fits, the ending kept.
  for (const [long, bytes] of [['報'.repeat(100), 199], ['a'.repeat(225), 200]] as const) {
    const cut = keptName(`${long}.pdf`)
    assert.ok(cut.endsWith('.pdf') && long.startsWith(cut.slice(0, -4)), cut)
    assert.equal(Buffer.byteLength(cut), bytes)
  }
  assert.ok(isFileName(`${HASH}/report.pdf`))
  for (const name of [`${HASH}/..`, `${HASH}/.`, `${HASH}/a/b`, `${HASH}/`, `${HASH}.png`, 'report.pdf', `${'g'.repeat(64)}/a`, `${HASH}/a\nb`, 42]) assert.equal(isFileName(name), false, String(name))
  assert.throws(() => keptFilePath(`${HASH}/../x`))
})

test('the files a message names are refused, in words, when they are no file’s names or are no longer here', async () => {
  const { env, dir } = await home()
  try {
    const kept = await keepFile('a.zip', Readable.from([Buffer.from('PK')]), env)
    assert.ok(kept.ok)
    assert.equal(await refusedFiles(undefined, env), undefined)
    assert.equal(await refusedFiles([kept.name], env), undefined)
    assert.equal(await refusedFiles(['/etc/passwd'], env), 'Files are named by the names the dashboard kept them under.')
    assert.equal(await refusedFiles([`${HASH}/gone.pdf`], env), 'A file is no longer on this computer. Take it out and add it again.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the agent is told where each file is, after the prompt and before what the caller attached; the start event names them apart', async () => {
  const { env, dir } = await home()
  const before = process.env['HOME']
  const xdg = process.env['XDG_CONFIG_HOME']
  process.env['HOME'] = dir
  delete process.env['XDG_CONFIG_HOME']
  try {
    const files = [`${HASH}/spec.pdf`, `${HASH}/logs.zip`]
    assert.equal(filesPart([], env), undefined)
    const part = filesPart(files, env)!
    assert.match(part, /^The files this message goes with, kept on this computer outside your working folder/)
    assert.ok(part.includes(`\n- ${join(dir, '.openagent-files', HASH, 'spec.pdf')}\n- ${join(dir, '.openagent-files', HASH, 'logs.zip')}`))
    assert.equal(promptSent('Read these', { files, attached: [{ text: 'Context' }], added: 'Commit it.' }), `Read these\n\n${part}\n\nContext\n\nCommit it.`)
    assert.equal(promptSent('Read it', {}), 'Read it')
    assert.equal(promptSent('', { files, added: 'Commit it.' }), `${part}\n\nCommit it.`, 'files alone: no empty line where the words would be')
    assert.deepEqual(startEvent('Read these', { files }), { type: 'start', prompt: 'Read these', files })
  } finally {
    if (before === undefined) delete process.env['HOME']
    else process.env['HOME'] = before
    if (xdg !== undefined) process.env['XDG_CONFIG_HOME'] = xdg
    await rm(dir, { recursive: true, force: true })
  }
})
