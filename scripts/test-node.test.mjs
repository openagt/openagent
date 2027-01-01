import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const RUNNER = fileURLToPath(new URL('./test-node.mjs', import.meta.url))

test("each test file has a config home of its own, so two files' sessions of the same id never share a session's folder (#2800)", () => {
  const pkg = mkdtempSync(join(tmpdir(), 'test-node-'))
  try {
    mkdirSync(join(pkg, 'dist-test'))
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'probe' }))
    for (const name of ['a', 'b']) {
      writeFileSync(
        join(pkg, 'dist-test', `${name}.test.js`),
        `import { writeFileSync } from 'node:fs'\nimport { test } from 'node:test'\ntest('${name}', () => writeFileSync(${JSON.stringify(join(pkg, `${name}.home`))}, process.env.XDG_CONFIG_HOME))\n`,
      )
    }
    // Not as a file of this run: a test runner told it is one runs no files of its own.
    const { NODE_TEST_CONTEXT: _, ...env } = process.env
    execFileSync(process.execPath, [RUNNER], { cwd: pkg, encoding: 'utf8', env })
    const [a, b] = ['a', 'b'].map(name => readFileSync(join(pkg, `${name}.home`), 'utf8'))
    assert.notEqual(a, b)
    // Both inside the run's own throwaway home, never the person's.
    for (const home of [a, b]) assert.match(home, /openagent-test-[^/]+\/config\/file-[^/]+$/)
  } finally {
    rmSync(pkg, { recursive: true, force: true })
  }
})
