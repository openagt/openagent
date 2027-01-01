import { gitAccountsOf } from '@openagt/git/plugin'
import { anyOwner, sameLogin, type TeamCaller } from '@openagt/team'
import { changeSafety, readSafety, type Safety } from './safety.js'
import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'
import { asksNoPassword, withPassword } from './admin.js'
import { unpushedWords } from './in-vm.js'
import { proposedSize, type Room, type VmSize } from './size.js'
import { deleteVm, resizeVm, setUpVm, startVm, stopVm, thisComputer, unable, unpushedWork, vmState, type VmState } from './vm.js'
import { GH_SIGN_OUT, ghLoginOf, type Warning } from './warning.js'
import { githubWarnings, outsideVm } from './warnings.js'
import { ghSignOut as signOutOfGh } from './own-logins.js'

// safe's server part: what Settings › Safe reads and does. What it starts with the VM goes
// on after the call answered, and Settings › Safe follows it by reading the VM again.

export type { VmSize, Room } from './size.js'
export type { VmState, Step, Doing } from './vm.js'
export type { Warning } from './warning.js'

/** What a press answered: done or started, or why not, in words. */
export type Pressed = { ok: true } | { ok: false; error: string }

/** On a computer shared by a team, only its owners change how it is kept. */
function refused(caller: TeamCaller | undefined): Pressed | undefined {
  return caller && !caller.owner ? { ok: false, error: `Only ${anyOwner(caller.owners)} can change this.` } : undefined
}

/** Switch Safe Mode on or off: whether the critical warnings show as the red bar across every page. */
export const setSafeMode = act(async (host: RpcComputerHost, { on }: { on: boolean }): Promise<Pressed> => {
  const no = refused(host.caller)
  if (no) return no
  changeSafety({ safeMode: on === true })
  return { ok: true }
})

/** What Settings › Safe and the red bar read: every warning, the critical ones first, whether every check could look, and how this computer is kept. */
export interface WarningsRead extends Safety {
  items: Warning[]
  /** Every check looked: without it, "No warnings" is not said. */
  whole: boolean
}

const github = githubWarnings()

/** Every warning. For the red bar, with Safe Mode off, the VM's alone; for Settings › Safe (`page`), all of them. With `again`, each check looks now rather than answer what it found before ("Check again"). */
export const warnings = read(async (host: RpcComputerHost, { again, page }: { again?: boolean; page?: boolean }): Promise<WarningsRead> => {
  const safety = readSafety()
  const looked = await github({ ...(again === true ? { again: true } : {}), ...(page === true ? { page: true } : {}) }, gitAccountsOf(host.plugins)).then(
    items => ({ items, whole: true }),
    () => ({ items: [] as Warning[], whole: false }),
  )
  const items = withSignOuts([...outsideVm(safety), ...looked.items], host.caller)
  return { ...safety, items: [...items.filter(item => item.critical), ...items.filter(item => !item.critical)], whole: looked.whole }
})

/** Who may log the person's `gh` out of `login`: whoever is alone here, the one whose account it is, or an owner of the computer. */
export function maySignOut(caller: TeamCaller | undefined, login: string): boolean {
  return !caller || caller.owner || sameLogin(caller.login, login)
}

/** The warnings, each that `gh` is signed in with "Sign out" as its fix where `caller` may press it. */
export function withSignOuts(items: Warning[], caller: TeamCaller | undefined): Warning[] {
  return items.map(item => {
    const login = ghLoginOf(item.id)
    return login !== undefined && maySignOut(caller, login) ? { ...item, fix: { label: 'Sign out', action: GH_SIGN_OUT } } : item
  })
}

/** Log the person's `gh` out of `login`: its warning goes at once. */
export const ghSignOut = act(async (host: RpcComputerHost, { login }: { login: string }): Promise<Pressed> => {
  if (typeof login !== 'string') return { ok: false, error: 'No login was given.' }
  if (!maySignOut(host.caller, login)) return { ok: false, error: `Only ${anyOwner([login, ...(host.caller?.owners ?? []).filter(owner => !sameLogin(owner, login))])} can sign it out.` }
  try {
    await signOutOfGh(login)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  github.signedOut(login)
  return { ok: true }
})

/** Settings › Safe was opened: the first steps stop hinting at it. */
export const opened = act(async (_host: RpcComputerHost, _input: object): Promise<Pressed> => {
  if (!readSafety().seen) changeSafety({ seen: true })
  return { ok: true }
})

/** The VM, or why this computer can have none. */
export interface VmRead extends VmState {
  /** Why there can be no VM here. */
  unable?: { words: string }
  room?: Room
}

/** The VM as it stands now, what this computer has for it, and why it can have none. */
export const vm = read(async (_host: RpcComputerHost, _input: object): Promise<VmRead> => {
  const computer = thisComputer()
  const [state, cannot, room] = await Promise.all([vmState(computer), unable(), computer.room().catch(() => undefined)])
  return { ...state, ...(state.vm === 'none' && cannot ? { unable: cannot } : {}), ...(room ? { room } : {}) }
})

/** What a set-up is to ask: the size proposed, and what is done as the administrator, whose password is needed. */
export interface SetUpAsks {
  size: VmSize
  /** What the password is for, in a few words each; none where nothing needs it. */
  password?: string[]
}

export const setUpAsks = read(async (_host: RpcComputerHost, _input: object): Promise<SetUpAsks> => {
  const computer = thisComputer()
  const [room, needs] = await Promise.all([computer.room(), computer.needs()])
  return { size: proposedSize(room), ...(needs && !(await asksNoPassword()) ? { password: needs.words } : {}) }
})

/** Start setting the VM up: Settings › Safe follows its steps. The password is handed to `sudo` and kept nowhere. */
export const setUp = act(async (host: RpcComputerHost, { size, password }: { size: VmSize; password?: string }): Promise<Pressed> => {
  const no = refused(host.caller)
  if (no) return no
  const cannot = await unable()
  if (cannot) return { ok: false, error: cannot.words }
  return started(setUpVm({ size, admin: needs => withPassword(needs.script, typeof password === 'string' && password !== '' ? password : undefined) }))
})

export const start = act(async (host: RpcComputerHost, _input: object): Promise<Pressed> => refused(host.caller) ?? started(startVm()))
export const stop = act(async (host: RpcComputerHost, _input: object): Promise<Pressed> => refused(host.caller) ?? started(stopVm()))
export const resize = act(async (host: RpcComputerHost, { size }: { size: VmSize }): Promise<Pressed> => refused(host.caller) ?? started(resizeVm(size)))
export const remove = act(async (host: RpcComputerHost, _input: object): Promise<Pressed> => refused(host.caller) ?? started(deleteVm()))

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
