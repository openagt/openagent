import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { testDashboardOptions } from '../dashboard-rpc/test-context.js'
import { withDistribution } from '../test-distribution.js'
import { buildOf } from './build-id.js'
import { startDashboard } from './server.js'

// What a package of this computer's shares with the other modules' dashboard parts (`exports["./parts"]`):
// the page's import map names it, so each module imports the page's one copy by the package's name.

const PAGE = '<!doctype html><script type="importmap">{"imports":{"react":"/assets/host/react-B7Fi4tYT.js"}}</script><div id="root"></div>'

test("the page's import map names what the computer's modules share, at an address a browser keeps for good; a new version is another build", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-page-')))
  const bundle = join(root, 'bundle')
  await mkdir(bundle)
  await writeFile(join(bundle, 'index.html'), PAGE)
  const install = async (name: string, exports: Record<string, string>) => {
    const dir = join(root, 'node_modules', name)
    await mkdir(join(dir, 'dist'), { recursive: true })
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name, exports }))
    for (const file of Object.values(exports)) await writeFile(join(dir, file), `export const of = '${name}'`)
    return dir
  }
  const shares = await install('@acme/work', { './dashboard': './dist/dashboard.js', './parts': './dist/parts.js' })
  await install('@acme/plain', { './dashboard': './dist/dashboard.js' })
  // A project's package shares nothing: two projects may have two versions of it.
  await install('@acme/of-projects', { './dashboard': './dist/dashboard.js', './parts': './dist/parts.js' })
  try {
    await withDistribution(root, [{ package: '@acme/work', for: 'computer' }, { package: '@acme/plain', for: 'computer' }, '@acme/of-projects'], async () => {
      const dash = await startDashboard(testDashboardOptions({ clientBundleDir: bundle }))
      try {
        const answer = await fetch(`${dash.url}/some/page`)
        assert.equal(answer.headers.get('cache-control'), 'no-cache')
        const page = await answer.text()
        const { imports } = JSON.parse(/<script type="importmap">(.*?)<\/script>/s.exec(page)![1]!) as { imports: Record<string, string> }
        assert.deepEqual(Object.keys(imports), ['react', '@acme/work/parts'])
        const url = imports['@acme/work/parts']!
        assert.match(url, /^\/_computer-modules\/%40acme%2Fwork\/parts\.js\?v=/)
        assert.ok(page.includes(`<link rel="modulepreload" href="${url}">`), 'it is fetched with the page')
        const file = await fetch(dash.url + url)
        assert.equal(file.headers.get('cache-control'), 'public, max-age=31536000, immutable')
        assert.equal(await file.text(), "export const of = '@acme/work'")
        // A page opened again, unchanged, is not sent again.
        assert.equal((await fetch(`${dash.url}/`, { headers: { 'if-none-match': answer.headers.get('etag')! } })).status, 304)
        // A page left open over an update of what is shared knows that it is of another build.
        const build = await buildOf(bundle)
        await writeFile(join(shares, 'dist', 'parts.js'), "export const of = '@acme/work, updated'")
        assert.notEqual(await buildOf(bundle), build)
      } finally {
        await dash.close()
      }
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
