import { changeSecurity, readSecurity, type Security, type TeamCaller } from '@openagt/hooks'
import { act, read, type RpcComputerHost } from '@openagt/hooks/rpc'
import { asksNoPassword, withPassword } from './admin.js'
import { unpushedWords } from './in-vm.js'
import { proposedSize, type Room, type VmSize } from './size.js'
import { deleteVm, resizeVm, setUpVm, startVm, stopVm, thisMachine, unable, unpushedWork, vmState, type VmState } from './vm.js'
import type { Warning } from './warning.js'
import { githubWarnings, outsideVm } from './warnings.js'

// secure's server part: what the page `/secure` reads and does. What it starts with the VM goes
// on after the call answered, and the page follows it by reading the VM again.

export type { VmSize, Room } from './size.js'
export type { VmState, Step, Doing } from './vm.js'
export type { Warning } from './warning.js'

/** What a press answered: done or started, or why not, in words. */
export type Pressed = { ok: true } | { ok: false; error: string }

/** On a machine shared by a team, only its owner changes how it is kept. */
function refused(caller: TeamCaller | undefined): Pressed | undefined {
  return caller && !caller.owner ? { ok: false, error: `Only @${caller.teamOwner} changes this.` } : undefined
}

/** Switch Secure Mode on or off, for every run and every account of this computer's from now on. */
export const setSecureMode = act(async (host: RpcComputerHost, { on }: { on: boolean }): Promise<Pressed> => {
  const no = refused(host.caller)
  if (no) return no
  changeSecurity({ secureMode: on === true })
  return { ok: true }
})

/** What the page and the red bar read: every warning, the critical ones first, whether every check could look, and how this computer is kept. */
export interface WarningsRead extends Security {
  items: Warning[]
  /** Every check looked: without it, "No warnings" is not said. */
  whole: boolean
}

const github = githubWarnings()

/** Every warning; with `again`, each check looks now rather than answer what it found before ("Check again"). */
export const warnings = read(async (_host: RpcComputerHost, { again }: { again?: boolean }): Promise<WarningsRead> => {
  const security = readSecurity()
  const looked = await github(again === true ? { again: true } : {}).then(
    items => ({ items, whole: true }),
    () => ({ items: [] as Warning[], whole: false }),
  )
  const items = [...outsideVm(security), ...looked.items]
  return { ...security, items: [...items.filter(item => item.critical), ...items.filter(item => !item.critical)], whole: looked.whole }
})

/** The computer's own automations run again, though its VM is on. */
export const resumeAutomations = act(async (host: RpcComputerHost, _input: object): Promise<Pressed> => {
  const no = refused(host.caller)
  if (no) return no
  changeSecurity({ automationsPaused: undefined })
  return { ok: true }
})

/** The page was opened: the first steps stop hinting at it. */
export const opened = act(async (_host: RpcComputerHost, _input: object): Promise<Pressed> => {
  if (!readSecurity().seen) changeSecurity({ seen: true })
  return { ok: true }
})

/** The VM, or why this computer can have none. */
export interface VmRead extends VmState {
  /** Why there can be no VM here; `install`: until OpenAgent is installed on this computer. */
  unable?: { words: string; install?: true }
  room?: Room
}

/** The VM as it stands now, what this computer has for it, and why it can have none. */
export const vm = read(async (_host: RpcComputerHost, _input: object): Promise<VmRead> => {
  const machine = thisMachine()
  const [state, cannot, room] = await Promise.all([vmState(machine), unable(), machine.room().catch(() => undefined)])
  return { ...state, ...(state.vm === 'none' && cannot ? { unable: cannot } : {}), ...(room ? { room } : {}) }
})

/** What a set-up is to ask: the size proposed, and what is done as the administrator, whose password is needed. */
export interface SetUpAsks {
  size: VmSize
  /** What the password is for, in a few words each; none where nothing needs it. */
  password?: string[]
}

export const setUpAsks = read(async (_host: RpcComputerHost, _input: object): Promise<SetUpAsks> => {
  const machine = thisMachine()
  const [room, needs] = await Promise.all([machine.room(), machine.needs()])
  return { size: proposedSize(room), ...(needs && !(await asksNoPassword()) ? { password: needs.words } : {}) }
})

/** Start setting the VM up: the page follows its steps. The password is handed to `sudo` and kept nowhere. */
export const setUp = act(async (_host: RpcComputerHost, { size, password }: { size: VmSize; password?: string }): Promise<Pressed> => {
  const cannot = await unable()
  if (cannot) return { ok: false, error: cannot.words }
  return started(setUpVm({ size, admin: needs => withPassword(needs.script, typeof password === 'string' ? password : '') }))
})

export const start = act(async (_host: RpcComputerHost, _input: object): Promise<Pressed> => started(startVm()))
export const stop = act(async (_host: RpcComputerHost, _input: object): Promise<Pressed> => started(stopVm()))
export const resize = act(async (_host: RpcComputerHost, { size }: { size: VmSize }): Promise<Pressed> => started(resizeVm(size)))
export const remove = act(async (_host: RpcComputerHost, _input: object): Promise<Pressed> => started(deleteVm()))

/** The work in the VM that is pushed nowhere, a line each; none said while the VM is stopped. */
export const unpushed = read(async (_host: RpcComputerHost, _input: object): Promise<{ lines?: string[] }> => {
  const found = await unpushedWork()
  return found ? { lines: found.map(unpushedWords) } : {}
})

/** How long a press waits for what would refuse it at once (a wrong size, a VM that is busy); what takes longer is under way, and said by the VM's state. */
const REFUSED_WITHIN_MS = 500

async function started(going: Promise<void>): Promise<Pressed> {
  const refusal = going.then(
    (): Pressed => ({ ok: true }),
    (err: unknown): Pressed => ({ ok: false, error: err instanceof Error ? err.message : String(err) }),
  )
  return Promise.race([refusal, new Promise<Pressed>(resolve => setTimeout(() => resolve({ ok: true }), REFUSED_WITHIN_MS))])
}
