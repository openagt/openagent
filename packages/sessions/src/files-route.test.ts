import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FILE_NAME_HEADER, FILES_ROUTE, fileAddress } from './file-address.js'
import { filesRoute } from './files-route.js'
import { keptFilePath } from '@openagt/agent-driver'

// What the message box's keep and the chat's chips reach (`composer.attachments`): the route keeps a file
// sent to it as it is, and downloads a kept one by its name, to this computer's pages only.

test('a file sent to the route is kept and downloads as an attachment; another site, no name, a name that is none and a file not here are refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-driver-files-route-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = dir
  const server = createServer((req, res) => void filesRoute.handle(req, res))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const at = (path: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`
  const send = (body: string, headers: Record<string, string>) => fetch(at(FILES_ROUTE), { method: 'POST', body, headers })
  try {
    const sent = await send('<html><script>alert(1)</script></html>', { [FILE_NAME_HEADER]: encodeURIComponent('page é.html'), 'sec-fetch-site': 'same-origin' })
    assert.equal(sent.status, 200)
    const kept = (await sent.json()) as { ok: true; name: string }
    assert.ok(kept.ok)
    assert.match(kept.name, /^[0-9a-f]{64}\/page é\.html$/)
    assert.equal(await readFile(keptFilePath(kept.name), 'utf8'), '<html><script>alert(1)</script></html>')

    // Downloaded, never shown in the dashboard's origin: an HTML file runs nothing there.
    const served = await fetch(at(fileAddress(kept.name)))
    assert.equal(served.status, 200)
    assert.equal(served.headers.get('content-type'), 'application/octet-stream')
    assert.equal(served.headers.get('content-disposition'), "attachment; filename*=UTF-8''page%20%C3%A9.html")
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff')
    assert.match(served.headers.get('content-security-policy') ?? '', /sandbox/)
    assert.equal(await served.text(), '<html><script>alert(1)</script></html>')

    assert.equal((await send('x', { [FILE_NAME_HEADER]: 'a.txt', 'sec-fetch-site': 'cross-site' })).status, 403)
    assert.equal((await send('x', { [FILE_NAME_HEADER]: 'a.txt', 'sec-fetch-site': 'same-site' })).status, 403)
    assert.deepEqual(await (await send('x', {})).json(), { ok: false, error: 'The file came with no name' })
    assert.deepEqual(await (await send('', { [FILE_NAME_HEADER]: 'a.txt' })).json(), { ok: false, error: 'The file is empty' })
    assert.equal((await fetch(at(fileAddress(`${'f'.repeat(64)}/a.txt`)))).status, 404)
    assert.equal((await fetch(at(`${FILES_ROUTE}/${'f'.repeat(64)}/..%2F..%2Fetc%2Fpasswd`))).status, 404)
    assert.equal((await fetch(at(fileAddress(kept.name)), { method: 'DELETE' })).status, 405)
  } finally {
    await new Promise(resolve => server.close(resolve))
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    await rm(dir, { recursive: true, force: true })
  }
})
