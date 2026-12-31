import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_PREVIEW_CHARS, MAX_PREVIEW_LINES } from '@openagt/ui/checkout-file'
import { listFiles } from './list.js'
import { readFileContent } from './read.js'

const scratch = () => mkdtemp(join(tmpdir(), 'file-read-'))

test('readFileContent returns the file, without its trailing newline as a blank line', async () => {
  const dir = await scratch()
  await writeFile(join(dir, 'a.ts'), 'const a = 1\nconst b = 2\n')
  const content = await readFileContent(dir, 'a.ts')
  assert.deepEqual(content, { path: 'a.ts', text: 'const a = 1\nconst b = 2', truncated: false, binary: false })
})

test('readFileContent leaves out the mark some Windows programs start a file with: a page’s first heading is one', async () => {
  const dir = await scratch()
  await writeFile(join(dir, 'README.md'), '\uFEFF# Shop\n')
  assert.equal((await readFileContent(dir, 'README.md'))?.text, '# Shop')
})

test('readFileContent cuts a long file and says so', async () => {
  const dir = await scratch()
  await writeFile(join(dir, 'big.ts'), Array.from({ length: MAX_PREVIEW_LINES + 50 }, (_, i) => `line ${i}`).join('\n'))
  const content = await readFileContent(dir, 'big.ts')
  assert.ok(content)
  assert.equal(content.truncated, true)
  assert.equal(content.text.split('\n').length, MAX_PREVIEW_LINES)
})

test('readFileContent reports a binary file rather than rendering bytes', async () => {
  const dir = await scratch()
  await writeFile(join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x00, 0x01]))
  await writeFile(join(dir, 'data.bin'), Buffer.from([0x89, 0x50, 0x00, 0x01]))
  const content = await readFileContent(dir, 'data.bin')
  assert.deepEqual(content, { path: 'data.bin', text: '', truncated: false, binary: true })
})

test('readFileContent yields an empty body for an empty file, not null', async () => {
  const dir = await scratch()
  await writeFile(join(dir, 'empty.ts'), '')
  const content = await readFileContent(dir, 'empty.ts')
  assert.deepEqual(content, { path: 'empty.ts', text: '', truncated: false, binary: false })
})

test('readFileContent refuses a traversing path', async () => {
  const dir = await scratch()
  await writeFile(join(dir, 'a.ts'), 'x')
  assert.equal(await readFileContent(dir, '../../etc/passwd'), null)
  assert.equal(await readFileContent(dir, '/etc/passwd'), null)
  assert.equal(await readFileContent(dir, '.git/config'), null)
})

test('readFileContent refuses a symlink that points out of the checkout', async () => {
  // The string guard passes here: the path is plain and repo-relative. Only resolving it catches
  // this, which is why the confined read re-checks after resolve.
  const dir = await scratch()
  const outside = await scratch()
  await writeFile(join(outside, 'secret.txt'), 'token')
  await mkdir(join(dir, 'src'))
  await symlink(join(outside, 'secret.txt'), join(dir, 'src', 'link.txt'))
  // Where it points is what the repository holds, and is said; what is there is not read.
  assert.deepEqual(await readFileContent(dir, 'src/link.txt'), { path: 'src/link.txt', text: '', truncated: false, binary: false, link: join(outside, 'secret.txt') })
  // Nor is a link past a folder that is itself a link out of the checkout.
  await symlink(outside, join(dir, 'out'))
  await symlink('/etc/hosts', join(outside, 'inner'))
  assert.equal(await readFileContent(dir, 'out/inner'), null)
  assert.equal(await readFileContent(dir, 'out/secret.txt'), null)
})

test('a link to a folder says where it points, and so does one to nothing; one to a file of the checkout is that file', async () => {
  const dir = await scratch()
  await mkdir(join(dir, '.agents'))
  await writeFile(join(dir, 'AGENTS.md'), 'Rules')
  await symlink('.agents', join(dir, 'skills'))
  await symlink('nowhere', join(dir, 'broken'))
  await symlink('AGENTS.md', join(dir, 'CLAUDE.md'))
  assert.deepEqual(await readFileContent(dir, 'skills'), { path: 'skills', text: '', truncated: false, binary: false, link: '.agents' })
  assert.equal((await readFileContent(dir, 'broken'))?.link, 'nowhere')
  assert.deepEqual(await readFileContent(dir, 'CLAUDE.md'), { path: 'CLAUDE.md', text: 'Rules', truncated: false, binary: false })
})

test('a folder git has as one path, a repository of its own, is listed as one and says what it is', async () => {
  const dir = await scratch()
  execFileSync('git', ['init', '-q'], { cwd: dir })
  await mkdir(join(dir, 'cloned'))
  execFileSync('git', ['init', '-q'], { cwd: join(dir, 'cloned') })
  await writeFile(join(dir, 'cloned', 'a.txt'), 'a\n')
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'its own'], { cwd: join(dir, 'cloned') })
  await writeFile(join(dir, 'b.txt'), 'b\n')
  assert.deepEqual(await listFiles(dir), ['b.txt', 'cloned'])
  assert.deepEqual(await readFileContent(dir, 'cloned'), { path: 'cloned', text: '', truncated: false, binary: false, repository: true })
})

test('readFileContent is null for a file that is not there', async () => {
  const dir = await scratch()
  assert.equal(await readFileContent(dir, 'nope.ts'), null)
})

test('readFileContent cuts a file of one very long line, as a minified bundle is, and says so', async () => {
  const dir = await scratch()
  await writeFile(join(dir, 'bundle.js'), 'x'.repeat(MAX_PREVIEW_CHARS + 10))
  const content = await readFileContent(dir, 'bundle.js')
  assert.ok(content)
  assert.equal(content.truncated, true)
  assert.equal(content.text.length, MAX_PREVIEW_CHARS)
})

test('an image file is read as its picture; an SVG as its picture and its text', async () => {
  const dir = await scratch()
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
  await writeFile(join(dir, 'logo.png'), png)
  await writeFile(join(dir, 'mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n')
  assert.deepEqual(await readFileContent(dir, 'logo.png'), { path: 'logo.png', text: '', truncated: false, binary: true, image: `data:image/png;base64,${png.toString('base64')}` })
  const svg = await readFileContent(dir, 'mark.svg')
  assert.equal(svg?.text, '<svg xmlns="http://www.w3.org/2000/svg"/>')
  assert.equal(svg?.image, `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>\n').toString('base64')}`)
})
