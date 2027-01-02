import { accountsFor, accountsPath, atProvider, freesIn, markLimited, isLimited, noneTicked, noteWindows, pickAccount, preferredFirst, readAccounts, usableAccounts, withLogin } from './accounts.js'
import { firstFree, readingHasRoom, stillLimited } from './recheck.js'
import type { TeamCaller } from '@openagt/team'
import { switchedAccountPrompt, switchedNotice } from '../log/go-on.js'
import type { AccountProviders, AccountRotation, AccountTurn, AgentAccount, AgentLogins, DriverTurn, RotatedTurn } from '@openagt/agent-driver'

// The rotation a driver is handed (`AccountRotation`): a turn runs on the first
// free account in the order the list is taken in, and one its account's limit stops, or its agent refuses the account,
// goes on, the same conversation, with the next free one. The list and its order are
// `accounts.ts`'s; what a session may use of it is its caller's (`AccountsOption`).

/** Which accounts file a session runs on, and the account it starts on when that one is free. */
export interface AccountsOption {
  /** The file. Default the list's own {@link accountsPath} in the session's environment. */
  path?: string
  /** The account to start on, by name: the session's, its profile's or a scheduler's pick. Else the first free one, the one that resets first ({@link accountsFor}). */
  prefer?: string
  /** The accounts this session may use, by name: the ones its agent profile ticks. All of them when unsaid. With none of these there, its turns fail, saying so. */
  only?: readonly string[]
  /** On a computer shared by a team, who the session is for: only their accounts and the shared ones are taken. */
  caller?: TeamCaller
  /** The clock, for tests. */
  now?: () => number
  /** Whether the agent has a login of the person's own here. Default what it keeps in the session's environment ({@link AgentLogins.ownLoginThere}). */
  ownLoginThere?: (env: NodeJS.ProcessEnv) => boolean
}

/** Every account the session may use is at its limit, or refused by its agent: the turn cannot go on. */
export class UsageLimitError extends Error {
  override readonly name = 'UsageLimitError'
}

/** What {@link turnOnAccounts} runs a turn with. */
export interface TurnOnAccounts extends RotatedTurn {
  option: AccountsOption
  /** The file. */
  path: string
  /** The agent's name as a person reads it: "Claude", "Codex". */
  agent: string
  /** Whether the agent has a login of the person's own here: without one, the turn takes an added account. */
  ownThere?: boolean
  /** Whether an added account still has its login here: one signed out takes no turn. */
  addedThere?: (account: AgentAccount) => boolean
  /** Whether an account a limit keeps out still is at it, asked of its agent: one with room again is freed on the list. Unsaid: it is, until the limit frees. */
  stillLimited?: (account: AgentAccount) => Promise<boolean>
  /** For an agent whose accounts do not all have the same models: which provider's limit a model counts on, and whether an account has it. Another account takes a turn over only where it has the session's model. */
  models?: { of: AccountProviders['of']; has: (account: AgentAccount, model: string) => Promise<boolean> }
}

/** Why no account can take the turn: each is at its limit, and the first to free says when; or its agent refused it, which no wait ends. */
function noneFree(accounts: AgentAccount[], agent: string, now: number): string {
  const refused = accounts.filter(a => a.refused !== undefined)
  const first = accounts.filter(a => a.limitedUntil !== undefined && a.refused === undefined).sort((a, b) => a.limitedUntil! - b.limitedUntil!)[0]
  if (refused.length > 0) {
    const limited = first?.limitedUntil !== undefined ? `, and ${first.name}'s is at its limit, free again in ${freesIn(first.limitedUntil, now)}` : ''
    return `No ${agent} account can be used now: ${agent} refused ${refused.map(a => `${a.name}'s`).join(' and ')}${limited}. Settings › Accounts says why.`
  }
  const count = accounts.length === 1 ? `The ${agent} account is at its` : `All ${accounts.length} ${agent} accounts are at their`
  return `${count} limit${first?.limitedUntil !== undefined ? `: ${first.name}'s is free again in ${freesIn(first.limitedUntil, now)}` : ''}.`
}

/**
 * Why the session does not go on on the account a message picked, `picked`, but on `on`: one it may
 * not use (another's, not among its profile's), one still at its limit (asked of its agent first),
 * or one its agent refused.
 */
export function pickPassedOver(picked: string, on: string, agent: string, usable: readonly AgentAccount[]): string {
  const account = usable.find(one => one.name === picked)
  const why = account === undefined ? `${picked} is not one of the ${agent} accounts this session can use` : account.refused !== undefined ? `${agent} refused ${picked}'s account` : `${picked}'s ${agent} account is still at its limit`
  return `${why}: the session continues on ${on}'s.`
}

/**
 * A turn on the person's accounts: on the one the session is on, or the first free one. The
 * account's windows are kept as the turn says them; a turn its account's limit stops marks the
 * account limited until it frees, and the same conversation goes on with the next free account,
 * told to go on where it stopped. An account its agent refused (its plan ended, a payment is past
 * due) is kept out the same, for a few hours, and passed over the same. An account a limit keeps
 * out is asked of its agent before it is passed over, as the limit may be gone (a bigger plan), but
 * not one this turn's own limit just stopped. Every account at its limit ends the turn. One account
 * is no choice: the turn tries it, as one always did, whatever a limit said of it before; one at
 * its limit, or refused, is kept out of unattended work alone, which waits for it. An
 * account the prompt picks ({@link DriverPromptOptions.account}) is the one the session is on from
 * this turn: asked of its agent first where a limit keeps it out, and passed over, saying why, where
 * it still is, or where the session may not use it. Where the accounts do not all have the same
 * models ({@link TurnOnAccounts.models}), the turn is tried on its first account whatever the model,
 * as its agent says best what is wrong; only one that has the model goes on for it, and a limit
 * keeps an account out for the models of its provider alone.
 */
export async function turnOnAccounts(on: TurnOnAccounts): Promise<DriverTurn> {
  const now = on.option.now ?? Date.now
  // The model the turn is on, as it was picked, else as the turn says: what its limit is of.
  let model = on.opts.model
  const provider = (): string | undefined => (model !== undefined ? on.models?.of(model) : undefined)
  const usable = (all: AgentAccount[]): AgentAccount[] => withLogin(usableAccounts(accountsFor(all, on.option.caller, now()), on.option.only), on.ownThere ?? true, on.addedThere).map(account => atProvider(account, provider()))
  const ended = (result: AccountTurn): DriverTurn => {
    if (result.turn === undefined) throw result.failure
    return result.turn
  }
  const first = usable(readAccounts(on.path))
  if (first.length === 0 && on.option.only !== undefined) throw new Error(noneTicked(on.agent, on.option.only))
  if (first.length < 2) {
    // Which one it is on, for its record, as with two or more: the session's line says it, with how full it is (#2776).
    if (first[0] !== undefined) on.emit({ type: 'account', account: first[0].name })
    const result = await on.run(first[0]!, on.text, on.opts)
    // One at its limit, or that its agent refused, is no choice either, but kept out as with two or more: unattended work waits for it rather than fail on it again.
    // Not for one model's own limit, with room for the others: with no other account to ask first, those would wait for it too.
    const limited = result.limited && !on.stopped() && !(result.windows !== undefined && readingHasRoom(result.windows, now()))
    if ((limited || result.refused !== undefined) && first[0] !== undefined) {
      model ??= result.model
      markLimited(first[0].name, result.refused === undefined ? result.resetsAt : undefined, now(), on.path, result.refused, provider())
    }
    return ended(result)
  }
  // An account a message picked: the session goes on on it from this turn on, where it is one the session may use.
  const picked = on.opts.account
  if (picked !== undefined && first.some(account => account.name === picked)) on.current.account = picked
  let said = on.text
  let sent = on.opts
  // The accounts this turn's own limits stopped: what their agent says of them now is what it just said.
  const hit = new Set<string>()
  const stillOut = (account: AgentAccount): Promise<boolean> => (hit.has(account.name) || !on.stillLimited ? Promise.resolve(true) : on.stillLimited(account))
  /** The accounts that have the turn's model, all of them where each agent's account has the same. */
  const having = async (accounts: AgentAccount[]): Promise<AgentAccount[]> => {
    const { models } = on
    if (models === undefined || model === undefined) return accounts
    const wanted = model
    const has = await Promise.all(accounts.map(account => models.has(account, wanted).catch(() => false)))
    return accounts.filter((_, at) => has[at])
  }
  /** Why no account goes on, of `accounts`, the ones at their limit among them: the others do not have the model. */
  const stuck = (accounts: AgentAccount[]): UsageLimitError => {
    const limited = accounts.filter(account => isLimited(account, now()))
    const others = accounts.length - limited.length
    return new UsageLimitError(`${noneFree(limited, on.agent, now())}${others > 0 ? ` No other account has the model ${model}.` : ''}`)
  }
  for (;;) {
    // The one the session is on, else the one it prefers, else the list's order.
    const [head, ...others] = preferredFirst(preferredFirst(usable(readAccounts(on.path)), on.option.prefer), on.current.account)
    const account = (await firstFree([head!], stillOut, now())) ?? (await firstFree(await having(others), stillOut, now()))
    if (account === undefined) throw stuck(usable(readAccounts(on.path)))
    // The account picked, passed over: why, before the turn goes on on another.
    if (picked !== undefined && account.name !== picked && hit.size === 0) on.emit({ type: 'notice', message: pickPassedOver(picked, account.name, on.agent, first) })
    on.current.account = account.name
    // Which of them it is on, for its record: the session's line says it beside the model.
    on.emit({ type: 'account', account: account.name })
    const result = await on.run(account, said, sent)
    if (result.windows) noteWindows(account.name, result.windows, now(), on.path)
    const refused = result.refused !== undefined
    if ((!result.limited && !refused) || on.stopped()) return ended(result)
    hit.add(account.name)
    model ??= result.model
    const left = usable(markLimited(account.name, refused ? undefined : result.resetsAt, now(), on.path, result.refused, provider()))
    const next = await firstFree(await having(left.filter(({ name }) => !hit.has(name))), stillOut, now())
    const after = usable(readAccounts(on.path))
    if (next === undefined) throw stuck(after)
    const frees = after.find(a => a.name === account.name)?.limitedUntil
    on.emit({ type: 'notice', message: switchedNotice({ from: account.name, to: next.name, agent: on.agent, ...(frees !== undefined ? { freesIn: freesIn(frees, now()) } : {}), ...(refused ? { refused: true as const } : {}) }) })
    on.current.account = next.name
    if (result.agentProviderSessionId !== undefined) on.continueFrom(result.agentProviderSessionId)
    // The prompt is in the conversation already: the next account is told to go on with it, and
    // nothing of what went with it is handed over twice.
    const { attached: _attached, added: _added, images: _images, files: _files, inbox: _inbox, onInboxLine: _onInboxLine, ...rest } = on.opts
    said = switchedAccountPrompt(on.agent, refused)
    sent = { ...rest, ...(on.models !== undefined && model !== undefined ? { model } : {}), resume: true }
  }
}

/** The accounts of an agent's list, as its driver is handed them: what its sessions run on. */
export function accountRotation(logins: Pick<AgentLogins, 'list' | 'service' | 'ownLoginThere' | 'addedLoginThere' | 'usage' | 'providers'>, option: AccountsOption = {}): AccountRotation {
  const path = (env: NodeJS.ProcessEnv): string => option.path ?? accountsPath(logins.list, env)
  const ownThere = (env: NodeJS.ProcessEnv): boolean => (option.ownLoginThere ?? logins.ownLoginThere)(env)
  const { providers } = logins
  const addedThere = (env: NodeJS.ProcessEnv) => (account: AgentAccount): boolean => logins.addedLoginThere?.(account, env) !== false
  return {
    // The one a session starts on, among the ones it may take: its person's and the shared ones, of the ones its profile names. One is no choice, as for a turn.
    first: env => {
      const now = (option.now ?? Date.now)()
      const all = withLogin(usableAccounts(accountsFor(readAccounts(path(env)), option.caller, now), option.only), ownThere(env), addedThere(env))
      return all.length < 2 ? all[0] : pickAccount(all, now, option.prefer)
    },
    turn: (env, on) => turnOnAccounts({ ...on, ...(providers ? { models: { of: providers.of, has: (account, model) => providers.hasModel(account, model, env) } } : {}), option, path: path(env), agent: logins.service, ownThere: ownThere(env), addedThere: addedThere(env), stillLimited: account => stillLimited(account, logins, env, (option.now ?? Date.now)(), path(env)) }),
  }
}
