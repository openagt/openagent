import { createContext, useContext } from 'react'

/** The address this computer's browser reaches the VM's programs at, in the OpenAgent that runs in a VM; none in any other. Set by the shell. */
export const VmAddressContext = createContext<string | undefined>(undefined)

/**
 * In the OpenAgent that runs in a VM, the address the browser reaches the VM's programs at
 * (127.42.0.0): what `localhost` is to an agent there. None anywhere else, where `localhost` is
 * the same to both.
 */
export function useVmAddress(): string | undefined {
  return useContext(VmAddressContext)
}

/** The names of its own computer an agent gives a server it runs, in an address of the web. */
const LOCAL = /^(https?:\/\/)(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?=[:/?#]|$)/i

/** `href` as the browser opens it: an agent's `http://localhost:5173` is the VM's, at the VM's address (`vm`); any other is as it is. */
export function atVm(href: string, vm: string | undefined): string {
  return vm === undefined ? href : href.replace(LOCAL, `$1${vm}`)
}
