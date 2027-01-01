import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { chmod, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { uptime } from 'node:os'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { readTeam, teamPath } from '@openagt/team'
import { VM_ADDRESS } from './address.js'
import { changeSafety, readSafety } from './safety.js'
import { DASHBOARD_PORT, answersAt, until } from '@openagt/install'
import { INSTALL_SCRIPT, UNPUSHED_SCRIPT, reachScript, switchPluginOn, unpushedIn, type Unpushed } from './in-vm.js'
import { createVm, fetchLima, inVm, lima, limaEnv, limaRelease, limactl, readVm, type LimaVm } from './lima.js'
import { QEMU, linuxNeeds, macNeeds, type Needs } from './needs.js'
import { qemuScript } from './network.js'
import { VM, vmPlaces, type VmPlaces } from './places.js'
import { vmService, type VmProgram, type VmService } from './service.js'
import { roomOf } from './room.js'
import { wrongSize, type Room, type VmSize } from './size.js'
import { vmTemplate } from './template.js'

// The VM on its computer: set up, started, stopped, resized and deleted, by Settings › Safe and
// by `openagent vm` alike. Whether it is on is the computer's word (`readSafety`); how it stands
// is asked of Lima each time, so both say the same. One thing is done with it at a time, and how
// that goes is in a file, so Settings › Safe follows what a terminal started.

/** What can be done with the VM. */
export type Doing = 'set up' | 'start' | 'stop' | 'resize' | 'delete'

/** The steps of the set-up, in their order, as the person reads them. */
export const STEPS = {
  needs: 'Installing what the VM needs',
  lima: 'Downloading Lima, which runs the VM',
  create: 'Downloading Linux and making the VM',
  start: 'Starting the VM',
  openagent: 'Installing OpenAgent in the VM',
  closed: "Checking that the VM can't reach programs on this computer",
} as const
export type Step = keyof typeof STEPS

/** How something done with the VM goes: under way while its process lives and it did not fail. */
interface Work {
  doing: Doing
  pid: number
  /** When it began: a process of before the computer's last start is gone, whatever has its number now. */
  since: number
  step?: Step
  /** Why it failed, in words: said until the next thing is done. */
  failed?: string
}

/** The VM as Settings › Safe and the command say it. */
export interface VmState {
  /** Whether this computer has one, and whether it is to run. */
  vm: 'none' | 'on' | 'off'
  /** Whether the OpenAgent in it answers. */
  answers: boolean
  size?: VmSize
  doing?: { what: Doing; step?: Step }
  failed?: { what: Doing; words: string }
}

/** What the VM is run with; a test gives its own. */
export interface Machine {
  platform: NodeJS.Platform
  places: VmPlaces
  service: VmService
  needs: () => Promise<Needs | undefined>
  /** What makes the VM's network, before it is made: on Linux, the program QEMU is started through. */
  network: () => Promise<void>
  fetchLima: (places: VmPlaces) => Promise<void>
  read: () => Promise<LimaVm | undefined>
  create: (template: string) => Promise<void>
  lima: (args: readonly string[], timeoutMs?: number) => Promise<string>
  inVm: (script: string, timeoutMs?: number) => Promise<string>
  answers: () => Promise<boolean>
  /** Switch this plugin on in the VM's OpenAgent, as its Settings › Plugins does: why not, in words, or nothing once it is on. */
  switchOn: () => Promise<string | undefined>
  room: () => Promise<Room>
}

const MINUTE = 60_000

export function thisMachine(places: VmPlaces = vmPlaces()): Machine {
  return {
    platform: process.platform,
    places,
    service: vmService,
    needs: async () => (process.platform === 'linux' ? linuxNeeds() : process.platform === 'darwin' ? macNeeds() : undefined),
    network: async () => (process.platform === 'linux' ? writeQemu(places) : undefined),
    fetchLima,
    read: () => readVm(places),
    create: template => createVm(template, places),
    lima: (args, timeoutMs) => lima(args, { places, ...(timeoutMs !== undefined ? { timeoutMs } : {}) }),
    inVm: (script, timeoutMs) => inVm(script, { places, ...(timeoutMs !== undefined ? { timeoutMs } : {}) }),
    answers: () => answersAt(`http://${VM_ADDRESS}:${DASHBOARD_PORT}/`),
    switchOn: () => switchPluginOn(`http://${VM_ADDRESS}:${DASHBOARD_PORT}`, 'safe'),
    room: async () => roomOf(await nearest(places.folder)),
  }
}

/** The nearest folder of `path` that is there: its disk is the one `path` will be on. */
async function nearest(path: string): Promise<string> {
  const there = await stat(path).then(() => true, () => false)
  return there || dirname(path) === path ? path : nearest(dirname(path))
}

/** Why this computer can have no VM of OpenAgent's, in words; none when it can. */
export async function unable(env: NodeJS.ProcessEnv = process.env): Promise<{ words: string } | undefined> {
  if (readSafety(env).vm === 'inside') return { words: 'This OpenAgent runs in a VM already.' }
  if (limaRelease() === undefined) return { words: 'For now OpenAgent sets up a VM on a Mac or on Linux only.' }
  if ((await readTeam(teamPath(env))).on) return { words: 'OpenAgent cannot set up a VM on a computer shared by a team yet.' }
  return undefined
}

/** The VM as it stands now. */
export async function vmState(machine: Machine = thisMachine()): Promise<VmState> {
  const { vm } = readSafety()
  const has = vm === 'on' || vm === 'off'
  const work = readWork(machine.places)
  const [read, answers] = has ? await Promise.all([machine.read().catch(() => undefined), vm === 'on' ? machine.answers() : false]) : [undefined, false]
  return {
    vm: has ? vm : 'none',
    answers,
    ...(read ? { size: read.size } : {}),
    ...(work && isUnderWay(work) ? { doing: { what: work.doing, ...(work.step ? { step: work.step } : {}) } } : {}),
    ...(work?.failed !== undefined ? { failed: { what: work.doing, words: work.failed } } : work && !isUnderWay(work) ? { failed: { what: work.doing, words: 'OpenAgent stopped while it did this. Try again.' } } : {}),
  }
}

function readWork(places: VmPlaces): Work | undefined {
  try {
    return JSON.parse(readFileSync(places.setUp, 'utf8')) as Work
  } catch {
    return undefined
  }
}

function writeWork(places: VmPlaces, work: Work): void {
  const next = `${places.setUp}.${process.pid}.tmp`
  writeFileSync(next, `${JSON.stringify(work)}\n`, { mode: 0o600 })
  renameSync(next, places.setUp)
}

function isUnderWay(work: Work): boolean {
  if (work.failed !== undefined || !(work.since > Date.now() - uptime() * 1000)) return false
  try {
    process.kill(work.pid, 0)
    return true
  } catch {
    return false
  }
}

/** Do one thing with the VM, told in its file as it goes; refused while another is under way. */
async function work<T>(machine: Machine, doing: Doing, act: (step: (step: Step) => void) => Promise<T>): Promise<T> {
  await mkdir(machine.places.folder, { recursive: true, mode: 0o700 })
  // Looked at and taken with nothing awaited between: a second press of this process finds it taken.
  const going = readWork(machine.places)
  if (going && isUnderWay(going)) throw new Error(`The VM is busy (${going.doing}). Try again once that is done.`)
  const mine = { doing, pid: process.pid, since: Date.now() }
  writeWork(machine.places, mine)
  try {
    const done = await act(step => writeWork(machine.places, { ...mine, step }))
    await rm(machine.places.setUp, { force: true })
    return done
  } catch (err) {
    writeWork(machine.places, { ...mine, failed: err instanceof Error ? err.message : String(err) })
    throw err
  }
}

/** What the VM's service runs: Lima, staying with the VM as long as it runs. */
function program(places: VmPlaces): VmProgram {
  return { command: [limactl(places), '--tty=false', 'start', '--foreground', VM], env: limaEnv(places), log: places.log }
}

export interface SetUp {
  size: VmSize
  /** Run the script of what is missing as the administrator: asked only when something is. */
  admin: (needs: Needs) => Promise<void>
  onStep?: (step: Step) => void
}

/**
 * The VM made, started, OpenAgent installed in it, and found closed off from this computer: only
 * then is it this computer's VM. What failed halfway is stopped, and made again the next time.
 */
export async function setUpVm({ size, admin, onStep }: SetUp, machine: Machine = thisMachine()): Promise<void> {
  const { vm } = readSafety()
  if (vm === 'on' || vm === 'off') throw new Error('This computer has a VM already.')
  const wrong = wrongSize(size, await machine.room())
  if (wrong) throw new Error(wrong)
  const { places, service } = machine
  await work(machine, 'set up', async tell => {
    const at = (step: Step) => (tell(step), onStep?.(step))
    try {
      at('needs')
      const needs = await machine.needs()
      if (needs) await admin(needs)
      at('lima')
      await machine.fetchLima(places)
      at('create')
      await service.off()
      if (await machine.read()) await machine.lima(['delete', '--force', VM])
      await machine.network()
      await machine.create(vmTemplate(size, machine.platform))
      at('start')
      await service.on(program(places), true)
      await started(machine)
      at('openagent')
      await machine.inVm(INSTALL_SCRIPT, 20 * MINUTE)
      if (!(await until(machine.answers, MINUTE))) throw new Error(`OpenAgent runs in the VM, but does not answer at http://${VM_ADDRESS}:${DASHBOARD_PORT} on this computer. Does another program here use port ${DASHBOARD_PORT}?`)
      const refused = await machine.switchOn()
      if (refused !== undefined) throw new Error(`OpenAgent runs in the VM, but Safe could not be switched on there: ${refused}`)
      at('closed')
      await assertClosedOff(machine)
      await service.atLogin(program(places))
    } catch (err) {
      // Nobody counts on it yet: it does not go on running, nor start at the next login.
      await service.off().catch(() => {})
      throw err
    }
    changeSafety({ vm: 'on' })
    // The image the VM was made from is in it now.
    await rm(places.cache, { recursive: true, force: true })
  })
}

/** QEMU as the VM's starts it: on a network that does not reach this computer's `localhost` (network.ts). */
async function writeQemu(places: VmPlaces): Promise<void> {
  await writeFile(places.qemu, qemuScript({ qemu: pathOf(QEMU), passt: pathOf('passt') }))
  await chmod(places.qemu, 0o755)
}

/** Where a program is on this computer. */
function pathOf(name: string): string {
  for (const folder of [...(process.env.PATH ?? '').split(':').filter(Boolean), '/usr/local/bin', '/usr/bin', '/usr/sbin']) {
    try {
      accessSync(join(folder, name), constants.X_OK)
      return join(folder, name)
    } catch {
      // Not there.
    }
  }
  throw new Error(`${name} is not on this computer`)
}

/** The VM takes commands: its Linux is up. Given up on early when what runs it ended, and stays so. */
async function started(machine: Machine): Promise<void> {
  let ended = 0
  const up = await until(async () => {
    ended = (await machine.service.runs()) ? 0 : ended + 1
    // The service starts it again by itself, a few seconds on.
    if (ended > 30) throw new Error(`The VM does not start. See its log: ${machine.platform === 'linux' ? '`journalctl --user -u openagent-vm`' : machine.places.log}.`)
    return machine.inVm('true', 20_000).then(
      () => true,
      () => false,
    )
  }, 15 * MINUTE)
  if (!up) throw new Error('The VM did not start within 15 minutes.')
}

/** Thrown unless the VM reaches nothing that listens on this computer's `localhost`: a server put there says a word of its own, and the VM asks for it everywhere its computer could answer. */
async function assertClosedOff(machine: Machine): Promise<void> {
  const word = randomUUID()
  const server = createServer((_req, res) => res.end(word))
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  try {
    const reached = (await machine.inVm(reachScript((server.address() as AddressInfo).port, word), 2 * MINUTE)).trim()
    if (reached) throw new Error(`The VM can reach programs on this computer (at ${reached.split('\n').join(', ')}), so it would not protect them. OpenAgent stopped the VM.`)
  } finally {
    server.close()
  }
}

/** The VM there is, or why there is none. */
function assertVm(): 'on' | 'off' {
  const { vm } = readSafety()
  if (vm !== 'on' && vm !== 'off') throw new Error('This computer has no VM yet.')
  return vm
}

/** The VM started, now and at each login. */
export async function startVm(machine: Machine = thisMachine()): Promise<void> {
  assertVm()
  await work(machine, 'start', async () => {
    changeSafety({ vm: 'on' })
    await run(machine)
  })
}

async function run(machine: Machine): Promise<void> {
  await machine.service.on(program(machine.places))
  if (!(await until(machine.answers, 5 * MINUTE))) throw new Error('The VM started, but the OpenAgent in it does not answer.')
}

/** The VM stopped, and kept: it starts at no login until it is started again. */
export async function stopVm(machine: Machine = thisMachine()): Promise<void> {
  assertVm()
  await work(machine, 'stop', async () => {
    changeSafety({ vm: 'off' })
    await machine.service.off()
  })
}

/** The VM given another size, stopped meanwhile when it runs. */
export async function resizeVm(size: VmSize, machine: Machine = thisMachine()): Promise<void> {
  const was = assertVm()
  const read = await machine.read()
  const wrong = wrongSize(size, await machine.room(), read?.size)
  if (wrong) throw new Error(wrong)
  await work(machine, 'resize', async () => {
    if (was === 'on') await machine.service.off()
    try {
      await machine.lima(['edit', '--cpus', String(size.cpus), '--memory', String(size.memory), ...(size.disk !== read?.size.disk ? ['--disk', String(size.disk)] : []), VM], 5 * MINUTE)
    } finally {
      if (was === 'on') await run(machine)
    }
  })
}

/** The work in the VM that is pushed nowhere, which goes with it; none to say while it does not run. */
export async function unpushedWork(machine: Machine = thisMachine()): Promise<Unpushed[] | undefined> {
  if (assertVm() === 'off' || !(await machine.read())?.running) return undefined
  return unpushedIn(await machine.inVm(UNPUSHED_SCRIPT, 2 * MINUTE))
}

/** What a set-up cut short left (OpenAgent stopped, or the computer did), taken off where there is no VM to keep: by `openagent --uninstall`. */
export async function removeLeftovers(machine: Machine = thisMachine()): Promise<void> {
  const { vm } = readSafety()
  if (vm === 'on' || vm === 'off') throw new Error('This computer has a VM: `openagent vm delete` deletes it.')
  if (vm === 'inside' || !existsSync(machine.places.folder)) return
  await machine.service.off()
  if (await machine.read().catch(() => undefined)) await machine.lima(['delete', '--force', VM], 5 * MINUTE)
  await rm(machine.places.folder, { recursive: true, force: true })
}

/** The VM deleted, and everything in it. */
export async function deleteVm(machine: Machine = thisMachine()): Promise<void> {
  assertVm()
  await work(machine, 'delete', async () => {
    await machine.service.off()
    await machine.lima(['delete', '--force', VM], 5 * MINUTE)
    changeSafety({ vm: 'deleted' })
  })
  await rm(machine.places.folder, { recursive: true, force: true })
}
