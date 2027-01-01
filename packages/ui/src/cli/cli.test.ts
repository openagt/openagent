import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { Server, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DISTRIBUTION_ENV } from '@openagt/plugins'
import { parseArgs, printStartupFooter, runCli, type CliIO } from './cli.js'
import { openagentPackage, openagentVersion } from '../version.js'

/** The distribution these tests serve the dashboard with, which lists no package. The package its file is in is this one. */
const DISTRIBUTION = fileURLToPath(new URL('../test-distribution.js', import.meta.url))
process.env[DISTRIBUTION_ENV] = DISTRIBUTION


/** `openagent`, as a distribution runs it. */
const cli = (argv: string[], io: CliIO): Promise<number> => runCli(argv, { distribution: DISTRIBUTION, io })

function capture(): { io: CliIO; out: string[]; err: string[] } {
  const out: string[] = []
  const err: string[] = []
  return { io: { out: l => out.push(l), err: l => err.push(l) }, out, err }
}

test('parseArgs keeps four options and no verbs (D4)', () => {
  assert.deepEqual(parseArgs([]), { help: false, version: false })
  assert.equal(parseArgs(['--help']).help, true)
  assert.equal(parseArgs(['-v']).version, true)
  assert.equal(parseArgs(['--port', '0']).port, 0)
  assert.equal(parseArgs(['--update']).update, true)
  // The command runs no agent (#1774): the old process API is a usage error like any other
  // unknown option, and so is a bare word, what used to be an intent or a verb.
  assert.match(parseArgs(['--agent', '/tmp/s.json']).error!, /unknown/)
  assert.match(parseArgs(['--autopilot']).error!, /unknown option/)
  assert.match(parseArgs(['a blog app']).error!, /unknown command/)
  assert.match(parseArgs(['--port', 'x']).error!, /--port/)
})

test("OpenAgent's package is the one its distribution's file is in, and its version that package's, `unknown` when it says none (#312)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openagent-package-'))
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@acme/openagent', version: '1.2.3' }))
    assert.deepEqual(openagentPackage({ [DISTRIBUTION_ENV]: join(dir, 'dist', 'distribution.js') }), { name: '@acme/openagent', version: '1.2.3', dir })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  // This package says none: in the repository, only the dashboard's does. That must not look like a plausible version, such as `0.0.0`.
  assert.deepEqual(openagentPackage(), { name: '@openagt/ui', version: 'unknown', dir: fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '') })
  assert.equal(openagentVersion(), 'unknown')
  assert.equal(openagentPackage({}), undefined, 'no distribution handed down: no package')
  assert.equal(openagentPackage({ [DISTRIBUTION_ENV]: '/no/such/folder/distribution.js' }), undefined, 'none above its file')
})

test("runCli --version prints the version of the distribution's package (#312)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openagent-version-'))
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@acme/openagent', version: '1.2.3' }))
    await mkdir(join(dir, 'dist'))
    const { io, out } = capture()
    assert.equal(await runCli(['--version'], { distribution: join(dir, 'dist', 'distribution.js'), io }), 0)
    assert.deepEqual(out, ['1.2.3'])
    assert.equal(process.env[DISTRIBUTION_ENV], join(dir, 'dist', 'distribution.js'), 'handed down to what the dashboard starts')
  } finally {
    process.env[DISTRIBUTION_ENV] = DISTRIBUTION
    await rm(dir, { recursive: true, force: true })
  }
})

test("--uninstall hands the words typed with it to the distribution's install, and the help names it only where there is one", async () => {
  const handed: string[][] = []
  const uninstall = async (argv: string[]): Promise<number> => (handed.push(argv), 7)
  const { io, out } = capture()
  assert.equal(await runCli(['--uninstall'], { distribution: DISTRIBUTION, io, uninstall }), 7)
  assert.equal(await runCli(['--port', '1', '--uninstall', '--help'], { distribution: DISTRIBUTION, io, uninstall }), 7)
  assert.deepEqual(handed, [[], ['--port', '1', '--help']])
  assert.equal(await runCli(['--help'], { distribution: DISTRIBUTION, io, uninstall }), 0)
  assert.match(out.join('\n'), /--uninstall +Uninstall OpenAgent from this computer/)
  const without = capture()
  assert.equal(await cli(['--help'], without.io), 0)
  assert.doesNotMatch(without.out.join('\n'), /--uninstall/)
  assert.equal(await cli(['--uninstall'], without.io), 2, 'a distribution with no install has no --uninstall')
  assert.match(without.err.join('\n'), /unknown option/)
})

test("a module's words run with what is typed after them and the help names them; --uninstall asks every module first, and each removes its own before the install, which a failure stops", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openagent-cli-'))
  const distribution = join(dir, 'distribution.mjs')
  const installed: string[][] = []
  const acme: { kept: string; handed: string[][]; refuse?: string; fail?: string; installed: string[][]; removed: number[] } = { kept: dir, handed: [], installed, removed: [] }
  Object.assign(globalThis, { acme })
  await writeFile(
    distribution,
    `export default [{ module: { name: 'acme', ui: {
  commands: [{ name: 'vm', about: 'The VM of acme.', run: async argv => (globalThis.acme.handed.push(argv), 5) }],
  uninstall: { keeps: () => [{ path: globalThis.acme.kept, holds: 'plans of acme' }], check: async () => globalThis.acme.refuse, remove: async () => { if (globalThis.acme.fail) throw new Error(globalThis.acme.fail); globalThis.acme.removed.push(globalThis.acme.installed.length) } },
} } }]
`,
  )
  try {
    const { io: lines, out, err } = capture()
    const asked: string[] = []
    const io: CliIO = { ...lines, ask: async question => (asked.push(question), undefined) }
    const uninstall = async (argv: string[]): Promise<number> => (installed.push(argv), 0)
    assert.equal(await runCli(['vm', 'resize', '--memory', '8'], { distribution, io }), 5)
    assert.deepEqual(acme.handed, [['resize', '--memory', '8']])
    assert.equal(await runCli(['--help'], { distribution, io }), 0)
    assert.match(out.join('\n'), /openagent vm +The VM of acme\./)
    assert.equal(await runCli(['nope'], { distribution, io }), 2, 'a word no module adds is unknown')
    assert.match(err.join('\n'), /unknown command/)
    acme.refuse = 'Delete the VM first.'
    assert.equal(await runCli(['--uninstall'], { distribution, io, uninstall }), 1)
    assert.deepEqual([installed, acme.removed], [[], []], 'nothing is touched')
    assert.match(err.join('\n'), /Delete the VM first\./)
    delete acme.refuse
    assert.equal(await runCli(['--uninstall', '--help'], { distribution, io, uninstall }), 0)
    assert.deepEqual(acme.removed, [], "its help is the install's alone")
    acme.fail = 'sudo did not take the password'
    assert.equal(await runCli(['--uninstall'], { distribution, io, uninstall }), 1)
    assert.deepEqual(installed, [['--help']], 'OpenAgent stays, so that it can run again')
    assert.match(err.join('\n'), /acme could not remove what it put on this computer: sudo did not take the password\n.*run `openagent --uninstall` again/)
    delete acme.fail
    assert.equal(await runCli(['--uninstall'], { distribution, io, uninstall: async () => 3 }), 3)
    assert.deepEqual(asked, [], 'while OpenAgent is installed, nobody is asked to delete what it kept')
    acme.removed.length = 0
    assert.equal(await runCli(['--uninstall'], { distribution, io, uninstall }), 0)
    assert.match(out.join('\n'), /plans of acme/, 'what the module keeps is named, once OpenAgent is off')
    assert.equal(asked.length, 1)
    assert.deepEqual([installed, acme.removed], [[['--help'], []], [1]], 'the module removed its own before the install ran')
  } finally {
    process.env[DISTRIBUTION_ENV] = DISTRIBUTION
    Reflect.deleteProperty(globalThis, 'acme')
    await rm(dir, { recursive: true, force: true })
  }
})

test('parseArgs flags unknown options and bad values', () => {
  assert.match(parseArgs(['--nope']).error!, /unknown option/)
  assert.match(parseArgs(['--port', '-1']).error!, /--port/)
  assert.match(parseArgs(['--port']).error!, /--port/)
  assert.match(parseArgs(['--port', '65536']).error!, /--port/)
  assert.match(parseArgs(['--port', '']).error!, /--port/)
  assert.equal(parseArgs(['--port', '65535']).port, 65535)
  assert.match(parseArgs(['--host', '0.0.0.0']).error!, /unknown option: --host/) // the first unreadable thing is the one told
  // Every flag that configured a session is gone: the command runs no agent, and what a session needs
  // is the sessions package's business (#2394).
  for (const gone of ['--agent', '--scope', '--max-passes', '--max-cost', '--permission-mode', '--driver', '--run-on']) {
    assert.match(parseArgs([gone]).error!, /unknown option/, gone)
  }
})

test('runCli --help prints usage and exits 0', async () => {
  const { io, out } = capture()
  const code = await cli(['--help'], io)
  assert.equal(code, 0)
  assert.match(out.join('\n'), /Usage:\n  openagent /)
})

test('runCli usage error exits 2', async () => {
  const { io, err } = capture()
  assert.equal(await cli(['--bogus'], io), 2)
  assert.deepEqual(err, ['unknown option: --bogus\nRun `openagent --help` for usage.'])
})

// The CLI is foreground-only, so there is no `--daemon`, no `stop`, and no background dashboard
// for a bare `openagent` to defer to. Bare `openagent` binds a port and blocks until Ctrl-C, which
// is `runOpenAgent`'s own contract, covered in openagent.test.ts rather than here.
test('runCli rejects the retired flags and verbs as usage errors (D4/D4b)', async () => {
  // The verbs go with the flags: the dashboard is where a session, a doctor report and a copy
  // cleanup are asked for, and Ctrl-C is how the foreground dashboard is stopped.
  for (const argv of [['--daemon'], ['--daemon-serve'], ['stop'], ['doctor'], ['maintain'], ['worktrees'], ['prompt', 'hi']]) {
    const { io } = capture()
    assert.equal(await cli(argv, io), 2, `${argv.join(' ')} is not a command`)
  }
})

test('the startup footer prints the version, and asks npm nothing: Settings says whether an update is out (#312)', () => {
  const { io, out } = capture()
  printStartupFooter(io)
  assert.deepEqual(out, [`◆ OpenAgent v${openagentVersion()}`])
})

/** A server on an ephemeral port of this computer, answering with `listener`: what holds the port a second `openagent` is given. */
async function holdPort(listener: RequestListener, port = 0): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer(listener)
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  return { port: (server.address() as AddressInfo).port, close: () => new Promise(resolve => server.close(() => resolve())) }
}

/** Run `body` with the registry in a throwaway folder: the dashboard's start reads and writes it before it binds. */
async function withConfig(body: () => Promise<void>): Promise<void> {
  const before = process.env.XDG_CONFIG_HOME
  const dir = await mkdtemp(join(tmpdir(), 'openagent-cli-'))
  process.env.XDG_CONFIG_HOME = dir
  try {
    await body()
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(dir, { recursive: true, force: true })
  }
}

test('a second run hands its repository to the dashboard on the port, prints the address the page shows, and ends (#2141)', async () => {
  const asked: unknown[] = []
  const running = await holdPort((req, res) => {
    let body = ''
    req.on('data', chunk => (body += chunk))
    req.on('end', () => {
      asked.push({ path: req.url, args: JSON.parse(body) })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ret: { version: openagentVersion(), project: { ok: true, id: 'gemstack-st99l0', path: '/code/gemstack', added: true, address: 'gemstack' } } }))
    })
  })
  try {
    await withConfig(async () => {
      const { io, out, err } = capture()
      assert.equal(await cli(['--port', String(running.port)], io), 0, err.join('\n'))
      const url = `http://127.0.0.1:${running.port}`
      assert.deepEqual(out, [`◆ dashboard already running: ${url}`, '◆ project added: /code/gemstack', `◆ project: ${url}/gemstack/new`])
      // Asked first whether a dashboard answers; then run from inside this repository: that is the folder handed over.
      assert.equal(asked.length, 2)
      assert.match(JSON.stringify(asked[1]), /"path":"\/_rpc\/sendStartedAgain","args":\["\/[^"]+"\]/)
    })
  } finally {
    await running.close()
  }
})

test('what a distribution prepares is done with the port held, before the dashboard is up; not by an `openagent` that finds another on the port', async () => {
  const taken = await holdPort(() => {})
  try {
    await withConfig(async () => {
      const prepare = async (): Promise<void> => assert.fail('another OpenAgent is at work on these files')
      assert.equal(await runCli(['--port', String(taken.port)], { distribution: DISTRIBUTION, io: capture().io, prepare }), 1)
    })
  } finally {
    await taken.close()
  }
  await withConfig(async () => {
    const { io, out, err } = capture()
    const prepare = async (): Promise<void> => {
      assert.deepEqual(out, [], 'no dashboard is up')
      await assert.rejects(holdPort(() => {}, taken.port), { code: 'EADDRINUSE' })
      throw new Error('a file could not be read')
    }
    assert.equal(await runCli(['--port', String(taken.port)], { distribution: DISTRIBUTION, io, prepare }), 1)
    assert.deepEqual(err, ['could not start the dashboard: a file could not be read'])
  })
})

test('a dashboard that may not have its port, or not write its folder, says which and what to do; any other reason is said as it is', async t => {
  let why = new Error('no room left')
  t.mock.method(Server.prototype, 'listen', function (this: Server) {
    process.nextTick(() => this.emit('error', why))
    return this
  })
  const says = async (error: Error) => {
    why = error
    const { io, err } = capture()
    await withConfig(async () => assert.equal(await cli(['--port', '80'], io), 1))
    return err.join('\n')
  }
  const refused = (more: object) => Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES', ...more })
  assert.equal(await says(why), 'could not start the dashboard: no room left')
  assert.equal(await says(refused({ syscall: 'listen' })), 'could not start the dashboard: your user is not allowed to use port 80. Pass --port <n> with a port from 1024 up.')
  assert.equal(await says(refused({ syscall: 'mkdir', path: '/home/me/.openagent-sessions' })), 'could not start the dashboard: your user is not allowed to write /home/me/.openagent-sessions. Give it write access there, then run this again.')
})

test('a port held by a program that never answers is said to be taken, within seconds', { timeout: 10_000 }, async () => {
  const silent = await holdPort(() => {})
  try {
    await withConfig(async () => {
      const { io, err } = capture()
      assert.equal(await cli(['--port', String(silent.port)], io), 1)
      assert.deepEqual(err, [`could not start the dashboard: port ${silent.port} is taken by another program. Pass --port <n> to use another one.`])
    })
  } finally {
    await silent.close()
  }
})

test('a port another program holds is said to be taken, with what to do (#2141)', async () => {
  const other = await holdPort((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<html>a dev server</html>'))
  try {
    await withConfig(async () => {
      const { io, err } = capture()
      assert.equal(await cli(['--port', String(other.port)], io), 1)
      assert.deepEqual(err, [`could not start the dashboard: port ${other.port} is taken by another program. Pass --port <n> to use another one.`])
    })
  } finally {
    await other.close()
  }
})

test('Ctrl+C ends the dashboard with a line that says it stopped', async () => {
  // Outside a repository, so no project is added; npm is not asked whether a newer version is out.
  const dir = await mkdtemp(join(tmpdir(), 'openagent-cli-'))
  const cwd = process.cwd()
  const fetchBefore = globalThis.fetch
  globalThis.fetch = (input, init) => (String(input).startsWith('https://registry.npmjs.org/') ? Promise.reject(new Error('offline')) : fetchBefore(input, init))
  process.chdir(dir)
  try {
    await withConfig(async () => {
      const { io, out, err } = capture()
      const listening = process.listenerCount('SIGINT')
      // Pressed once the dashboard waits for it, which is after it has started its services.
      const pressCtrlC = (line: string): void => {
        io.out(line)
        if (!line.startsWith('◆ dashboard running: ')) return
        const press = setInterval(() => {
          if (process.listenerCount('SIGINT') === listening) return
          clearInterval(press)
          process.emit('SIGINT')
        }, 50)
      }
      assert.equal(await cli(['--port', '0'], { ...io, out: pressCtrlC }), 0, err.join('\n'))
      assert.equal(out.at(-1), '◆ dashboard stopped.')
    })
  } finally {
    process.chdir(cwd)
    globalThis.fetch = fetchBefore
    await rm(dir, { recursive: true, force: true })
  }
})
