// How this computer keeps agents away from the person's own accounts and files (the page
// `/secure`): its words, for browser-side code too. The file that says them is `security-file.ts`'s.

/** What the computer's security file holds. */
export interface Security {
  /** Secure Mode: only GitHub accounts ending in `-agent`, no connectors, and a red bar while agents reach an account of the person's. */
  secureMode: boolean
  /**
   * The virtual machine agents run in: `on` and `off` are the computer's own word on the VM it
   * has, started at each login or kept stopped, and `deleted` on the one it had; `inside` is said in
   * the VM itself, of the OpenAgent that runs there. Absent: this computer never had one.
   */
  vm?: 'on' | 'off' | 'deleted' | 'inside'
  /** The automations of this computer start nothing: paused as its VM was turned on, until they are switched back on. */
  automationsPaused?: true
  /** The page was opened once: the first steps hint at it no more. */
  seen?: true
}

/**
 * Whether a login on a git host is an agent's: it ends in `-agent`. The one thing Secure Mode asks
 * of an account, so a person's own login is never taken for their agent's.
 */
export function isAgentLogin(login: string): boolean {
  return /.-agent$/i.test(login)
}

/**
 * The address the VM's programs are reached at from its computer, OpenAgent among them: an address
 * of the computer's own (127.0.0.0/8), so nothing beyond it answers there, and another host than
 * `localhost`, so a page the VM serves has none of the cookies of the pages the computer serves.
 */
export const VM_ADDRESS = '127.42.0.0'
