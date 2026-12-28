import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { broughtModuleUrl, serveModuleFile, computerModuleUrl, moduleUrl, versionedModuleUrl, BROUGHT_MODULES_PREFIX, COMPUTER_MODULES_PREFIX, MODULES_PREFIX } from './module-serve.js'
import type { ProjectsProvider } from './projects.js'
import { handDownDistribution, installPackages, pagePackage } from '../test-distribution.js'

test('module files are served per project and package, and nothing outside the module\'s own directory', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-module-serve-')))
  const dir = join(root, 'node_modules', '@acme', 'logs')
  await mkdir(join(dir, 'dist'), { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@acme/logs', exports: { './dashboard': './dist/dashboard.js' } }))
  await writeFile(join(dir, 'dist', 'dashboard.js'), 'export default {}')
  await writeFile(join(dir, 'dist', 'dashboard.css'), '.a{}')
  await mkdir(join(root, 'node_modules', 'plain'), { recursive: true })
  await writeFile(join(root, 'node_modules', 'plain', 'package.json'), JSON.stringify({ name: 'plain' }))
  await writeFile(join(root, 'node_modules', 'plain', 'index.js'), 'secret')
  const handBack = await handDownDistribution(root, ['@acme/logs', 'plain'])
  const app = join(root, 'app')
  await mkdir(app)

  const projects: ProjectsProvider = { list: async () => [], resolvePath: async id => (id === 'app-abc' ? app : undefined) }
  const server = createServer((req, res) => void serveModuleFile(req, res, new URL(req.url ?? '/', 'http://x').pathname, projects))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const url = moduleUrl('app-abc', { package: '@acme/logs', entry: 'dashboard.js' })
    assert.equal(url, `${MODULES_PREFIX}/app-abc/%40acme%2Flogs/dashboard.js`)
    const response = await fetch(base + url)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /javascript/)
    assert.equal(response.headers.get('cache-control'), 'no-cache')
    assert.equal(await response.text(), 'export default {}')
    assert.equal((await fetch(`${base}${MODULES_PREFIX}/app-abc/%40acme%2Flogs/dashboard.css`)).status, 200)

    for (const path of [
      `${MODULES_PREFIX}/app-abc/%40acme%2Flogs/..%2Fpackage.json`, // out of the module's directory
      `${MODULES_PREFIX}/app-abc/plain/index.js`, // a package that brings no module
      `${MODULES_PREFIX}/other-xyz/%40acme%2Flogs/dashboard.js`, // an unknown project
      `${MODULES_PREFIX}/app-abc/%40acme%2Flogs`, // no file
      `${MODULES_PREFIX}/app-abc/%zz/dashboard.js`, // a malformed escape
    ])
      assert.equal((await fetch(base + path)).status, 404, path)
    assert.equal((await fetch(base + url, { method: 'POST' })).status, 405)
  } finally {
    handBack()
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
})

test('a module file goes gzipped with its own tag, and a browser that holds it is told so with no body', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-module-serve-')))
  const dir = join(root, 'node_modules', '@acme', 'logs')
  await mkdir(join(dir, 'dist'), { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@acme/logs', exports: { './dashboard': './dist/dashboard.js' } }))
  const code = `export default ${JSON.stringify('a card '.repeat(1000))}`
  await writeFile(join(dir, 'dist', 'dashboard.js'), code)
  const handBack = await handDownDistribution(root, ['@acme/logs'])
  const app = join(root, 'app')
  await mkdir(app)

  const projects: ProjectsProvider = { list: async () => [], resolvePath: async id => (id === 'app-abc' ? app : undefined) }
  const server = createServer((req, res) => void serveModuleFile(req, res, new URL(req.url ?? '/', 'http://x').pathname, projects))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${moduleUrl('app-abc', { package: '@acme/logs', entry: 'dashboard.js' })}`
  try {
    const first = await fetch(url, { headers: { 'accept-encoding': 'gzip' } })
    assert.equal(first.status, 200)
    assert.equal(first.headers.get('content-encoding'), 'gzip')
    assert.equal(await first.text(), code)
    const tag = first.headers.get('etag')
    assert.ok(tag)

    const again = await fetch(url, { headers: { 'if-none-match': tag } })
    assert.equal(again.status, 304, 'the browser holds this very file')
    assert.equal(await again.text(), '')

    // Asked for by its version, as the module list names it: kept for good.
    const versioned = await versionedModuleUrl(url, { dir: join(dir, 'dist'), entry: 'dashboard.js' })
    assert.match(versioned, /\?v=/)
    assert.equal((await fetch(versioned)).headers.get('cache-control'), 'public, max-age=31536000, immutable')

    await writeFile(join(dir, 'dist', 'dashboard.js'), `${code}\n// rebuilt`)
    // A version gone since names another file: the one there now is sent, and asked for again next time.
    assert.equal((await fetch(versioned)).headers.get('cache-control'), 'no-cache')
    const rebuilt = await fetch(url, { headers: { 'if-none-match': tag } })
    assert.equal(rebuilt.status, 200, 'rebuilt in place: the old copy is not the file any more')
    assert.notEqual(rebuilt.headers.get('etag'), tag)
    assert.match(await rebuilt.text(), /rebuilt$/)
  } finally {
    handBack()
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
})

/** A server of the module files of a distribution with a package of this computer's, `@acme/accounts`, and one of every project's, `@acme/tasks`. */
async function serving(run: (base: string) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-module-serve-')))
  const accounts = pagePackage('@acme/accounts')
  await installPackages(root, { '@acme/accounts': { ...accounts, files: { ...accounts.files, 'dist/classes.txt': 'flex\n', 'index.js': 'secret' } }, '@acme/tasks': pagePackage('@acme/tasks') })
  const handBack = await handDownDistribution(root, [{ package: '@acme/accounts', for: 'computer' }, '@acme/tasks'])
  const server = createServer((req, res) => void serveModuleFile(req, res, new URL(req.url ?? '/', 'http://x').pathname))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  } finally {
    handBack()
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
}

test('the computer\'s module files are served by their package alone, with no project, and no other package\'s are', () =>
  serving(async base => {
    const url = computerModuleUrl({ package: '@acme/accounts', entry: 'dashboard.js' })
    assert.equal(url, `${COMPUTER_MODULES_PREFIX}/%40acme%2Faccounts/dashboard.js`)
    const response = await fetch(base + url)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /javascript/)
    assert.equal(response.headers.get('cache-control'), 'no-cache')
    assert.equal((await fetch(`${base}${COMPUTER_MODULES_PREFIX}/%40acme%2Faccounts/classes.txt`)).status, 200)

    for (const path of [
      `${COMPUTER_MODULES_PREFIX}/%40acme%2Ftasks/dashboard.js`, // every project's, not the computer's
      `${COMPUTER_MODULES_PREFIX}/%40acme%2Faccounts/..%2Fpackage.json`, // out of the module's directory
      `${COMPUTER_MODULES_PREFIX}/%40acme%2Faccounts/..%2Findex.js`, // the package's own code, not its browser part
      `${COMPUTER_MODULES_PREFIX}/%40acme%2Faccounts`, // no file
      `${COMPUTER_MODULES_PREFIX}/%zz/dashboard.js`, // a malformed escape
    ])
      assert.equal((await fetch(base + path)).status, 404, path)
    assert.equal((await fetch(base + url, { method: 'POST' })).status, 405)
  }))

test("the files of a module OpenAgent brings to projects are served from its own copy, by package alone, and no other package's are", () =>
  serving(async base => {
    const url = broughtModuleUrl({ package: '@acme/tasks', entry: 'dashboard.js' })
    assert.equal(url, `${BROUGHT_MODULES_PREFIX}/%40acme%2Ftasks/dashboard.js`)
    assert.equal((await fetch(base + url)).status, 200)
    for (const path of [
      `${BROUGHT_MODULES_PREFIX}/%40acme%2Faccounts/dashboard.js`, // the computer's, not a project's
      `${BROUGHT_MODULES_PREFIX}/left-pad/index.js`, // not OpenAgent's
      `${BROUGHT_MODULES_PREFIX}/%40acme%2Ftasks/..%2Fpackage.json`, // out of the module's directory
    ])
      assert.equal((await fetch(base + path)).status, 404, path)
  }))
