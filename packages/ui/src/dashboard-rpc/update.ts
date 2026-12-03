import { currentCaller } from '../team/caller.js'
import { contextCheckoutUpdate } from './context.js'
import type { CheckoutUpdate, UpdateStep } from '../update/updater.js'

// The update of an OpenAgent run from a git checkout (#2452): where it stands, for Settings and for
// `openagent --update`; and the press that starts one, the machine owner's alone. Null throughout
// for an install from npm, which its installer updates.

/** The commit that runs and where an update stands; null for an install from npm. */
export async function onCheckoutUpdate(): Promise<CheckoutUpdate | null> {
  return (await contextCheckoutUpdate()?.read()) ?? null
}

/** Start an update unless one is under way, answered at once with its step; null for an install from npm. */
export async function startCheckoutUpdate(): Promise<UpdateStep | null> {
  const caller = currentCaller()
  if (caller !== undefined && !caller.owner) throw new Error("Only the machine's owner updates OpenAgent.")
  const updater = contextCheckoutUpdate()
  if (!updater) return null
  void updater.update()
  return (await updater.read()).state
}
