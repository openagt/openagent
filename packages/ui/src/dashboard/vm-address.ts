import { request, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { VM_ADDRESS, readSecurity, type Security } from '@openagt/hooks'

// The secure address once this computer has had a VM (`/secure`): it opens the OpenAgent in the VM,
// each request passed on to it and its answer passed back. This computer's own dashboard is never
// served there again, not even once the VM is deleted: a page of the VM's may have left something
// in the browser under that address (a service worker, which then sits in front of every page of
// it), and would reach this computer's dashboard with it. So this computer's own is at
// `http://localhost:4200` from then on, and the address leads there while no VM answers.

/** Where the dashboard of this computer is opened once the secure address is the VM's. */
const OWN_URL = 'http://localhost:4200'

/** The address this computer's own dashboard is opened at, when it has one (`secureUrl`): `localhost` once that is the VM's. */
export function ownUrl(env: NodeJS.ProcessEnv, port: number, secureUrl: string | undefined): string | undefined {
  return secureUrl !== undefined && isVmsAddress(readSecurity(env).vm) ? `http://localhost:${port}` : secureUrl
}

/** Whether the secure address of a computer whose VM is `vm` is the VM's: from its set-up on, and for good. */
function isVmsAddress(vm: Security['vm']): boolean {
  return vm === 'on' || vm === 'off' || vm === 'deleted'
}

/** The cookie a browser keeps once what this computer's dashboard had left there under the address was cleared. */
const CLEARED = 'openagent-vm'

/** Where the VM's OpenAgent answers on this computer. */
export interface VmTarget {
  host: string
  port: number
}

export interface VmAddress {
  /** Answer a request to the secure address for the VM; false when it is this computer's own to answer. */
  handle(req: IncomingMessage, res: ServerResponse): boolean
  /** The same for a request to turn into a WebSocket. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean
}

export function vmAddress(state: () => Security['vm'] = () => readSecurity().vm, target: VmTarget = { host: VM_ADDRESS, port: 4200 }): VmAddress {
  const own = `${target.host}:${target.port}`
  /** What the VM's OpenAgent is asked with: as its own address asks it, a page of the secure address's told as a page of its own. */
  const asked = (headers: IncomingHttpHeaders): IncomingHttpHeaders => ({ ...headers, host: own, ...(headers.origin === `https://${headers.host}` ? { origin: `http://${own}` } : {}) })
  const passOn = (req: IncomingMessage) => request({ ...target, agent: false, method: req.method, path: req.url, headers: asked(req.headers) })
  return {
    handle(req, res) {
      if (!isVmsAddress(state())) return false
      if (state() !== 'on') {
        leadTo(OWN_URL, req, res)
        return true
      }
      const passed = passOn(req)
      passed.on('response', answer => {
        res.writeHead(answer.statusCode ?? 502, { ...answer.headers, ...clearing(req) })
        answer.pipe(res)
        answer.on('error', () => res.destroy())
      })
      // It is on and does not answer: it starts, or it broke. The page that says which is this computer's.
      passed.on('error', () => (res.headersSent ? res.destroy() : leadTo(`${OWN_URL}/secure`, req, res)))
      res.on('close', () => passed.destroy())
      req.pipe(passed)
      return true
    },
    upgrade(req, socket, head) {
      if (!isVmsAddress(state())) return false
      const end = () => socket.destroy()
      socket.on('error', end)
      if (state() !== 'on') {
        end()
        return true
      }
      const passed = passOn(req)
      passed.on('upgrade', (answer, vm, first) => {
        const lines = Object.entries(answer.headers).flatMap(([name, value]) => [value ?? []].flat().map(one => `${name}: ${one}`))
        socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`)
        if (first.length > 0) socket.write(first)
        if (head.length > 0) vm.write(head)
        vm.on('error', end)
        vm.on('close', end)
        socket.on('close', () => vm.destroy())
        vm.pipe(socket).pipe(vm)
      })
      // It answered without turning into one: refused, as its own pages are told by the connection's end.
      passed.on('response', end)
      passed.on('error', end)
      passed.end()
      return true
    },
  }
}

/** A person's browser is led to `url`; a page's own call is told that nothing answers, as when OpenAgent is down. Never kept: the VM may answer the next time. */
function leadTo(url: string, req: IncomingMessage, res: ServerResponse): void {
  const opened = req.method === 'GET' && (req.headers['sec-fetch-mode'] === undefined || req.headers['sec-fetch-mode'] === 'navigate')
  res.writeHead(opened ? 302 : 503, { ...(opened ? { location: url } : {}), 'cache-control': 'no-store' }).end()
}

/**
 * The first page a browser opens at the address once it is the VM's clears what this computer's
 * dashboard had kept there (its projects' names, drafts), which the VM's pages would read.
 */
function clearing(req: IncomingMessage): Record<string, string> {
  if (req.headers['sec-fetch-mode'] !== 'navigate' || new RegExp(`(^|; )${CLEARED}=1(;|$)`).test(req.headers.cookie ?? '')) return {}
  return { 'clear-site-data': '"cache", "storage"', 'set-cookie': `${CLEARED}=1; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax` }
}
