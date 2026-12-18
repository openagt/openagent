import { homedir } from 'node:os'
import { join } from 'node:path'

// Where the VM is kept on its computer: one folder of its own, which goes with it.

/** The VM's name in Lima, the program that runs it. */
export const VM = 'openagent'

export interface VmPlaces {
  /** Everything of the VM's: deleted with it. */
  folder: string
  /** Lima, unpacked. */
  lima: string
  /** Where Lima keeps the VM: no folder of a Lima the person uses themselves. */
  limaHome: string
  /** What Lima downloads, where it says where. */
  cache: string
  /** What the VM is made from. */
  template: string
  /** What QEMU is started through, on Linux (`network.ts`). */
  qemu: string
  /** How the set-up goes, for the dashboard and the command to both say it. */
  setUp: string
  /** What the VM's program prints, on a Mac; on Linux the system keeps it. */
  log: string
}

/**
 * Beside OpenAgent's other files. Its path is short: Lima makes sockets below it, and a socket's
 * whole path has about a hundred letters.
 */
export function vmPlaces(env: NodeJS.ProcessEnv = process.env): VmPlaces {
  const folder = env.XDG_CONFIG_HOME ? join(env.XDG_CONFIG_HOME, 'openagent-vm') : join(env.HOME ?? homedir(), '.openagent-vm')
  return {
    folder,
    lima: join(folder, 'lima'),
    limaHome: join(folder, 'vm'),
    cache: join(folder, 'cache'),
    template: join(folder, 'template.json'),
    qemu: join(folder, 'qemu'),
    setUp: join(folder, 'set-up.json'),
    log: join(folder, 'vm.log'),
  }
}
