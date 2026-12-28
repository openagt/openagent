// What the dashboard answers a second `openagent` (#2141): on neither the HTTP server nor the RPC
// mount, so both depend on this leaf rather than on each other.

/**
 * The project a folder `openagent` was started in is, on the dashboard's list: the listed project
 * holding the folder, or the folder, added now. `id` always opens its page; `address` is the one
 * the page writes (`src/project-address.ts`).
 */
export interface StartedProject {
  id: string
  path: string
  added: boolean
  address: string
}

/** The {@link StartedProject}, or why the folder could not be added. */
export type StartedInResult = ({ ok: true } & StartedProject) | { ok: false; error: string }
