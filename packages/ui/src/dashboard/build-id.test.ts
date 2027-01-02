import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { testDashboardOptions } from '../dashboard-rpc/test-context.js'
import { BUILD_HEADER, BUILD_META } from '../build-header.js'
import { buildOf } from './build-id.js'
import { startDashboard } from './server.js'

// The build a dashboard serves, said on every answer of its calls (#2452): an open page compares it with its own.

async function bundle(page: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dash-build-'))
  await mkdir(join(dir, 'assets'))
  await writeFile(join(dir, 'index.html'), page)
  return dir
}

const BUILT = '<!doctype html><head><script type="importmap">{}</script><script type="module" crossorigin src="/assets/main-DZS2CN7E.js"></script></head><div id="root"></div>'

test('the build is a digest of the page, which names every file of it: another module of the import map is another build', async () => {
  const built = await bundle(BUILT)
  const other = await bundle(BUILT.replace('{}', '{"imports":{"react":"/assets/host/react-B7Fi4tYT.js"}}'))
  try {
    const id = await buildOf(built)
    assert.match(id ?? '', /^[0-9a-f]{16}$/)
    assert.equal(await buildOf(built), id)
    assert.notEqual(await buildOf(other), id)
    assert.equal(await buildOf(join(built, 'assets')), undefined, 'no page, no build')
  } finally {
    await rm(built, { recursive: true, force: true })
    await rm(other, { recursive: true, force: true })
  }
})

test('every answer of a call says the build, one that failed too, and the page names it', async () => {
  const dir = await bundle(BUILT)
  const dash = await startDashboard(testDashboardOptions({ clientBundleDir: dir }))
  try {
    const id = await buildOf(dir)
    const call = (name: string): Promise<Response> => fetch(`${dash.url}/_rpc/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: dash.url }, body: '[]' })
    assert.equal((await call('onProjects')).headers.get(BUILD_HEADER), id)
    const unknown = await call('noSuchCall')
    assert.equal(unknown.status, 404)
    assert.equal(unknown.headers.get(BUILD_HEADER), id)
    // The page names the same one, also once its files were built again under this OpenAgent: a page is out of sync only with another OpenAgent.
    const named = async () => new RegExp(`<meta name="${BUILD_META}" content="(.*?)">`).exec(await (await fetch(dash.url)).text())?.[1]
    assert.equal(await named(), id)
    await writeFile(join(dir, 'index.html'), BUILT.replace('DZS2CN7E', 'B7Fi4tYT'))
    assert.equal(await named(), id)
  } finally {
    await dash.close()
    await rm(dir, { recursive: true, force: true })
  }
})
