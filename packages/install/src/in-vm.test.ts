import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { switchPluginOn } from './in-vm.js'

/** A dashboard that answers `sendSwitchPlugin` with `answer`; what it was sent is in `sent`. */
async function withDashboard(answer: unknown, check: (url: string, sent: { path?: string; type?: string; body?: string }) => Promise<void>): Promise<void> {
  const sent: { path?: string; type?: string; body?: string } = {}
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => (body += String(chunk)))
    req.on('end', () => {
      Object.assign(sent, { path: req.url, type: req.headers['content-type'], body })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(answer))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    await check(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, sent)
  } finally {
    server.close()
  }
}

test("the VM's install switches a plugin on as Settings › Plugins does, through the dashboard's own call", async () => {
  await withDashboard({ ret: { ok: true } }, async (url, sent) => {
    assert.equal(await switchPluginOn(url, 'secure'), undefined)
    assert.deepEqual(sent, { path: '/_rpc/sendSwitchPlugin', type: 'application/json', body: '["secure",true]' })
  })
  await withDashboard({ ret: { ok: false, error: 'no plugin secure' } }, async url => {
    assert.equal(await switchPluginOn(url, 'secure'), 'no plugin secure')
  })
  assert.match((await switchPluginOn('http://127.0.0.1:1', 'secure'))!, /fetch failed|ECONNREFUSED/)
})
