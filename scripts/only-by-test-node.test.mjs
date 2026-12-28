import { strict as assert } from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const GUARD = 'scripts/only-by-test-node.mjs'

test('every node test file of the packages imports the guard first (#3257)', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ':(glob)packages/**/src/**/*.test.ts'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(file => file && existsSync(join(ROOT, file)))
  assert.ok(files.length > 0)
  const missing = files.filter(file => {
    const first = /^import .*$/m.exec(readFileSync(join(ROOT, file), 'utf8'))?.[0]
    return first !== `import '${posix.relative(posix.dirname(file), GUARD)}'`
  })
  assert.deepEqual(missing, [], `the first import of each must be ${GUARD}, by its relative path`)
})

test('a test file started without the runner stops before any of its code runs, and says how to run it; with the runner it runs', () => {
  const pkg = mkdtempSync(join(tmpdir(), 'only-by-test-node-'))
  try {
    const file = join(pkg, 'dist-test', 'a.test.js')
    const ran = join(pkg, 'ran')
    mkdirSync(dirname(file))
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'probe', type: 'module' }))
    writeFileSync(file, `import ${JSON.stringify(new URL('./only-by-test-node.mjs', import.meta.url).href)}\nimport { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(ran)}, '')\n`)
    // Not as a file of this run: a test runner told it is one runs no files of its own.
    const { NODE_TEST_CONTEXT: _, ...env } = process.env
    const run = (...args) => spawnSync(process.execPath, args, { cwd: pkg, encoding: 'utf8', env })
    // A config home of the person's own (`XDG_CONFIG_HOME`) is as real as ~/.openagent.
    env.XDG_CONFIG_HOME = join(pkg, 'config')
    // The flag's first name: Node 22 knows no other, and later versions still take it.
    for (const args of [[file], ['--test', file], ['--test', '--experimental-test-isolation=none', file]]) {
      const { status, stdout, stderr } = run(...args)
      assert.notEqual(status, 0, args.join(' '))
      assert.match(stdout + stderr, /scripts\/test-node\.mjs/)
      assert.equal(existsSync(ran), false, args.join(' '))
    }
    assert.equal(run(join(ROOT, 'scripts', 'test-node.mjs'), file).status, 0)
    assert.equal(existsSync(ran), true)
  } finally {
    rmSync(pkg, { recursive: true, force: true })
  }
})
