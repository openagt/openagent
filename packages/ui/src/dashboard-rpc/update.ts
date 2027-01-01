import { anyOwner } from '@openagt/team'
import { distributionSettings } from '../distribution-app.js'
import { currentCaller } from '../team/caller.js'
import { UPDATE_AUTOMATICALLY } from '../update/auto-update.js'
import type { DashboardContext } from './context.js'
import type { UpdateChange } from '../update/source.js'
import type { OpenAgentUpdate, UpdateList, UpdateStep } from '../update/updater.js'

// OpenAgent's own update (#2452), from GitHub main (or the branch an owner picked, #2855) for a git
// checkout or npm's releases for an install from npm: where it stands, for Settings, the gear and
// `openagent --update`; what it lists; and the presses that start one, pick the branch or switch
// updating automatically, the owners' alone. Null throughout when OpenAgent runs with no
// distribution, which has nothing to update.

/** What it follows, what runs, and where an update stands. */
export async function onOpenAgentUpdate(ctx: DashboardContext): Promise<OpenAgentUpdate | null> {
  return (await ctx.openAgentUpdate?.read()) ?? null
}

/**
 * Look at the newest without making it ready, for Settings as it opens and its Check again: whether
 * what runs is up to date, or a newer one is out. Anyone who may see the dashboard asks it: it only looks.
 */
export async function checkOpenAgentUpdate(ctx: DashboardContext): Promise<OpenAgentUpdate | null> {
  const update = ctx.openAgentUpdate
  if (!update) return null
  await update.check()
  return update.read()
}

/** What Settings lists: what is coming in the update out, else the last updates up to what runs. */
export async function onUpdateList(ctx: DashboardContext): Promise<UpdateList | null> {
  return (await ctx.openAgentUpdate?.list()) ?? null
}

/** The updates from `from` to `to`, for "What changed" on the gear. */
export async function updateChanges(ctx: DashboardContext, from: string, to: string): Promise<UpdateChange[] | null> {
  return (await ctx.openAgentUpdate?.changes(String(from), String(to))) ?? null
}

/** Start an update unless one is under way, answered at once with its step. */
export async function startOpenAgentUpdate(ctx: DashboardContext): Promise<UpdateStep | null> {
  ownerOnly()
  const update = ctx.openAgentUpdate
  if (!update) return null
  void update.update()
  return (await update.read()).state
}

/** A checkout follows `branch` of origin from now on, or main again, and updates to it at once: the computer owner's alone. Answered with the update's step. */
export async function followUpdateBranch(ctx: DashboardContext, branch: string): Promise<UpdateStep | null> {
  ownerOnly()
  const update = ctx.openAgentUpdate
  if (!update) return null
  await update.follow(String(branch).trim())
  void update.update()
  return (await update.read()).state
}

/** Whether this computer updates OpenAgent by itself (`update/auto-update.ts`). */
export async function onUpdateAutomatically(ctx: DashboardContext): Promise<boolean | null> {
  if (!ctx.openAgentUpdate) return null
  return (await distributionSettings()).get(UPDATE_AUTOMATICALLY)
}

/** Switch updating automatically, the owners' alone. */
export async function setUpdateAutomatically(_ctx: DashboardContext, on: boolean): Promise<void> {
  ownerOnly()
  await (await distributionSettings()).set(UPDATE_AUTOMATICALLY, on === true)
}

function ownerOnly(): void {
  const caller = currentCaller()
  if (caller !== undefined && !caller.owner) throw new Error(`Only ${anyOwner(caller.owners)} can update OpenAgent on this computer.`)
}
