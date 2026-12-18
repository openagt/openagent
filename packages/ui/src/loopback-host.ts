import { VM_ADDRESS } from '@openagt/hooks'

/**
 * Whether `host` is a name this dashboard is opened at on its own computer, for the RPC mount, which
 * rejects a rebound `Host`: `localhost` and its two addresses, and the address the OpenAgent in a VM
 * is reached at from its computer. Each is an address, which no rebound name sends: a browser sends
 * 127.42.0.0 only to what listens there, the VM's forwarded ports, never to the computer's own
 * dashboard on 127.0.0.1. No other address of `127.0.0.0/8`.
 */
export function isOwnHost(host: string): boolean {
  return ['localhost', '127.0.0.1', '::1', '[::1]', VM_ADDRESS].includes(host)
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
