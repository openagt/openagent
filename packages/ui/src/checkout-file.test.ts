import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cutToPreview, readConfinedFile, safeRepoPath } from './checkout-file.js'
import { IMAGE_FILE_MAX_BYTES, imageDataUrl } from './image-file.js'

test('safeRepoPath rejects everything that is not a plain repo-relative path', () => {
  assert.equal(safeRepoPath('src/a.ts'), true)
  assert.equal(safeRepoPath('a.ts'), true)
  for (const bad of [
    '',
    '../outside.ts',
    'src/../../outside.ts',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    '--output=/tmp/pwned', // git would read a leading dash as a flag
    '.git/config',
    '.git\\config',
    '.GIT/config', // macOS and Windows are case-insensitive: this opens the same file
    'nested/.Git/config',
    'src//a.ts',
    'a\0b',
  ]) {
    assert.equal(safeRepoPath(bad), false, `expected ${JSON.stringify(bad)} to be rejected`)
  }
})

test('readConfinedFile reads a file whole, and one longer than anything shown of it only one byte past that', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'checkout-file-'))
  await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')
  await writeFile(join(dir, 'empty.txt'), '')
  await writeFile(join(dir, 'whole.png'), Buffer.alloc(IMAGE_FILE_MAX_BYTES, 1))
  await writeFile(join(dir, 'run.log'), Buffer.alloc(IMAGE_FILE_MAX_BYTES + 5_000_000, 'a line\n'))
  assert.equal((await readConfinedFile(dir, 'a.txt'))?.toString(), 'one\ntwo\n')
  assert.equal((await readConfinedFile(dir, 'empty.txt'))?.length, 0)
  assert.ok(imageDataUrl('whole.png', (await readConfinedFile(dir, 'whole.png'))!), 'the largest image sent is still read whole')
  const log = (await readConfinedFile(dir, 'run.log'))!
  assert.equal(log.length, IMAGE_FILE_MAX_BYTES + 1)
  assert.equal(cutToPreview(log.toString()).truncated, true)
  assert.equal(imageDataUrl('run.png', log), undefined, 'an image cut short is never sent as one')
})

test('readConfinedFile reads nothing outside the checkout, and nothing that is no file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'checkout-file-'))
  const outside = await mkdtemp(join(tmpdir(), 'checkout-out-'))
  await writeFile(join(outside, 'secret.txt'), 'token')
  await symlink(join(outside, 'secret.txt'), join(dir, 'link.txt'))
  await mkdir(join(dir, 'folder'))
  assert.equal(await readConfinedFile(dir, 'link.txt'), null)
  assert.equal(await readConfinedFile(dir, 'folder'), null)
  assert.equal(await readConfinedFile(dir, 'gone.txt'), null)
  if (process.platform === 'win32') return
  // Nobody writes to it: a read of it would never end.
  execFileSync('mkfifo', [join(dir, 'pipe')])
  assert.equal(await readConfinedFile(dir, 'pipe'), null)
})
