import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DISTRIBUTION_ENV } from '@openagt/plugins'
import { runUpdateCommand } from './update-command.js'
import type { OpenAgentUpdate, Updater, UpdateStep } from './updater.js'

// `openagent --update` (#2452): the dashboard that runs does the update and the command says its
// steps; with none running, the command makes it ready itself: a checkout's build, or an install
// from npm's release.

function said() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, io: { out: (line: string) => out.push(line), err: (line: string) => err.push(line) } }
}

/** A distribution's file in a package at `dir`: OpenAgent as installed there. */
async function installedAt(dir: string): Promise<NodeJS.ProcessEnv> {
  await mkdir(join(dir, 'dist'), { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@openagt/dashboard', version: '1.0.0' }))
  return { [DISTRIBUTION_ENV]: join(dir, 'dist', 'distribution.js'), XDG_CONFIG_HOME: join(dir, 'config') }
}

/** A port nothing listens on: one just freed. */
async function freePort(): Promise<number> {
  const server = createServer().listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  const port = (server.address() as AddressInfo).port
  await new Promise(resolve => server.close(resolve))
  return port
}

/** An update that ends on `end`, from `from`. */
function ending(from: OpenAgentUpdate['from'], end: UpdateStep): Updater {
  return { read: async () => ({ from, running: 'a', state: { step: 'idle' } }), check: async () => ({ step: 'idle' }), update: async () => end, changes: async () => [], list: async () => ({ running: { id: 'a' }, coming: false, changes: [] }), follow: async () => {}, plan: () => {} }
}

test('with no dashboard on the port, the update is made ready here, and the next start runs it: a checkout built, an install from npm installed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-update-cmd-'))
  try {
    const env = await installedAt(join(root, 'packages', 'dashboard'))
    const port = await freePort()
    const checkout = said()
    assert.equal(await runUpdateCommand({ port, env, updater: async () => ending('checkout', { step: 'built', to: 'b'.repeat(40) }), ...checkout.io }), 0)
    assert.match(checkout.out.join('\n'), /No dashboard is running on port \d+\. Updating OpenAgent…[\s\S]*Built bbbbbbb\. OpenAgent uses it the next time it starts\./)
    const npm = said()
    assert.equal(await runUpdateCommand({ port, env, updater: async () => ending('npm', { step: 'built', to: '1.0.1' }), ...npm.io }), 0)
    assert.match(npm.out.join('\n'), /Installed 1\.0\.1\. OpenAgent uses it the next time it starts\./)
    const current = said()
    assert.equal(await runUpdateCommand({ port, env, updater: async () => ending('npm', { step: 'current', at: 'now' }), ...current.io }), 0)
    assert.match(current.out.join('\n'), /Up to date: OpenAgent runs the latest release\./)
    const own = said()
    assert.equal(await runUpdateCommand({ port, env, updater: async () => ending('checkout', { step: 'available', to: 'b'.repeat(40), behind: 1, at: 'now', diverged: true }), ...own.io }), 1)
    assert.match(own.err.join('\n'), /bbbbbbb is out, but this checkout has commits of its own, so OpenAgent does not update it\. Merge the new version into it/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an OpenAgent run with no package is told it cannot be updated', async () => {
  const { out, err, io } = said()
  assert.equal(await runUpdateCommand({ port: 1, env: {}, ...io }), 1)
  assert.deepEqual(out, [])
  assert.match(err.join('\n'), /Could not update OpenAgent: its package was not found/)
})

test('the dashboard that runs does the update: the command says its steps until it is back on the build, or why it failed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-update-cmd-'))
  await writeFile(join(root, 'pnpm-workspace.yaml'), '')
  await mkdir(join(root, '.git'))
  const env = await installedAt(join(root, 'packages', 'dashboard'))
  const old = 'a'.repeat(40)
  const commit = 'c'.repeat(40)
  const building: OpenAgentUpdate = { from: 'checkout', running: old, state: { step: 'building', to: commit, since: 'now' } }
  const back: OpenAgentUpdate = { from: 'checkout', running: commit, state: { step: 'idle' } }
  const failed: OpenAgentUpdate = { from: 'checkout', running: old, state: { step: 'failed', error: 'The build of ccccccc failed: `pnpm build` exited with code 1', at: 'now', log: 'error TS1', logFile: '/x.log' } }
  // What each look finds: `gone`, no answer, as while it starts again.
  const stories: { answers: (OpenAgentUpdate | 'gone')[]; code: number; out: string[]; err?: RegExp }[] = [
    // The restart seen, then gone a while, then back on the build.
    { answers: [building, building, { from: 'checkout', running: old, state: { step: 'restarting', to: commit } }, { from: 'checkout', running: old, state: { step: 'restarting', to: commit } }, 'gone', 'gone', back], code: 0, out: ['◆ Installing and building ccccccc…', '◆ Built ccccccc. OpenAgent is restarting. Sessions keep working meanwhile.', '◆ OpenAgent is back, on ccccccc.'] },
    // Started again between two looks: the new one answers at once.
    { answers: [building, back], code: 0, out: ['◆ Installing and building ccccccc…', '◆ OpenAgent is back, on ccccccc.'] },
    // Gone between two looks, the restart unseen.
    { answers: [building, 'gone', back], code: 0, out: ['◆ Installing and building ccccccc…', '◆ OpenAgent is back, on ccccccc.'] },
    // Back on what it ran.
    { answers: [building, 'gone', { from: 'checkout', running: old, state: { step: 'idle' } }], code: 1, out: ['◆ Installing and building ccccccc…'], err: /still runs aaaaaaa instead of ccccccc/ },
    // Never back.
    { answers: [building, 'gone'], code: 1, out: ['◆ Installing and building ccccccc…'], err: /did not come back on port \d+/ },
    { answers: [building, failed], code: 1, out: ['◆ Installing and building ccccccc…'], err: /exited with code 1\nerror TS1\n  The whole log: \/x\.log\n  OpenAgent stays on its current version\./ },
  ]
  for (const story of stories) {
    const calls: string[] = []
    const server = createServer((req, res) => {
      calls.push(req.url!)
      if (req.url === '/_rpc/startOpenAgentUpdate') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ret: { step: 'checking' } }))
      const answer = calls.length === 1 ? { from: 'checkout', running: old, state: { step: 'idle' } } : story.answers.length > 1 ? story.answers.shift()! : story.answers[0]!
      if (answer === 'gone') return void res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"starting"}')
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ret: answer }))
    }).listen(0, '127.0.0.1')
    await new Promise(resolve => server.once('listening', resolve))
    try {
      const { out, err, io } = said()
      const code = await runUpdateCommand({ port: (server.address() as AddressInfo).port, env, everyMs: 1, backMs: 200, ...io })
      assert.equal(calls[1], '/_rpc/startOpenAgentUpdate')
      assert.deepEqual([code, out], [story.code, story.out])
      if (story.err) assert.match(err.join('\n'), story.err)
      else assert.deepEqual(err, [])
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
  }
  await rm(root, { recursive: true, force: true })
})
