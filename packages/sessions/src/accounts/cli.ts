import { readAccounts, renameAccount, shareAccount, shownAccounts } from './accounts.js'
import { callerFromEnv, mayRemove, ownsIt, whoseIs } from '@openagt/team'
import { addingNow, beginAdding, bringCode, cancelAdding, runAdding } from './adding.js'
import { accountNamed, signIn, signOut, removeAdded } from './login.js'
import { addingAll, listed, listing } from './reads.js'
import { loginWiring, type LoginWiring } from './wiring.js'
import { readUsage } from './usage.js'
import { unknownWord, usageError, wrongArguments, helpRows } from '@openagt/command'
import { UnknownAgent, agentProviders } from '../agents.js'
import { createPlugins, loadHandedDown, type PackagePlugins, type Plugins } from '@openagt/plugins'
import { renameInProfiles } from '../profile-agent.js'

/**
 * The command line: a result is one JSON document on stdout; a refusal is one line for a person on
 * stderr, with nothing on stdout. The exit code says how it went: 0 for a result, 1 for a refusal
 * or a failure, 2 for a command that could not be read.
 */

export const USAGE = `usage: account-rotation <command>

${helpRows([
  ['list', `the accounts of each agent provider's list in the order sessions try them, never a login, and the lists whose agent is not installed`],
  ['usage', 'how full each account is, read now where it can be'],
  ['add <claude|codex> <name>', 'start adding a new account under <name>: the person signs in, and this answers at once'],
  ['add opencode <name> <provider> [--key]', "start signing in to <provider> for the account <name>, a new one where there is none; --key: with the API key on standard input, at once"],
  ['providers opencode', 'the providers an account can be signed in to'],
  ['adding', 'how adding stands for each list: where to sign in, and why the last one did not go through'],
  ['add-code <claude|codex|opencode>', 'hand the sign-in the code its page showed, on standard input'],
  ['add-cancel <claude|codex|opencode>', 'stop adding'],
  ['remove <claude|codex|opencode> <name>', 'remove an added account from the list'],
  ['sign-out <claude|codex|opencode>', `log the person's own login out, their terminal too`],
  ['sign-out opencode <name> <provider>', "take the account <name>'s login at <provider> off"],
  ['rename <claude|codex|opencode> <name> <new name>', 'call the account <new name> from now on: an added one, or your own login'],
  ['share <claude|codex|opencode> <name> <on|off>', "on a computer shared by a team, let everyone's sessions use your account, or stop"],
])}`

/** What the command asks of the distribution's plugins. */
export type AccountPlugins = PackagePlugins & Pick<Plugins, 'settings'>

export interface CliIo {
  stdout: (line: string) => void
  stderr: (line: string) => void
  /** The user's environment. Default `process.env`. */
  env?: NodeJS.ProcessEnv
  /** The distribution's plugins, of a process that has them loaded: their agent providers' accounts, and the settings that name an account. Default the ones handed down in {@link env}. */
  plugins?: AccountPlugins
  /** What adding and removing reach for, for tests. Default the logins of {@link env}. */
  wiring?: LoginWiring
  /** What was handed to the command on standard input; the process's own when unsaid. */
  stdin?: () => Promise<string>
}

/** All of the process's standard input, as text. */
async function readStdin(): Promise<string> {
  let said = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) said += chunk as string
  return said
}

/** Every command, `add`'s own sign-in process included. */
const COMMANDS = new Set(['list', 'usage', 'providers', 'add', 'adding', 'add-code', 'add-cancel', 'remove', 'sign-out', 'rename', 'share', 'add-worker'])

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const env = io.env ?? process.env
  const [command, agent, name] = argv
  const refuse = (why: string): number => {
    io.stderr(why)
    return 1
  }
  const answer = (value: unknown): number => {
    io.stdout(JSON.stringify(value))
    return 0
  }
  const misread = (): number => {
    io.stderr(command === undefined ? USAGE : usageError('account-rotation', COMMANDS.has(command) ? wrongArguments(command, argv.slice(1)) : unknownWord(command)))
    return 2
  }
  if ((command === '--help' || command === '-h') && argv.length === 1) {
    io.stdout(USAGE)
    return 0
  }
  // The lists are the agent providers' of the OpenAgent that started this command: with none handed down, there is none.
  const plugins = io.plugins ?? (await loadHandedDown(env)) ?? createPlugins([])
  const wiring = io.wiring ?? loginWiring(plugins, env)
  if (COMMANDS.has(command ?? '') && (await wiring.logins()).length === 0) return refuse(new UnknownAgent(undefined, []).message)
  if (command === 'list' && argv.length === 1) return answer(await listing(wiring))
  if (command === 'usage' && argv.length === 1) return answer(await readUsage(wiring))
  if (command === 'adding' && argv.length === 1) return answer(await addingAll(wiring))
  const began = async (provider?: string): Promise<number> => {
    const begun = await beginAdding(logins!, name!, wiring, provider)
    return begun.ok ? answer(addingNow(logins!.list, wiring)) : refuse(begun.error)
  }
  // The sign-in's own process, which `add` starts: it ends when the person has signed in, or stopped.
  const addWorker = async (provider?: string): Promise<number> => {
    const stop = new AbortController()
    process.once('SIGTERM', () => stop.abort())
    await runAdding(logins!, name!, wiring, stop.signal, provider)
    return 0
  }
  // The list a command names, among the agent providers' lists: one of no agent here is a command that cannot be read.
  const logins = agent === undefined || !COMMANDS.has(command ?? '') ? undefined : (await wiring.logins()).find(one => one.list === agent)
  if (!logins) return misread()
  const list = logins.list
  // On a computer shared by a team, the command runs for one person: it changes only what is theirs.
  const caller = callerFromEnv(env)
  const theirs = (named: string | undefined): boolean => {
    const account = readAccounts(wiring.path(list)).find(a => (named === undefined ? a.login === undefined : a.name === named))
    return account === undefined || ownsIt(caller, account)
  }
  const notTheirs = (named: string | undefined): number => refuse(`That ${logins.service} account is ${named === undefined && caller ? whoseIs(caller, {}) : 'someone else’s'}: only they can change it.`)
  if (command === 'share' && argv.length === 4 && name !== undefined && (argv[3] === 'on' || argv[3] === 'off')) {
    if (!caller) return refuse('Sharing is for a computer shared by a team.')
    try {
      return answer(shownAccounts(shareAccount(name, argv[3] === 'on', caller, wiring.path(list)), caller))
    } catch (err) {
      return refuse(err instanceof Error ? err.message : String(err))
    }
  }
  if (command === 'rename' && argv.length === 4 && name !== undefined) {
    if (!readAccounts(wiring.path(list)).some(a => a.name === name)) return refuse(`There is no ${list} account named ${name}.`)
    if (!theirs(name)) return notTheirs(name)
    try {
      renameAccount(name, argv[3]!, wiring.path(list))
    } catch (err) {
      return refuse(err instanceof Error ? err.message : String(err))
    }
    // The person's profiles that name it name it still.
    const driver = (await agentProviders(plugins).catch(() => [])).find(one => one.accounts?.list === list)
    if (driver) await renameInProfiles(plugins.settings, driver, name, argv[3]!.trim())
    return answer(await listed(logins, wiring))
  }
  if (command === 'add-code' && argv.length === 2) {
    const brought = bringCode(logins, await (io.stdin ?? readStdin)(), wiring)
    return brought.ok ? answer(addingNow(list, wiring)) : refuse(brought.error)
  }
  if (command === 'add-cancel' && argv.length === 2) {
    cancelAdding(list, wiring)
    return answer(addingNow(list, wiring))
  }
  const { providers } = logins
  if (command === 'providers' && argv.length === 2 && providers) return answer(await providers.list(env))
  if (providers && name !== undefined && argv[3] !== undefined) {
    const provider = argv[3]
    const withKey = argv.length === 5 && argv[4] === '--key'
    if (['add', 'sign-out', 'add-worker'].includes(command!) && (argv.length === 4 || (command === 'add' && withKey))) {
      const account = accountNamed(logins, name, wiring)
      if (account && !theirs(account.name)) return notTheirs(account.name)
      if (command === 'sign-out') {
        if (!account) return refuse(`There is no ${list} account named ${name}.`)
        await providers.signOut(account, provider, env)
        return answer(await listed(logins, wiring))
      }
      if (command === 'add-worker') return addWorker(provider)
      if (!withKey) return began(provider)
      const key = (await (io.stdin ?? readStdin)()).trim()
      if (key === '') return refuse('There is no API key to sign in with.')
      const failed = await signIn(logins, name, wiring, {}, { provider, key })
      return failed === undefined ? answer(await listed(logins, wiring)) : refuse(failed)
    }
  }
  if (command === 'sign-out' && argv.length === 2) {
    if (!theirs(undefined)) return notTheirs(undefined)
    const failed = await signOut(logins, wiring)
    return failed === undefined ? answer(await listed(logins, wiring)) : refuse(failed)
  }
  if (name === undefined || argv.length !== 3) return misread()
  // An account that holds several logins is added by its first one.
  if (command === 'add' && !providers) return began()
  if (command === 'add-worker') return addWorker()
  if (command === 'remove') {
    const account = readAccounts(wiring.path(list)).find(a => a.name === name)
    if (account && !mayRemove(caller, account)) return refuse(`That ${logins.service} account is someone else’s: only they or an owner of the team can remove it.`)
    const gone = await removeAdded(logins, name, wiring)
    if (!gone) return refuse(`There is no added ${list} account named ${name}.`)
    return answer(shownAccounts(readAccounts(wiring.path(list)), caller))
  }
  return misread()
}
