import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// The rules every commit keeps, one of the script tests and a check by its own name, `architecture lint-commit`
// (`.github/workflows/architecture.yml`), so a red one says that it is the architecture's.
//
// Each package's package.json says which other packages of the repository it uses, and it uses them by their entries
// (`@openagt/ui/rpc`), never by a path into their folder. What code uses is in `dependencies`: a package on npm comes
// without its `devDependencies`, which are for its build and its tests.

const root = fileURLToPath(new URL('..', import.meta.url))
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'packages'], { cwd: root, encoding: 'utf8' }).trim().split('\n')
const packages = files
  .filter(file => /^packages\/(agent-driver\/)?[^/]+\/package\.json$/.test(file))
  .map(file => ({ dir: dirname(file), ...JSON.parse(readFileSync(join(root, file), 'utf8')) }))
  .filter(pkg => !pkg.private)

const FOR_BUILD_OR_TESTS = /\.test\.|\/e2e\/|\/test-[^/]*$|\/testing\.|\/vite(st)?\.[^/]*$/
const IMPORT = /^\s*(?:import|export)\b[^'"\n]*\bfrom\s*['"]([^'"\n]+)['"]|^\s*import\s*['"]([^'"\n]+)['"]|^\s*\}\s*from\s*['"]([^'"\n]+)['"]|\bimport\(\s*['"]([^'"\n]+)['"]/gm

/**
 * What the files of a package use of others: the file, and what it names. Its code imports it; a skill with an automation
 * that is on wherever its plugin is (`with-plugin`) uses Automations, without which the plugin would do nothing.
 */
const usesOf = pkg =>
  files
    .filter(file => file.startsWith(`${pkg.dir}/`))
    .flatMap(file => {
      if (file.endsWith('/SKILL.md')) return /^[ -]+with-plugin: true$/m.test(readFileSync(join(root, file), 'utf8')) ? [{ file, from: '@openagt/scheduled-agents' }] : []
      if (!/\.(ts|tsx|mts)$/.test(file)) return []
      return [...readFileSync(join(root, file), 'utf8').matchAll(IMPORT)].map(([, ...from]) => ({ file, from: from.find(Boolean) }))
    })

test('a package declares every package of the repository it uses: what its code uses in dependencies, what its build and tests alone use there or in devDependencies', () => {
  const missing = packages.flatMap(pkg =>
    usesOf(pkg).flatMap(({ file, from }) => {
      const used = /^@openagt\/[^/]+/.exec(from)?.[0]
      if (used === undefined || used === pkg.name || pkg.dependencies?.[used]) return []
      return FOR_BUILD_OR_TESTS.test(file) && pkg.devDependencies?.[used] ? [] : [`${file} uses ${used}`]
    }),
  )
  assert.deepEqual([...new Set(missing)], [])
})

test('a package declares no package of the repository it does not use; the distribution lists its own by name', () => {
  const unused = packages.flatMap(pkg => {
    if (pkg.name === '@openagt/dashboard') return []
    const used = usesOf(pkg).map(({ from }) => from)
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).flatMap(name => (name.startsWith('@openagt/') && !used.some(from => from === name || from.startsWith(`${name}/`)) ? [`${pkg.name} declares ${name}`] : []))
  })
  assert.deepEqual(unused, [])
})

test("a package's code imports no file of another package by its path", () => {
  const across = packages.flatMap(pkg =>
    usesOf(pkg).flatMap(({ file, from }) => (from.startsWith('.') && !FOR_BUILD_OR_TESTS.test(file) && !normalize(join(dirname(file), from)).startsWith(`${pkg.dir}/`) ? [`${file} imports ${from}`] : [])),
  )
  assert.deepEqual(across, [])
})

test("a package's code imports no ./server and no ./dashboard of another package: they are that package's own two halves (#3281)", () => {
  const halves = packages.flatMap(pkg =>
    usesOf(pkg).flatMap(({ file, from }) => (/^@openagt\/[^/]+\/(server|dashboard)$/.test(from) && !from.startsWith(`${pkg.name}/`) && !FOR_BUILD_OR_TESTS.test(file) ? [`${file} imports ${from}`] : [])),
  )
  assert.deepEqual(halves, [])
})

test('a util-* package is a library that knows nothing of OpenAgent: it is no module, and depends on no package of the repository but another util-* (#3003)', () => {
  const broken = packages
    .filter(pkg => pkg.name.startsWith('@openagt/util-'))
    .flatMap(pkg => [
      ...['./module', './dashboard'].filter(entry => Object.hasOwn(pkg.exports ?? {}, entry)).map(entry => `${pkg.name} has a ${entry} entry`),
      ...Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies })
        .filter(name => name.startsWith('@openagt/') && !name.startsWith('@openagt/util-'))
        .map(name => `${pkg.name} depends on ${name}`),
    ])
  assert.deepEqual(broken, [])
})
