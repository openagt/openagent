import { nodeGitRunner } from '@openagt/git-branches'
import { PICKED_GITHUB_ACCOUNT, PROFILES, SPEND_OFFSET, profileOf } from '@openagt/hooks'
import { act, read } from '@openagt/hooks/rpc'
import { shownAutomation, whyRefused, type ShownAutomation } from './automation.js'
import { schedulerStatus, type Status } from './scheduler.js'

// The scheduler's server part (`@openagt/hooks/rpc`): what the Automations page, the Overview's
// card, the Scheduler section of Settings and the stop line on the usage bar read. They change the
// scheduler through its command, as a person does from the command line; the line, a person's own
// setting, is saved here.

/**
 * The project's scheduler, as `status` says it: the state with this computer's switches and paces,
 * read from OpenAgent's settings, whether its process is alive, and the schedule as the project's
 * files say it now, each command with its last run.
 */
export const status = read((host, _input: object): Promise<Status> => schedulerStatus(host.root, nodeGitRunner(), host.settings))

/** Where the caller's automations stop on each of their accounts ({@link SPEND_OFFSET}): their line, in points from the quota boundary. The person's, so the same in every project. */
export const spendOffset = read((host, _input: object): Promise<number> => host.settings.get(SPEND_OFFSET))

/** Move the caller's line: held to the handle's reach. Answers the line as saved. */
export const saveSpendOffset = act(async (host, input: { points: number }): Promise<number> => {
  const points = SPEND_OFFSET.parse(input.points)
  if (points === undefined) throw new Error('a line is a number of percentage points')
  await host.settings.set(SPEND_OFFSET, points)
  return host.settings.get(SPEND_OFFSET)
})

/**
 * An automation saved with `add`, as `show` says it: what its file says, the file, and its version,
 * a name for what the file says now, which a save is held against. Refused, with why, for anything
 * whose file does not read as `add` writes one.
 */
export const show = read(async (host, input: { name: string }): Promise<ShownAutomation> => {
  if (typeof input.name !== 'string') throw new Error("an automation is shown by its name")
  const shown = await shownAutomation(host.root, input.name)
  if ('reason' in shown) throw new Error(whyRefused(shown))
  return shown
})

/** The account at the git host the runs a scheduler starts work as, as `opensAs` says it: its login, why none can be, or none, the project being on no host a module answers for. */
export type OpensAs = { login: string } | { error: string } | { none: true }

/**
 * The account at the git host a run the scheduler starts works as, so pushes its branches and opens
 * its pull requests as: the one the Default profile names, which such a run is on, else the one
 * picked for every next run on this computer, else the account runs use (Settings › Accounts), as
 * the run's own step picks it. A run a row's check names an account for works as that one.
 */
export const opensAs = read(async (host, _input: object): Promise<OpensAs> => {
  const named = profileOf(await host.settings.get(PROFILES).catch(() => []), undefined).options.github?.account
  const kept = named === undefined ? await host.settings.get(PICKED_GITHUB_ACCOUNT).catch(() => undefined) : undefined
  let said = await host.accounts.runAs(host.root, named ?? kept)
  // The one picked for every next run that this computer no longer has gives way to the account runs use, as in the run.
  if (said !== undefined && !said.ok && kept !== undefined) said = await host.accounts.runAs(host.root)
  if (said === undefined) return { none: true }
  if (!said.ok) return { error: said.error }
  return said.login !== '' ? { login: said.login } : { none: true }
})
