import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { foldersOf } from '@openagt/local-data'
import { projectId } from '@openagt/plugins'
import type { Status } from '@openagt/scheduled-agents'
import { makeFixtureRepo } from './fixture.js'

const BIN = fileURLToPath(new URL('./small-collection-bin.js', import.meta.url))

test('OpenAgent runs any collection of modules, with those they depend on (#3284): projects and GitHub replies bring Automations, skills, sessions, branches and GitHub, and no other', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'openagent-small-')))
  const shop = join(home, 'shop')
  const config = join(home, '.config')
  await mkdir(shop)
  await mkdir(join(home, 'tmp'))
  await makeFixtureRepo(shop, { 'README.md': '# shop\n' }, { origin: join(home, 'origin.git'), folders: foldersOf({ XDG_CONFIG_HOME: config }) })
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('OPENAGENT_') && name !== 'OPENAGENT_SESSION_ID'))
  const cli = spawn(process.execPath, [BIN, '--port', '0'], { cwd: home, env: { ...own, HOME: home, XDG_CONFIG_HOME: config, TMPDIR: join(home, 'tmp') }, stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = once(cli, 'exit')
  try {
    const said: string[] = []
    const url = await new Promise<string>((resolve, reject) => {
      for (const stream of [cli.stdout, cli.stderr]) {
        createInterface({ input: stream }).on('line', line => {
          said.push(line)
          const bound = /dashboard running: (\S+)/.exec(line)
          if (bound) resolve(bound[1]!)
        })
      }
      void exited.then(() => reject(new Error(`it exited before it served:\n${said.join('\n')}`)))
    })
    const call = async <T>(name: string, ...args: unknown[]): Promise<T> => {
      const response = await fetch(`${url}/_rpc/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(args) })
      assert.equal(response.ok, true, `${name}: HTTP ${response.status}`)
      return ((await response.json()) as { ret: T }).ret
    }
    const callPart = async <T>(pkg: string, name: string, project: string | null, input: object): Promise<T> => {
      const answer = await call<{ ok: true; output: T } | { ok: false; error: string }>(`${encodeURIComponent(pkg)}/${name}`, project, input)
      assert.ok(answer.ok, JSON.stringify(answer))
      return answer.output
    }
    const id = projectId(shop)
    // `openagent` typed in the folder while it runs already: the projects module puts it on the list.
    assert.deepEqual((await call<{ project?: unknown }>('sendStartedAgain', shop)).project, { ok: true, id, path: shop, added: true, address: 'shop' })
    assert.deepEqual(await call('sendSwitchPlugin', 'github-auto-reply', true, id), { ok: true })
    const modules = await call<{ package: string; projects: string[]; computer?: true }[]>('onModules')
    assert.deepEqual(modules.map(module => [module.package, module.computer === true ? 'computer' : module.projects]), [
      ['@openagt/projects', 'computer'],
      ['@openagt/sessions', 'computer'],
      ['@openagt/git-branches', [id]],
      ['@openagt/github', [id]],
      ['@openagt/github-auto-reply', [id]],
      ['@openagt/scheduled-agents', [id]],
      ['@openagt/skills', [id]],
    ])
    assert.equal((await fetch(url)).status, 200)
    // Automations came with it and works: the plugin's automation is on.
    const status = await callPart<Status>('@openagt/scheduled-agents', 'status', id, {})
    assert.deepEqual(status.schedule.map(row => [row.automation, row.withPlugin]), [['reply', 'GitHub replies']])
    assert.deepEqual(Object.keys(status.switches ?? {}), ['reply'])
  } finally {
    cli.kill('SIGINT')
    await exited
    await rm(home, { recursive: true, force: true, maxRetries: 10 })
  }
})
