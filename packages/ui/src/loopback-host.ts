import { VM_ADDRESS, readSecurity } from '@openagt/hooks'

/**
 * The names this computer reaches its own dashboard by, for the RPC mount (rejecting a rebound `Host`).
 */

/**
 * Whether `host` is a name this dashboard is opened at on its own computer: `localhost` and its two
 * addresses, and for the OpenAgent in a VM the address its computer reaches it at too. No other
 * address of `127.0.0.0/8`: one of them is the VM's, whose programs are agents' own.
 */
export function isOwnHost(host: string, inVm: boolean = readSecurity().vm === 'inside'): boolean {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) || (inVm && host === VM_ADDRESS)
}

/**
 * The hostname a `Host` header names, with the port dropped. Keeps the bracketed IPv6 form
 * (`[::1]:4200` → `[::1]`), which splitting on the first colon would mangle.
 */
export function hostnameFromHostHeader(header: string): string {
  if (header.startsWith('[')) {
    const close = header.indexOf(']')
    return close === -1 ? header : header.slice(0, close + 1)
  }
  const colon = header.indexOf(':')
  return colon === -1 ? header : header.slice(0, colon)
}
