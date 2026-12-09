import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DISTRIBUTION_ENV } from '@openagt/hooks'
import { runUpdateCommand } from './update-command.js'
import type { CheckoutUpdate, UpdateStep } from './updater.js'

// `openagent --update` (#2452): an install from npm is told its installer; a checkout's dashboard
// that runs does the update and the command says its steps; with none running, the command builds.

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

test('an install from npm is told how it is updated, and nothing is done', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-update-cmd-'))
  try {
    const env = await installedAt(join(root, 'node_modules', '@openagt', 'dashboard'))
    const { out, err, io } = said()
    assert.equal(await runUpdateCommand({ port: 1, env, ...io }), 1)
    assert.deepEqual(out, [])
    assert.match(err.join('\n'), /installed from npm\. Update it with: npm i -g @openagt\/dashboard/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('with no dashboard on the port, the checkout is built here, and the next start runs it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-update-cmd-'))
  try {
    await writeFile(join(root, 'pnpm-workspace.yaml'), '')
    await mkdir(join(root, '.git'))
    const env = await installedAt(join(root, 'packages', 'dashboard'))
    const homes: string[] = []
    const updater = async (home: string) => {
      homes.push(home)
      return { read: async () => ({ commit: 'a', state: { step: 'idle' } as const }), check: async (): Promise<UpdateStep> => ({ step: 'idle' }), update: async (): Promise<UpdateStep> => ({ step: 'built', commit: 'b'.repeat(40) }), commits: async () => [] }
    }
    const { out, io } = said()
    // A port nothing listens on: one just freed.
    const server = createServer().listen(0)
    await new Promise(resolve => server.once('listening', resolve))
    const port = (server.address() as AddressInfo).port
    await new Promise(resolve => server.close(resolve))
    assert.equal(await runUpdateCommand({ port, env, updater, ...io }), 0)
    assert.deepEqual(homes, [root])
    assert.match(out.join('\n'), /No dashboard answers .* building here[\s\S]*Built bbbbbbbbb\. The next start of OpenAgent runs it\./)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the dashboard that runs does the update: the command says its steps until it is back on the build, or why it failed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openagent-update-cmd-'))
  await writeFile(join(root, 'pnpm-workspace.yaml'), '')
  await mkdir(join(root, '.git'))
  const env = await installedAt(join(root, 'packages', 'dashboard'))
  const old = 'a'.repeat(40)
  const commit = 'c'.repeat(40)
  const building: CheckoutUpdate = { commit: old, state: { step: 'building', commit, since: 'now' } }
  const back: CheckoutUpdate = { commit, state: { step: 'idle' } }
  const failed: CheckoutUpdate = { commit: old, state: { step: 'failed', error: 'The build of ccccccccc failed: `pnpm build` exited with code 1', at: 'now', log: 'error TS1', logFile: '/x.log' } }
  // What each look finds: `gone`, no answer, as while it starts again.
  const stories: { answers: (CheckoutUpdate | 'gone')[]; code: number; out: string[]; err?: RegExp }[] = [
    // The restart seen, then gone a while, then back on the build.
    { answers: [building, building, { commit: old, state: { step: 'restarting', commit } }, { commit: old, state: { step: 'restarting', commit } }, 'gone', 'gone', back], code: 0, out: ['◆ Installing and building ccccccccc…', '◆ Built ccccccccc. OpenAgent starts again into it: the sessions working now pause, and go on by themselves once it is back.', '◆ OpenAgent is back, on ccccccccc.'] },
    // Started again between two looks: the new one answers at once.
    { answers: [building, back], code: 0, out: ['◆ Installing and building ccccccccc…', '◆ OpenAgent is back, on ccccccccc.'] },
    // Gone between two looks, the restart unseen.
    { answers: [building, 'gone', back], code: 0, out: ['◆ Installing and building ccccccccc…', '◆ OpenAgent is back, on ccccccccc.'] },
    // Back on what it ran.
    { answers: [building, 'gone', { commit: old, state: { step: 'idle' } }], code: 1, out: ['◆ Installing and building ccccccccc…'], err: /OpenAgent is back on aaaaaaaaa, not ccccccccc/ },
    // Never back.
    { answers: [building, 'gone'], code: 1, out: ['◆ Installing and building ccccccccc…'], err: /did not answer again on port \d+/ },
    { answers: [building, failed], code: 1, out: ['◆ Installing and building ccccccccc…'], err: /exited with code 1\nerror TS1\n  The whole log: \/x\.log\n  OpenAgent goes on as it was\./ },
  ]
  for (const story of stories) {
    const calls: string[] = []
    const server = createServer((req, res) => {
      calls.push(req.url!)
      if (req.url === '/_rpc/startCheckoutUpdate') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ret: { step: 'checking' } }))
      const answer = calls.length === 1 ? { commit: old, state: { step: 'idle' } } : story.answers.length > 1 ? story.answers.shift()! : story.answers[0]!
      if (answer === 'gone') return void res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"starting"}')
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ret: answer }))
    }).listen(0, '127.0.0.1')
    await new Promise(resolve => server.once('listening', resolve))
    try {
      const { out, err, io } = said()
      const code = await runUpdateCommand({ port: (server.address() as AddressInfo).port, env, everyMs: 1, backMs: 200, ...io })
      assert.equal(calls[1], '/_rpc/startCheckoutUpdate')
      assert.deepEqual([code, out], [story.code, story.out])
      if (story.err) assert.match(err.join('\n'), story.err)
      else assert.deepEqual(err, [])
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
  }
  await rm(root, { recursive: true, force: true })
})
