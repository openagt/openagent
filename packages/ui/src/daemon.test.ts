import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { mkdtemp, writeFile, rm, mkdir, readdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createPlugins, defineModule, OPENAGENT_DIR } from '@openagt/plugins'
import { createApp } from './app.js'
import type { AppContext, UiPlugin } from './plugin.js'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import { FRESH_WAIT_MS, forgetKept, keptRead } from './dashboard/kept-reads.js'
import { runDaemon, type DaemonState, type RunDaemonOptions } from './daemon.js'
import { handDownTestDistribution } from './test-distribution.js'

handDownTestDistribution()

/**
 * Start a daemon and wait until it reports where it bound. The CLI is foreground-only, so there
 * is no liveness file to poll: `onListening` is the only way a caller learns the port. It has
 * no modules, unless the test gives its own.
 *
 * The daemon's own promise comes back too — it resolves on shutdown, so abort the signal and
 * await it before the test removes the workspace underneath it.
 */
async function startDaemon(opts: RunDaemonOptions): Promise<{ done: Promise<unknown>; state: DaemonState }> {
  let report!: (state: DaemonState) => void
  let fail!: (err: unknown) => void
  const listening = new Promise<DaemonState>((resolvePromise, rejectPromise) => {
    report = resolvePromise
    fail = rejectPromise
  })
  const done = runDaemon({ app: createApp(createPlugins([])), ...opts, onListening: state => report(state) })
  // runDaemon only settles on shutdown, so it is never awaited here. Settling *before* it binds
  // means it failed to come up: forward that, or `listening` would hang the test forever.
  void done.then(
    () => fail(new Error('the daemon exited before it bound')),
    (err: unknown) => fail(err),
  )
  return { done, state: await listening }
}
import { listProjects } from './distribution-app.js'
import { projectId } from '@openagt/projects'

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** Fake an activated workspace: the install-written ignore file is the activation marker (#1600). */
async function activate(cwd: string): Promise<void> {
  await mkdir(join(cwd, OPENAGENT_DIR), { recursive: true })
  await writeFile(join(cwd, OPENAGENT_DIR, '.gitignore'), '*\n')
}

async function tmpWorkspace(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'openagent-daemon-'))
  await activate(cwd)
  return cwd
}

// Point the registry and this computer's settings (the list of projects among them) at a throwaway
// config dir under the workspace, so tests never touch the real $HOME and clean up with the
// workspace. The settings' store reads the process's own environment. Returns the env the daemon
// reads the rest from.
async function configEnv(cwd: string): Promise<NodeJS.ProcessEnv> {
  const dir = join(cwd, 'cfg')
  await mkdir(dir, { recursive: true })
  process.env.XDG_CONFIG_HOME = dir
  return { ...process.env }
}

test('runDaemon serves the dashboard, and shuts down when the signal aborts', async () => {
  const cwd = await tmpWorkspace()
  const env = await configEnv(cwd)
  const ac = new AbortController()
  try {
    const { done, state } = await startDaemon({ port: 0, signal: ac.signal, env })
    assert.equal(state.pid, process.pid)
    assert.match(state.url, /^http:\/\/127\.0\.0\.1:\d+$/)

    // The dashboard's static shell is served.
    const res = await fetch(state.url)
    assert.equal(res.status, 200)
    assert.match(await res.text(), /id="root"/)

    // Ctrl-C closes everything: the daemon runs in the foreground and owns nothing beyond itself.
    ac.abort()
    await done
    await assert.rejects(fetch(state.url)) // the port is free again
  } finally {
    ac.abort()
    await rm(cwd, { recursive: true, force: true })
  }
})

test("the modules' own work starts once the dashboard listens, told its address, and stops while it still answers", async () => {
  const cwd = await tmpWorkspace()
  const env = await configEnv(cwd)
  const ac = new AbortController()
  const started: (string | undefined)[] = []
  let answeredAtStop: number | undefined
  let url = ''
  const lifecycle = {
    started: (app: AppContext) => void started.push(app.url),
    stopping: async () => {
      answeredAtStop = (await fetch(url)).status
    },
  }
  const app = createApp(createPlugins([{ module: defineModule<UiPlugin>({ name: 'fake-module', ui: { lifecycle } }) }]))
  try {
    const { done, state } = await startDaemon({ port: 0, signal: ac.signal, env, app })
    url = state.url
    // Started once the dashboard listens: never a reason the address came late.
    for (let i = 0; i < 250 && started.length === 0; i++) await sleep(20)
    // Told where OpenAgent is.
    assert.deepEqual(started, [state.url])
    ac.abort()
    await done
    assert.equal(answeredAtStop, 200, "the modules' work stops first, before the dashboard closes")
  } finally {
    ac.abort()
    await rm(cwd, { recursive: true, force: true })
  }
})

test('a pull request that moved is never answered by what was read before it, with no page open to be told of it: "Waiting on human" read on it is waited for, as the session\'s own page is (#2619 waited 15 s)', async () => {
  const cwd = await tmpWorkspace()
  const env = await configEnv(cwd)
  const ac = new AbortController()
  const listeners = new Set<() => void>()
  const requests = { read: () => [], onMoved: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)) }
  const app = createApp(createPlugins([{ module: defineModule<SessionPlugin>({ name: 'fake-host', sessions: { requests } }) }]))
  try {
    const { done } = await startDaemon({ port: 0, signal: ac.signal, env, app })
    await keptRead('waiting', async () => 'open')
    assert.equal(await keptRead('waiting', () => new Promise<string>(() => {})), 'open', 'nothing moved: the kept answer stands in for a slow read')
    listeners.forEach(moved => moved())
    assert.equal(await keptRead('waiting', () => new Promise<string>(resolve => setTimeout(() => resolve('merged'), FRESH_WAIT_MS * 2))), 'merged')
    ac.abort()
    await done
    assert.equal(listeners.size, 0)
  } finally {
    ac.abort()
    forgetKept()
    await rm(cwd, { recursive: true, force: true })
  }
})

test("a SIGTERM, a service's stop, stops the modules, the runs pausing, the dashboard closed first; Ctrl+C stops them as before, the runs left at work (#2452)", async () => {
  for (const [signal, pause] of [['SIGTERM', true], ['SIGINT', false]] as const) {
    const cwd = await tmpWorkspace()
    const env = await configEnv(cwd)
    let url = ''
    const told: { pause: boolean | undefined; answered: boolean }[] = []
    let up!: () => void
    const started = new Promise<void>(resolve => (up = resolve))
    const lifecycle = {
      started: () => up(),
      stopping: async (how?: { pause: boolean }) => {
        const answered = await fetch(url).then(() => true, () => false)
        told.push({ pause: how?.pause, answered })
      },
    }
    const app = createApp(createPlugins([{ module: defineModule<UiPlugin>({ name: 'fake-module', ui: { lifecycle } }) }]))
    try {
      const { done, state } = await startDaemon({ port: 0, env, app })
      url = state.url
      // The daemon hears its signals once its modules started.
      await started
      await sleep(50)
      process.emit(signal)
      assert.equal(await done, 'stopped')
      assert.deepEqual(told, [{ pause, answered: !pause }], signal)
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  }
})

test('runDaemon comes up in a folder that is no project, and leaves nothing in it', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'openagent-daemon-'))
  const env = await configEnv(cwd)
  const ac = new AbortController()
  try {
    const { done, state } = await startDaemon({ port: 0, signal: ac.signal, env })
    assert.equal((await fetch(state.url)).status, 200)
    ac.abort()
    await done
    assert.deepEqual(await readdir(cwd), ['cfg'], 'no .openagent of its own')
  } finally {
    ac.abort()
    await rm(cwd, { recursive: true, force: true })
  }
})

test('a stop ends at its deadline however long a step takes, a module\'s own stop too, and what is left of it goes on behind (#2141)', async () => {
  const cwd = await realpath(await tmpWorkspace())
  const env = await configEnv(cwd)
  const logged: string[] = []
  const original = console.log
  console.log = (...args: unknown[]) => void logged.push(args.map(String).join(' '))
  // A module whose own work takes longer to stop than the stop may take.
  const app = createApp(createPlugins([{ module: defineModule<UiPlugin>({ name: 'fake-module', ui: { lifecycle: { stopping: () => sleep(3_000) } } }) }]))
  const ac = new AbortController()
  try {
    const { done, state } = await startDaemon({ port: 0, signal: ac.signal, env, app, shutdownDeadlineMs: 1_000 })
    const stopping = Date.now()
    ac.abort()
    await done
    assert.ok(Date.now() - stopping < 2_500, "not held by the module's stop")
    assert.ok(logged.some(line => line.includes("stopped without waiting for the modules' own work")), logged.join('\n'))
    // The rest of the stop goes on once the module is done: the dashboard closes, the port is free again.
    let free = false
    for (let i = 0; i < 100 && !free; i++) {
      free = await fetch(state.url).then(() => false, () => true)
      if (!free) await sleep(100)
    }
    assert.ok(free, 'the port is free again')
  } finally {
    console.log = original
    ac.abort()
    await rm(cwd, { recursive: true, force: true })
  }
})

test('the dashboard adds no folder by itself, not even its own start folder, so a removed project stays removed', async () => {
  const cwd = await tmpWorkspace() // activated, as a project that was added and then removed still is
  const env = await configEnv(cwd)
  const ac = new AbortController()
  try {
    const { done } = await startDaemon({ port: 0, signal: ac.signal, env })
    assert.deepEqual(await listProjects(), [])
    ac.abort()
    await done
  } finally {
    ac.abort()
    await rm(cwd, { recursive: true, force: true })
  }
})

test('the repository the caller starts in is added once the dashboard listens, by the module that keeps the list of projects; started again inside it, it is the project already there; outside a repository there is none', async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'openagent-daemon-add-')))
  const cfg = await realpath(await mkdtemp(join(tmpdir(), 'openagent-daemon-add-cfg-')))
  const own = { XDG_CONFIG_HOME: cfg }
  const before = Object.fromEntries(Object.keys(own).map(key => [key, process.env[key]]))
  Object.assign(process.env, own)
  // The daemon reads the list through the distribution handed down: its environment has it.
  const env = { ...process.env }
  await mkdir(join(folder, 'src'))
  execFileSync('git', ['init', '-q'], { cwd: folder })
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'openagent-daemon-outside-')))
  const told: ({ id: string; path: string; added: boolean; address: string } | undefined)[] = []
  // The modules are told of the project added (`ui.lifecycle`): a scheduler starts with it.
  const added: string[] = []
  const app = createApp(createPlugins([{ module: defineModule<UiPlugin>({ name: 'fake-module', ui: { lifecycle: { projectAdded: project => void added.push(project.dir) } } }) }]))
  try {
    // Aborted as soon as it listens: the add comes before the daemon waits, so it has run once it is done.
    for (const project of [folder, join(folder, 'src'), outside]) {
      const ac = new AbortController()
      const { done } = await startDaemon({ port: 0, signal: ac.signal, env, app, project, onProject: started => told.push(started) })
      ac.abort()
      await done
    }
    const id = projectId(folder)
    const address = id.slice(0, id.lastIndexOf('-')) // the folder's name, as the id writes it
    assert.deepEqual(told, [{ id, path: folder, added: true, address }, { id, path: folder, added: false, address }, undefined])
    assert.deepEqual((await listProjects()).map(project => project.id), [id])
    assert.deepEqual(added, [folder], 'told once: the second start finds it on the list')
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(folder, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
    await rm(cfg, { recursive: true, force: true })
  }
})
