import { gitAccountsOf } from '@openagt/git/plugin'
import { nodeGitRunner } from '@openagt/git'
import { PROFILES, profileOf } from '@openagt/sessions'
import { callerEnv } from '@openagt/team'
import { act, read, runPackageCommand } from '@openagt/ui/rpc'
import { shownAutomation, whyRefused, type ShownAutomation } from './automation.js'
import { SCHEDULER_BIN, schedulerStatus, type Status } from './scheduler.js'

// The scheduler's server part (`@openagt/ui/rpc`): what the Automations page and the Overview's
// card read, and the scheduler's command, which they change it through, as a person does from the command line.

/**
 * The project's scheduler, as `status` says it: the state with this computer's switches and paces,
 * read from OpenAgent's settings, whether its process is alive, and the schedule as the project's
 * files say it now, each automation with its last session.
 */
export const status = read((host, _input: object): Promise<Status> => schedulerStatus(host.root, host, nodeGitRunner()))

/**
 * An automation saved with `add`, as `show` says it: what its file says, the file, and its version,
 * a name for what the file says now, which a save is held against. Refused, with why, for anything
 * whose file does not read as `add` writes one.
 */
export const show = read(async (host, input: { name: string }): Promise<ShownAutomation> => {
  if (typeof input.name !== 'string') throw new Error("an automation is shown by its name")
  const shown = await shownAutomation(host.root, host.plugins, input.name)
  if ('reason' in shown) throw new Error(whyRefused(shown))
  return shown
})

/** The account at the git host the sessions a scheduler starts work as, as `opensAs` says it: its login, why none can be, or none, the project being on no host a module answers for. */
export type OpensAs = { login: string } | { error: string } | { none: true }

/**
 * The account at the git host a session the scheduler starts works as, so pushes its branches and opens
 * its pull requests as: the one the Default profile names, which such a session is on, else the account
 * sessions use, as the session's own step picks it. A session an automation's check names an account for works as that one.
 */
export const opensAs = read(async (host, _input: object): Promise<OpensAs> => {
  const named = profileOf(await host.settings.get(PROFILES).catch(() => []), undefined).options.github?.account
  let said = await gitAccountsOf(host.plugins).runAs(host.root, named)
  // One this computer no longer has gives way to the account sessions use, as in the session.
  if (said !== undefined && !said.ok && named !== undefined) said = await gitAccountsOf(host.plugins).runAs(host.root)
  if (said === undefined) return { none: true }
  if (!said.ok) return { error: said.error }
  return said.login !== '' ? { login: said.login } : { none: true }
})

/** The most arguments a page gives the command, and how long each: a command line, not a payload. */
const MAX_ARGS = 32
const MAX_ARG_LENGTH = 4096

/** The `scheduler` command run in the project with `args`, as an agent runs it: its JSON answer, or a refusal with why. */
export const scheduler = act(async (host, { args }: { args: string[] }): Promise<unknown> => {
  if (!Array.isArray(args) || args.length > MAX_ARGS || args.some(arg => typeof arg !== 'string' || arg.length > MAX_ARG_LENGTH)) throw new Error('too many or too long arguments')
  // Run for a person of a team, it knows whom for: what it switches on is theirs.
  const answer = await runPackageCommand(host.root, { name: 'scheduler', bin: SCHEDULER_BIN }, args, host.caller ? callerEnv(host.caller) : undefined)
  if (!answer.ok) throw new Error(answer.error)
  return answer.output
}, { maxInput: 64 * 1024 })
