// The dashboard's RPC surface (#405), served in-process by the daemon so `sendStartedAgain` can
// reach the daemon's own `startedIn`. The browser calls the functions of the modules below by name over
// `POST /_rpc/<name>`; the dashboard's `rpc/` modules are typed stubs against their signatures, so
// a rename that misses one is a type error rather than a 404 at runtime.

import type { DashboardContext } from './context.js'
import { somethingChanged } from '../dashboard/kept-reads.js'
import * as reads from './reads.js'
import * as projects from './projects.js'
import * as preferences from './preferences.js'
import * as update from './update.js'

import * as modules from './modules.js'
import * as person from './person.js'

import * as plugins from './plugins.js'
import * as attention from './attention.js'

/** Every RPC, by name, as its module types it. */
export const RPCS = { ...reads, ...projects, ...preferences, ...update, ...modules, ...person, ...plugins, ...attention }

/** One RPC: called with what it acts through, then whatever the browser sent, answering with whatever JSON.stringify keeps. */
export type RpcHandler = (ctx: DashboardContext, ...args: never[]) => unknown

/**
 * Every RPC the mount will answer, by name.
 *
 * Built from the modules' own exports rather than listed by hand, so a function that is exported
 * and simply never registered — the failure that shipped per-project preferences broken (#866),
 * a 400 and nothing else — cannot happen: the name IS the export name.
 *
 * Null-prototype, because the name is a path segment off an unauthenticated request and this table
 * is indexed by it directly. With `Object.prototype` behind it, `POST /_rpc/constructor` found
 * `Object` and answered 200 with whatever it was handed, and `__proto__` / `toString` / `valueOf`
 * were reachable too — 500s rather than the 404 a name that is not an RPC has to get.
 */
export const RPC_HANDLERS: Record<string, RpcHandler> = Object.assign(
  Object.create(null) as Record<string, RpcHandler>,
  Object.fromEntries(Object.entries<unknown>(RPCS).filter((entry): entry is [string, RpcHandler] => typeof entry[1] === 'function')),
)

/**
 * Call the RPC `name`, acting through `ctx`. One that changes something, which is any but an `on…`: no answer read before it
 * stands in for a fresh one, while it works nor after (`kept-reads.ts`).
 */
export async function callRpc(ctx: DashboardContext, name: string, args: unknown[]): Promise<unknown> {
  const changes = !/^on[A-Z]/.test(name)
  if (changes) somethingChanged()
  try {
    return await RPC_HANDLERS[name]!(ctx, ...(args as never[]))
  } finally {
    if (changes) somethingChanged()
  }
}
