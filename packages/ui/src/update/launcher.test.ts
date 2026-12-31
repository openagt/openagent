import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { launch, LAUNCHER_BRANCHES_ENV, LAUNCHER_ENV, RESTART_CODE, RESTARTED_ENV } from './launcher.js'

// The launcher (#2452): the dashboard runs as its child, from the folder the checkout points at,
// started again when it ends to be, into whatever the checkout points at then.

/** A dashboard's process that ends with the next of `codes` once it is started. */
function dashboards(codes: number[]) {
  const started: { args: string[]; env: NodeJS.ProcessEnv }[] = []
  const spawn = ((_node: string, args: string[], opts: { env: NodeJS.ProcessEnv }) => {
    started.push({ args, env: opts.env })
    const child = Object.assign(new EventEmitter(), { kill: () => true })
    const code = codes.shift()
    setImmediate(() => child.emit('exit', code, null))
    return child
  }) as never
  return { spawn, started }
}

test('the launcher starts the dashboard from the folder the checkout points at, again after an update, and ends with its code', async () => {
  const { spawn, started } = dashboards([RESTART_CODE, 0])
  const folders = ['/home/me/openagent', '/home/me/.local/state/openagent/builds/0f1e2d3c4b5a/abc']
  const code = await launch({ home: '/home/me/openagent', script: '/home/me/openagent/packages/dashboard/dist/bin.js', argv: ['--port', '4300'], spawn, folder: async () => folders.shift()! })
  assert.equal(code, 0)
  assert.deepEqual(
    started.map(one => one.args),
    [
      ['/home/me/openagent/packages/dashboard/dist/bin.js', '--port', '4300'],
      ['/home/me/.local/state/openagent/builds/0f1e2d3c4b5a/abc/packages/dashboard/dist/bin.js', '--port', '4300'],
    ],
  )
  assert.ok(started.every(one => one.env[LAUNCHER_ENV] === '/home/me/openagent'), 'the dashboard knows its launcher, and starts none of its own')
  assert.ok(started.every(one => one.env[LAUNCHER_BRANCHES_ENV] === '1'), 'and that it runs the build of a branch the owner picked (#2855)')
  assert.deepEqual(started.map(one => one.env[RESTARTED_ENV]), [undefined, '1'], 'and whether somebody just typed `openagent`, or an update started it again')
})

test('a dashboard that fails to start is not started again: its code is the command’s', async () => {
  const { spawn, started } = dashboards([1])
  assert.equal(await launch({ home: '/c', script: '/c/bin.js', argv: [], spawn, folder: async () => '/c' }), 1)
  assert.equal(started.length, 1)
})
