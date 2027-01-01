import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { appendFile, chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileChanges, readFileDiff } from './diff.js'
import { readFileStatuses } from './status.js'
import { MAX_PREVIEW_LINES } from '@openagt/ui/checkout-file'

const PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1111111..2222222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  '+const c = 4',
].join('\n')

const fakeGit = (out: string) => async () => out

test('a modified file yields the hunks, without git’s diff/index preamble', async () => {
  const diff = await readFileDiff('/repo', 'src/a.ts', 'modified', {}, fakeGit(PATCH))
  assert.ok(diff)
  assert.equal(diff.binary, false)
  assert.equal(diff.truncated, false)
  assert.ok(diff.patch.startsWith('--- a/src/a.ts'))
  assert.ok(!diff.patch.includes('diff --git'))
  assert.equal(diff.added, 2)
  assert.equal(diff.removed, 1) // the `---`/`+++` headers are not counted as changes
})

test('a removed line that looks like a file header is still counted', async () => {
  // A removed `---` separator reads `----` in the patch and a removed `-- comment` reads
  // `--- comment`: content, not headers, and dropping them undercounted the file's own stats.
  const patch = [
    '--- a/notes.md',
    '+++ b/notes.md',
    '@@ -1,4 +1,1 @@',
    '----',
    '-title: x',
    '--- a note',
    ' kept',
  ].join('\n')
  const diff = await readFileDiff('/repo', 'notes.md', 'modified', {}, fakeGit(patch))
  assert.ok(diff)
  assert.equal(diff.removed, 3)
  assert.equal(diff.added, 0)
})

test('a file with no diff to show yields null, not an empty card', async () => {
  assert.equal(await readFileDiff('/repo', 'src/a.ts', 'modified', {}, fakeGit('')), null)
})

test('a change with no line in it says what it is: a file made executable, or no longer, an empty one added or deleted, a repository of its own', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'file-diff-no-line-'))
  try {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
    git(dir, 'init', '-q')
    git(dir, 'config', 'core.fileMode', 'true')
    for (const name of ['run.sh', 'plain.sh']) await writeFile(join(dir, name), 'echo hi\n')
    await chmod(join(dir, 'plain.sh'), 0o755)
    await writeFile(join(dir, 'gone'), '')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'a')
    await chmod(join(dir, 'run.sh'), 0o755)
    await chmod(join(dir, 'plain.sh'), 0o644)
    await rm(join(dir, 'gone'))
    await writeFile(join(dir, 'empty'), '')
    git(dir, 'add', '-A')
    git(dir, 'init', '-q', 'cloned')
    git(join(dir, 'cloned'), 'commit', '-q', '--allow-empty', '-m', 'its own')
    const statuses = await readFileStatuses(dir)
    assert.deepEqual(statuses, { 'run.sh': 'modified', 'plain.sh': 'modified', gone: 'deleted', empty: 'added', cloned: 'untracked' })
    const none = { patch: '', added: 0, removed: 0, truncated: false, binary: false }
    const diff = (path: string) => readFileDiff(dir, path, statuses[path]!)
    assert.deepEqual(await diff('run.sh'), { ...none, path: 'run.sh', status: 'modified', executable: true, lines: 1 })
    assert.deepEqual(await diff('plain.sh'), { ...none, path: 'plain.sh', status: 'modified', executable: false, lines: 1 })
    assert.deepEqual(await diff('empty'), { ...none, path: 'empty', status: 'added', lines: 0 })
    assert.deepEqual(await diff('gone'), { ...none, path: 'gone', status: 'deleted' })
    assert.deepEqual(await diff('cloned'), { ...none, path: 'cloned', status: 'untracked', repository: true })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a change too large for what is read of git shows its start, cut, not that there is none', async () => {
  const stopped = async () => {
    throw Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stdout: ['--- a/dump.sql', '+++ b/dump.sql', '@@ -1 +1,900000 @@', ...Array.from({ length: 6000 }, (_, i) => `+line ${i}`)].join('\n') })
  }
  const diff = await readFileDiff('/repo', 'dump.sql', 'modified', {}, stopped)
  assert.equal(diff?.truncated, true)
  assert.equal(diff.patch.split('\n').length, MAX_PREVIEW_LINES)
  assert.match(diff.patch, /^--- a\/dump\.sql\n/)
})

test('a binary change says so rather than dumping bytes', async () => {
  const out = 'diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n'
  const diff = await readFileDiff('/repo', 'logo.png', 'modified', {}, fakeGit(out))
  assert.ok(diff)
  assert.equal(diff.binary, true)
  assert.equal(diff.patch, '')
})

test('a long patch is cut and says it was cut', async () => {
  const body = ['--- a/big.ts', '+++ b/big.ts', '@@ -1 +1,6000 @@', ...Array.from({ length: 6000 }, (_, i) => `+line ${i}`)]
  const diff = await readFileDiff('/repo', 'big.ts', 'modified', {}, fakeGit(body.join('\n')))
  assert.ok(diff)
  assert.equal(diff.truncated, true)
  assert.equal(diff.patch.split('\n').length, MAX_PREVIEW_LINES)
})

test('a long untracked file is counted whole, though its preview is cut', async () => {
  // The Changes list takes an untracked file's added count from this read, and that count is the
  // file's line count — counting the cut preview reported every big new file as the cap.
  const dir = await mkdtemp(join(tmpdir(), 'openagent-diff-'))
  await writeFile(join(dir, 'big.ts'), Array.from({ length: 9000 }, (_, i) => `line ${i}`).join('\n') + '\n')
  const diff = await readFileDiff(dir, 'big.ts', 'untracked', {}, fakeGit(''))
  assert.ok(diff)
  assert.equal(diff.added, 9000)
  assert.equal(diff.truncated, true)
  assert.equal(diff.patch.split('\n').length, MAX_PREVIEW_LINES)
})

test('a repo with no commits falls back to the working-tree diff', async () => {
  // `git diff HEAD` fails before the first commit; the change is still worth showing.
  let calls = 0
  const git = async (args: string[]) => {
    calls++
    if (args.includes('HEAD')) throw new Error("fatal: ambiguous argument 'HEAD'")
    return PATCH
  }
  const diff = await readFileDiff('/repo', 'src/a.ts', 'modified', {}, git)
  assert.ok(diff)
  assert.equal(calls, 2)
})

test('an untracked file renders as all-added from its contents, and git is never asked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'file-diff-'))
  await writeFile(join(dir, 'new.ts'), 'const a = 1\nconst b = 2\n')
  const git = async () => {
    throw new Error('git should not run for an untracked file')
  }
  const diff = await readFileDiff(dir, 'new.ts', 'untracked', {}, git)
  assert.ok(diff)
  assert.equal(diff.patch, '+const a = 1\n+const b = 2')
  assert.equal(diff.added, 2)
  assert.equal(diff.removed, 0)
})

test('an unsafe path is refused before any read', async () => {
  const git = async () => {
    throw new Error('git should not run for an unsafe path')
  }
  assert.equal(await readFileDiff('/repo', '../../etc/passwd', 'modified', {}, git), null)
})

const NUMSTAT = ['3\t1\tsrc/a.ts', '0\t7\tsrc/gone.ts', '-\t-\tlogo.png'].join('\0')

test('readFileChanges counts every changed file from one numstat, not a diff each', async () => {
  let calls = 0
  const git = async () => {
    calls++
    return NUMSTAT
  }
  const changes = await readFileChanges(
    '/repo',
    { 'src/a.ts': 'modified', 'src/gone.ts': 'deleted', 'logo.png': 'modified' },
    git,
  )
  assert.equal(calls, 1)
  assert.deepEqual(changes, [
    { path: 'logo.png', status: 'modified', added: 0, removed: 0, binary: true },
    { path: 'src/a.ts', status: 'modified', added: 3, removed: 1, binary: false },
    { path: 'src/gone.ts', status: 'deleted', added: 0, removed: 7, binary: false },
  ])
})

test("the person's own git settings change nothing of what is read: their diff tool, their colors, a converter, how a submodule is said", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'file-changes-settings-'))
  try {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir })
    git('init', '-q')
    await writeFile(join(dir, '.gitattributes'), '*.txt diff=shouted\n')
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')
    git('add', '-A')
    git('commit', '-qm', 'a')
    await appendFile(join(dir, 'a.txt'), 'three\n')
    const plain = await readFileDiff(dir, 'a.txt', 'modified')
    assert.match(plain?.patch ?? '', /^@@ -1,2 \+1,3 @@\n one\n two\n\+three$/m)
    const submodule = join(dir, 'lib')
    const inside = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: submodule })
    git('init', '-q', 'lib')
    inside('commit', '-q', '--allow-empty', '-m', 'one')
    git('add', 'lib')
    git('commit', '-qm', 'lib', '--', 'lib')
    inside('commit', '-q', '--allow-empty', '-m', 'two')
    const moved = await readFileDiff(dir, 'lib', 'modified')
    assert.match(moved?.patch ?? '', /^-Subproject commit [0-9a-f]+\n\+Subproject commit [0-9a-f]+$/m)
    for (const [name, value] of [['diff.external', 'echo'], ['color.ui', 'always'], ['color.diff', 'always'], ['diff.shouted.textconv', 'tr a-z A-Z <'], ['status.showUntrackedFiles', 'no'], ['diff.submodule', 'log']] as const) git('config', name, value)
    assert.deepEqual(await readFileDiff(dir, 'a.txt', 'modified'), plain)
    assert.deepEqual(await readFileDiff(dir, 'lib', 'modified'), moved)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a name git would quote, or take for a pattern, is read as it is: its status, its counts and its diff', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'file-changes-names-'))
  try {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir })
    git('init', '-q')
    // The last two: a name git would take for a pattern, and a file that pattern finds.
    const names = ['café.txt', 'say "hi".txt', 'from -> to.txt', '[id].txt', 'i.txt']
    for (const name of names) await writeFile(join(dir, name), 'one\n')
    git('add', '-A')
    git('commit', '-qm', 'a')
    for (const name of names) await appendFile(join(dir, name), 'two\n')
    const changes = await readFileChanges(dir, await readFileStatuses(dir))
    assert.deepEqual(changes.map(({ path, status, added }) => ({ path, status, added })).sort((a, b) => a.path.localeCompare(b.path)), names.map(path => ({ path, status: 'modified', added: 1 })).sort((a, b) => a.path.localeCompare(b.path)))
    for (const name of names) assert.equal((await readFileDiff(dir, name, 'modified'))?.added, 1, name)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('readFileChanges counts an untracked file, which no diff lists', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'file-changes-'))
  await writeFile(join(dir, 'new.ts'), 'a\nb\nc\n')
  const changes = await readFileChanges(dir, { 'new.ts': 'untracked' }, async () => '')
  assert.deepEqual(changes, [{ path: 'new.ts', status: 'untracked', added: 3, removed: 0, binary: false }])
})

test('a new file longer than is read of one is counted whole, and one that is no text says so', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'file-changes-'))
  // 12 MB of lines, no newline after the last: a pane reads 10 MB of a file.
  await writeFile(join(dir, 'run.log'), 'a line\n'.repeat(1_800_000) + 'the last')
  await writeFile(join(dir, 'data.db'), Buffer.concat([Buffer.from('a\nb\n'), Buffer.alloc(200_000)]))
  await writeFile(join(dir, 'empty.txt'), '')
  await writeFile(join(dir, 'blank.txt'), '\n')
  const changes = await readFileChanges(dir, { 'run.log': 'untracked', 'data.db': 'untracked', 'empty.txt': 'untracked', 'blank.txt': 'untracked', 'gone.txt': 'untracked' }, async () => '')
  assert.deepEqual(
    changes.map(change => [change.path, change.added, change.binary]),
    [['blank.txt', 1, false], ['data.db', 0, true], ['empty.txt', 0, false], ['gone.txt', 0, false], ['run.log', 1_800_001, false]],
  )
  const diff = await readFileDiff(dir, 'run.log', 'untracked', {}, async () => '')
  assert.deepEqual([diff?.added, diff?.truncated, diff?.binary], [1_800_001, true, false])
})

test('readFileChanges is sorted by path, so a live session does not reshuffle the list', async () => {
  const git = async () => ['1\t0\tz.ts', '1\t0\ta.ts', '1\t0\tm.ts'].join('\0')
  const changes = await readFileChanges('/repo', { 'z.ts': 'modified', 'a.ts': 'modified', 'm.ts': 'modified' }, git)
  assert.deepEqual(
    changes.map(c => c.path),
    ['a.ts', 'm.ts', 'z.ts'],
  )
})

test('readFileChanges drops an unsafe path rather than passing it to git', async () => {
  const changes = await readFileChanges('/repo', { '../outside.ts': 'modified' }, async () => {
    throw new Error('git should not run')
  })
  assert.deepEqual(changes, [])
})

test('readFileChanges on a clean checkout is empty and asks git nothing', async () => {
  const changes = await readFileChanges('/repo', {}, async () => {
    throw new Error('git should not run')
  })
  assert.deepEqual(changes, [])
})

test('a new link is one line, where it points, as git has it, and what is there is never read', async () => {
  const { mkdir, symlink } = await import('node:fs/promises')
  const dir = await mkdtemp(join(tmpdir(), 'file-diff-link-'))
  const outside = await mkdtemp(join(tmpdir(), 'file-diff-out-'))
  await writeFile(join(outside, 'secret.txt'), 'token')
  await mkdir(join(dir, 'src'))
  await symlink(join(outside, 'secret.txt'), join(dir, 'src', 'link.txt'))
  await symlink('src', join(dir, 'folder'))
  await symlink('nowhere', join(dir, 'gone'))
  const patchOf = async (path: string) => (await readFileDiff(dir, path, 'untracked', {}, async () => ''))?.patch
  assert.equal(await patchOf('src/link.txt'), `+${join(outside, 'secret.txt')}`)
  assert.equal(await patchOf('folder'), '+src')
  assert.equal(await patchOf('gone'), '+nowhere')
  const changes = await readFileChanges(dir, { folder: 'untracked', gone: 'untracked', 'src/link.txt': 'untracked' }, async () => '')
  assert.deepEqual(changes.map(change => [change.path, change.added, change.binary]), [['folder', 1, false], ['gone', 1, false], ['src/link.txt', 1, false]])
})

test('a blank unchanged line at the end of a change is kept: it is a line', async () => {
  const diff = await readFileDiff('/repo', 'a.txt', 'modified', {}, fakeGit(['--- a/a.txt', '+++ b/a.txt', '@@ -1,3 +1,3 @@', '-a', '+A', ' b', ' ', ''].join('\n')))
  assert.ok(diff)
  assert.equal(diff.patch.split('\n').at(-1), ' ')
})

test('a changed image is its picture as it was and as it is; an SVG keeps its diff beside them', async () => {
  const { execFileSync } = await import('node:child_process')
  const { nodeGitRunner } = await import('@openagt/git')
  const dir = await mkdtemp(join(tmpdir(), 'file-diff-image-'))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim()
  const was = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])
  const now = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x02, 0xff])
  git('init', '-q')
  await writeFile(join(dir, 'shot.png'), was)
  await writeFile(join(dir, 'mark.svg'), '<svg>\n<rect/>\n</svg>\n')
  git('add', '.')
  git('commit', '-qm', 'first')
  const first = git('rev-parse', 'HEAD')
  await writeFile(join(dir, 'shot.png'), now)
  await writeFile(join(dir, 'mark.svg'), '<svg>\n<circle/>\n</svg>\n')
  const png = (bytes: Buffer) => `data:image/png;base64,${bytes.toString('base64')}`

  const onDisk = await readFileDiff(dir, 'shot.png', 'modified', {}, nodeGitRunner())
  assert.equal(onDisk?.binary, true)
  assert.deepEqual(onDisk?.images, { before: png(was), after: png(now) })

  const svg = await readFileDiff(dir, 'mark.svg', 'modified', {}, nodeGitRunner())
  assert.equal(svg?.binary, false)
  assert.match(svg?.patch ?? '', /\+<circle\/>/)
  assert.ok(svg?.images?.before?.startsWith('data:image/svg+xml;base64,'))
  assert.ok(svg?.images?.after?.startsWith('data:image/svg+xml;base64,'))

  git('commit', '-qam', 'second')
  const second = git('rev-parse', 'HEAD')
  const committed = await readFileDiff(dir, 'shot.png', 'modified', { range: { from: first, to: second } }, nodeGitRunner())
  assert.deepEqual(committed?.images, { before: png(was), after: png(now) })

  await writeFile(join(dir, 'new.png'), now)
  assert.deepEqual((await readFileDiff(dir, 'new.png', 'untracked'))?.images, { after: png(now) })
  git('rm', '-q', 'shot.png')
  assert.deepEqual((await readFileDiff(dir, 'shot.png', 'deleted', {}, nodeGitRunner()))?.images, { before: png(now) })
})
