import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { INSTALL_SCRIPT, switchPluginOn, unpushedIn, unpushedWords } from './in-vm.js'
import { readSafety } from './safety.js'

test('the work in the VM pushed nowhere is read off what its script printed, and said in words', () => {
  const found = unpushedIn('2\t1\t0\tshop\n0\t0\t3\tprojects/site with\ttab\n\n')
  assert.deepEqual(found, [
    { folder: 'shop', commits: 2, files: 1, stashes: 0 },
    { folder: 'projects/site with\ttab', commits: 0, files: 0, stashes: 3 },
  ])
  assert.equal(unpushedWords(found[0]!), 'shop: 2 commits not pushed, 1 file not committed')
  assert.equal(unpushedWords({ folder: 'blog', commits: 1, files: 0, stashes: 1 }), 'blog: 1 commit not pushed, 1 stash')
  assert.deepEqual(unpushedIn(''), [])
})

test("the VM's OpenAgent knows from its first start that it runs in the VM, with Safe Mode on; run again, the script leaves what it changed since", () => {
  const home = mkdtempSync(join(tmpdir(), 'vm-home-'))
  // The script's first lines, before Node.js and the install, which a test does not run.
  const marking = INSTALL_SCRIPT.split('\n').slice(0, 3).join('\n')
  const run = () => execFileSync('/bin/sh', ['-c', marking], { env: { PATH: process.env.PATH, HOME: home } })
  run()
  const env = { HOME: home }
  assert.deepEqual(readSafety(env), { safeMode: true, vm: 'inside' })
  const file = join(home, '.openagent-safety.json')
  writeFileSync(file, JSON.stringify({ safeMode: false, vm: 'inside', seen: true }))
  run()
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { safeMode: false, vm: 'inside', seen: true })
})

/** An OpenAgent that answers `sendSwitchPlugin` with `answer`; what it was sent is in `sent`. */
async function withOpenAgent(answer: unknown, check: (url: string, sent: { path?: string; type?: string; body?: string }) => Promise<void>): Promise<void> {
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

test("the VM's set-up switches this plugin on there as Settings › Plugins does, through the OpenAgent's own call", async () => {
  await withOpenAgent({ ret: { ok: true } }, async (url, sent) => {
    assert.equal(await switchPluginOn(url, 'safe'), undefined)
    assert.deepEqual(sent, { path: '/_rpc/sendSwitchPlugin', type: 'application/json', body: '["safe",true]' })
  })
  await withOpenAgent({ ret: { ok: false, error: 'no plugin safe' } }, async url => {
    assert.equal(await switchPluginOn(url, 'safe'), 'no plugin safe')
  })
  assert.match((await switchPluginOn('http://127.0.0.1:1', 'safe'))!, /fetch failed|ECONNREFUSED/)
})
