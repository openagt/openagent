import { useCallback, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Info, MoreHorizontal } from 'lucide-react'
import { Linked, Button, isUnreachable, FocusHome, GaugeFace, quotaLeft, Panel, PanelGroup, Skeleton, Slot, Tooltip, TooltipContent, TooltipTrigger, cn, formatAge, formatDateTime, useModuleHost, useOpenAgentDown, usePolled, useViewsAt, type ModuleHost, type ViewPlaces } from '@openagt/ui/module'
import { ModuleSlot } from '@openagt/ui/module/sessions'
import { ClaudeLogo, CodexLogo } from './logos.js'
import type { UiAccountConnectProps, UiAccountProps, UiCardAccount } from './parts/places.js'
import { server, useAgentStates } from './reads.js'
import { InstallAgent } from './setup.js'
import { useReadingAgain } from './reading-again.js'
import { accountWindows, fullWords, keptOutWords } from './accounts.js'
import { paceWords } from './pace.js'

// The accounts each coding agent's runs try, in order: how full each one is, whether it is at a
// limit. Without a module that keeps accounts beside each agent's own login, that login alone (#2930);
// with one (account-rotation), its presses fill the card's places (`parts/places.ts`): adding one at the
// card's title and on an agent's empty row, renaming, sharing and removing one in its open row.
// A row looks as the Overview's other cards' do: the agent's mark, who, where it comes from, and how
// much of it is left in rings. Pressing it opens what is known of it and what can be done with it, the
// own login's Log out among it. Which one a session starts on is picked beside its coding agent: under
// the message box, and for every session in the Default profile.

/** How often the order and the limits are asked again. */
const LIST_EVERY_MS = 30_000
/** How often how full each account is, is asked again: a slower answer, and Claude's own is kept for minutes anyway. */
const USAGE_EVERY_MS = 2 * 60_000
const AGENTS = [
  {
    id: 'claude',
    name: 'Claude Code',
    /** What the account is, by its service: an account at claude.ai. */
    account: 'Claude',
    Logo: ClaudeLogo,
    /** What logs the computer's own CLI in, typed in a terminal: its login shows here by itself. */
    terminal: 'claude auth login',
  },
  {
    id: 'codex',
    name: 'Codex',
    account: 'Codex',
    Logo: CodexLogo,
    terminal: 'codex login',
  },
] as const

/** An agent's list of accounts, as the card knows it: `claude`, `codex`. */
export type AgentId = (typeof AGENTS)[number]['id']

/** Whether `list` is one the card shows. */
export function isAccountsList(list: string): list is AgentId {
  return AGENTS.some(agent => agent.id === list)
}

/** An account, as `account-rotation list` prints it. */
interface Account {
  /** What the commands know it by. */
  name: string
  /** Who it is, for the person's own login while they gave it no name: what to call it. */
  who?: string
  /** The agent has no login of the person's: this computer may not even have it, and it has no row. */
  signedOut?: true
  own: boolean
  /** The computer the person's own login is on. */
  computer?: string
  /** When an added one was added. */
  added?: string
  limitedUntil?: number
  /** When that limit was hit. */
  limitedAt?: number
  /** Its agent refused it, rather than a limit keeping it out: what the agent said. */
  refused?: string
  /** Who its login is at the agent's service, where the agent keeps that. */
  signedInAs?: { name?: string; email?: string; plan?: string }
  /** On a machine shared by a team: whose it is, in words ("@brillout's"), whether it is the caller's, and whether its owner shares it. */
  of?: string
  mine?: boolean
  shared?: true
}

/** How full an account is, as `account-rotation usage` prints it. */
interface Usage {
  name: string
  /** Shortest first. */
  windows: { window: string; percentUsed: number; resetsAt?: number }[]
  /** When this is what its last run saw, rather than a reading now. */
  at?: number
  /** No reading has named it yet, such as an account just added: one is being taken. */
  unread?: true
}

/** What a read answered: its output for each agent, and what it says beside them, or why there is none. A browser keeps this between visits, so a new version reads what an old one kept. */
type Read<T, Beside = object> = { ok: true; accounts: Record<AgentId, T[]> & Beside } | { ok: false; error: string }

/** One of the server part's reads, `list` or `usage`, as the card keeps it. */
async function read<T, Beside = object>(host: ModuleHost, word: 'list' | 'usage'): Promise<Read<T, Beside>> {
  return server(host)
    [word]({})
    .then(
      (output): Read<T, Beside> => ({ ok: true, accounts: output as unknown as Record<AgentId, T[]> & Beside }),
      (err: unknown): Read<T, Beside> => {
        // OpenAgent did not answer: the card keeps what it showed and asks again, rather than say it.
        if (isUnreachable(err)) throw err
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      },
    )
}

/** What `list` says beside the accounts: the agents whose program this computer does not have, whose account cannot be added yet. */
type Listed = { notInstalled?: AgentId[] }

/** What each usage window is called under its ring, and in a sentence. */
const WINDOWS: Record<string, { label: string; said: string }> = {
  five_hour: { label: '5 h', said: 'of 5 hours' },
  seven_day: { label: 'week', said: 'this week' },
  thirty_day: { label: 'month', said: 'this month' },
}

/** Where an account comes from, in a line; on a machine shared by a team, whose it is first, and whether it is shared. */
function source(account: Account): string {
  const where = account.own
    ? account.computer !== undefined
      ? `login on ${account.computer}`
      : 'your login'
    : account.added !== undefined
      ? `added ${formatAge(account.added)}`
      : 'added'
  if (account.of === undefined) return where
  const whose = account.mine ? 'yours' : account.of
  return [whose, account.shared ? 'shared with the team' : where].join(' · ')
}

/** A moment to come, as the open row says it: today's by its time, "9:00 PM"; one within the week by its day too, "Sat 9:00 PM"; else by its date, "Nov 23, 9:00 PM". */
function moment(at: number, now: number): string {
  const time = { hour: 'numeric', minute: '2-digit' } as const
  if (new Date(at).toDateString() === new Date(now).toDateString()) return new Date(at).toLocaleTimeString(undefined, time)
  const soon = at - now < 6 * 24 * 60 * 60_000
  return new Date(at).toLocaleString(undefined, soon ? { weekday: 'short', ...time } : { month: 'short', day: 'numeric', ...time })
}

/** A moment past, as the open row says it: how long ago it was, the moment itself under the pointer. */
function Ago({ at }: { at: number }) {
  const iso = new Date(at).toISOString()
  return (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {formatAge(iso)}
    </time>
  )
}

/** "1st", "2nd", "3rd", "4th". */
function ordinal(at: number): string {
  const n = at + 1
  const tens = n % 100
  return `${n}${tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
}

/** One fact of the open row: its name, then what is known. */
function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="w-20 shrink-0 text-faint-foreground">{name}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

/**
 * Everything known of an account, under its row as it opens (#2529): who its login is at the
 * agent's service and its plan, where it comes from, whose it is on a team, how full each of its
 * windows is, how its week is going (#3356) and when each resets, when that was read, a limit and when it was hit, and its place
 * in the order runs try them.
 */
function AccountFacts({ agent, account, reads, reading, now, place, inUse, next }: { agent: (typeof AGENTS)[number]; account: Account; reads: Usage | undefined; /** How full the accounts are is still being read. */ reading: boolean; now: number; place: { at: number; of: number }; inUse: boolean; next: boolean }) {
  const who = account.signedInAs
  const signedIn = [who?.name, who?.email].filter(Boolean).join(' · ')
  const from = account.own
    ? `Your ${agent.account} login${account.computer !== undefined ? ` on ${account.computer}` : ''}`
    : `Added${account.added !== undefined ? ` ${new Date(account.added).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}` : ''}`
  const windows = reads?.windows ?? []
  return (
    <dl className="space-y-1 text-xs">
      <Fact name="Signed in as">{account.signedOut ? <span className="text-warning">Signed out</span> : signedIn || <span className="text-muted-foreground">Not said by {agent.name}</span>}</Fact>
      {who?.plan !== undefined && <Fact name="Plan">{who.plan}</Fact>}
      <Fact name="From">{from}</Fact>
      {account.of !== undefined && <Fact name="Whose">{[account.mine ? 'Yours' : account.of, account.shared ? 'shared with the team' : 'not shared'].join(' · ')}</Fact>}
      <Fact name="Usage">
        {windows.length === 0 ? (
          <span className="text-muted-foreground">{reading || reads?.unread ? 'Reading…' : account.own ? 'No reading yet' : 'Not used yet'}</span>
        ) : (
          windows.map(window => (
            <span key={window.window} className="block">
              {`${quotaLeft(window.percentUsed)}% left ${WINDOWS[window.window]?.said ?? window.window}`}
              {window.resetsAt !== undefined && window.resetsAt > now && (
                <span className="text-muted-foreground">{`${window.window === 'seven_day' ? `, ${paceWords(window.percentUsed, window.resetsAt, now)}` : ''}, resets ${moment(window.resetsAt, now)}`}</span>
              )}
            </span>
          ))
        )}
      </Fact>
      {windows.length > 0 && <Fact name="Read">{reads?.at !== undefined ? <><Ago at={reads.at} />, by its last run</> : 'Now'}</Fact>}
      {isLimited(account, now) && account.refused === undefined && (
        <Fact name="Limit">
          <span className="text-warning">{`Resets ${moment(account.limitedUntil!, now)}`}</span>
          {account.limitedAt !== undefined && <span className="text-muted-foreground">, hit <Ago at={account.limitedAt} /></span>}
        </Fact>
      )}
      {isLimited(account, now) && account.refused !== undefined && (
        <Fact name="Refused">
          <span className="block text-warning"><Linked text={account.refused} /></span>
          <span className="text-muted-foreground">{`Kept out until ${moment(account.limitedUntil!, now)}`}</span>
        </Fact>
      )}
      {place.of > 1 && <Fact name="Order">{[`${ordinal(place.at)} of ${place.of}`, inUse ? 'in use' : next ? 'next in line' : undefined].filter(Boolean).join(' · ')}</Fact>}
    </dl>
  )
}

/** Whether a limit keeps an account out now. */
const isLimited = (account: Account, now: number): boolean => account.limitedUntil !== undefined && account.limitedUntil > now

/** The accounts a limit does not keep out, in the order runs try them. */
const freeOnes = (accounts: Account[], now: number): Account[] => accounts.filter(each => !isLimited(each, now))

/**
 * The card's grid holds every agent's accounts, one after another: as many columns as fit, never more than there
 * are accounts. An open account's details take the whole card's width under its line of accounts, and `dense` lets
 * the accounts after it stay on that line, so opening one moves none sideways (#3251).
 */
const columns = (accounts: number): string => cn('grid-flow-row-dense grid-cols-1', accounts > 1 && '@[40rem]:grid-cols-2', accounts > 2 && '@[60rem]:grid-cols-3')

/** One place of the grid: 16 in from its edges, a hairline over it and one at its left. Both stand just outside it, so the card's own edge cuts off those of its first line and first column. */
const CELL = 'relative min-w-0 px-4 py-3 text-sm before:absolute before:-top-px before:right-4 before:left-4 before:h-px before:bg-hairline after:absolute after:inset-y-3 after:-left-px after:w-px after:bg-hairline'

/** An open row, and the press that waits for a yes in it: logging the own login out takes the terminal's with it. */
type Opened = { asking?: 'logout' }

/** The views of the modules at a place of the card, each in its module's slot: none where no module fills it. */
function CardViews<Props extends object>({ views, props, label }: { views: readonly { package: string; id: string; View: ComponentType<Props> }[]; props: Props; label: string }) {
  return (
    <>
      {views.map(view => (
        <ModuleSlot key={`${view.package}/${view.id}`} package={view.package} label={label}>
          <view.View {...props} />
        </ModuleSlot>
      ))}
    </>
  )
}

function AgentAccounts({ agent, accounts, usage, reading, onPress, onChanged, busy, missing }: { agent: (typeof AGENTS)[number]; accounts: Account[]; usage: Usage[]; reading: boolean; onPress: (press: () => Promise<{ ok: true } | { ok: false; error: string }>) => void; onChanged: (failed?: string) => void; busy: boolean; /** What stands in the agent's place while it has no account. */ missing: ReactNode }) {
  // One row is open at a time.
  const [open, setOpen] = useState<{ name: string } & Opened>()
  const now = Date.now()
  const free = freeOnes(accounts, now)
  // A press closes the row it was made in: what it changed shows in the list read again.
  const press = (made: () => Promise<{ ok: true } | { ok: false; error: string }>): void => {
    setOpen(undefined)
    onPress(made)
  }
  const changed = (failed?: string): void => {
    if (failed === undefined) setOpen(undefined)
    onChanged(failed)
  }
  return (
    // One item of the card per agent, for a screen reader; its accounts stand in the card's own grid.
    <li className="contents">
      <FocusHome as="section" aria-label={agent.name} className="contents">
        {/* An agent with no account keeps its place on the card, as a row that adds one. */}
        {accounts.length === 0 && missing}
        <ul className="contents">
          {accounts.map((account, index) => (
            <AccountRow
              key={account.name}
              agent={agent}
              account={account}
              reads={usage.find(each => each.name === account.name)}
              reading={reading}
              now={now}
              inUse={accounts.length > 1 && free[0] === account}
              next={accounts.length > 1 && free[1] === account}
              place={{ at: index, of: accounts.length }}
              open={open?.name === account.name ? open : undefined}
              onOpen={opened => setOpen(opened && { ...opened, name: account.name })}
              onPress={press}
              onChanged={changed}
              busy={busy}
            />
          ))}
        </ul>
      </FocusHome>
    </li>
  )
}

/** One account's row: who it is, where it comes from, how full it is; pressed, what can be done with it. */
function AccountRow({
  agent,
  account,
  reads,
  reading,
  now,
  inUse,
  next,
  place,
  open,
  onOpen,
  onPress,
  onChanged,
  busy,
}: {
  agent: (typeof AGENTS)[number]
  account: Account
  reads: Usage | undefined
  reading: boolean
  now: number
  /** Runs are on it now, of two accounts or more. */
  inUse: boolean
  /** Runs go to it next, of two accounts or more. */
  next: boolean
  /** Its place in the order runs try them, of how many: the first is first already. */
  place: { at: number; of: number }
  /** Undefined while the row is closed. */
  open: Opened | undefined
  onOpen: (open: Opened | undefined) => void
  /** A press of the card's own: logging the own login out. */
  onPress: (press: () => Promise<{ ok: true } | { ok: false; error: string }>) => void
  /** A module's press ended: the card reads the accounts again, and says why it did not go through. */
  onChanged: (failed?: string) => void
  busy: boolean
}) {
  const limited = isLimited(account, now)
  // No reading has named it yet, nor its last run anything: its first reading is under way, its ring turning rather than a dash (#2796).
  const firstReading = reads?.unread === true && reads.windows.length === 0
  // A full window keeps it out until it resets as a limit does, said so as one is (#2535).
  const full = fullWords(accountWindows(reads?.windows ?? []), now)
  // An added account whose login is gone: said, and signed in to again from its open row.
  const out = account.signedOut === true && !account.own
  const shown = account.who ?? account.name
  const isOpen = open !== undefined
  const cancel = useRef<HTMLButtonElement>(null)
  const host = useModuleHost()
  const card: UiAccountProps = {
    list: agent.id,
    account: { name: account.name, shown, own: account.own, ...(out ? { signedOut: true as const } : {}), ...(account.of !== undefined ? { of: account.of } : {}), ...(account.mine !== undefined ? { mine: account.mine } : {}), ...(account.shared ? { shared: true as const } : {}) } satisfies UiCardAccount,
    busy,
    onChanged,
  }
  return (
    // The account's place in the grid, lit under the pointer, its press covering it; open, its details after it.
    // Where accounts stand side by side, the open one and its details are lit as one.
    <li className="contents">
      <div
        className={cn(
          CELL,
          'pointer-fine:hover:bg-foreground/4 has-[[data-cover]:active]:bg-foreground/8',
          'has-[[data-cover]:focus-visible]:ring-2 has-[[data-cover]:focus-visible]:ring-focus has-[[data-cover]:focus-visible]:ring-inset',
          isOpen && 'pb-2 @[40rem]:bg-foreground/4',
        )}
      >
        <button
          data-cover
          type="button"
          aria-label={`Details of ${shown}`}
          aria-expanded={isOpen}
          onClick={() => onOpen(isOpen ? undefined : {})}
          className="flex w-full min-w-0 items-start gap-3 text-left outline-none after:absolute after:inset-0"
        >
          <span className="flex h-5 w-4 shrink-0 items-center">
            <agent.Logo className="size-4 text-muted-foreground" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate font-medium">{shown}</span>
              {inUse && <span className="shrink-0 text-xs text-success">in use</span>}
            </span>
            <span className={cn('mt-1 block truncate text-xs', limited || out || full !== undefined ? 'text-warning' : 'text-muted-foreground')}>{out ? 'signed out: sign in again' : limited ? keptOutWords({ limitedUntil: account.limitedUntil!, refused: account.refused }, now) : (full ?? source(account))}</span>
          </span>
          <MoreHorizontal className="size-4 shrink-0 self-center text-muted-foreground" aria-hidden />
          {reading ? (
            <Skeleton className="size-8 shrink-0 self-center rounded-full" />
          ) : (reads?.windows.length ?? 0) > 0 ? (
            <span className="flex shrink-0 gap-1.5 self-center">
              {reads!.windows.map(window => {
                const words = WINDOWS[window.window]
                const left = quotaLeft(window.percentUsed)
                return (
                  <span key={window.window} role="meter" aria-label={words?.label ?? window.window} aria-valuenow={left} aria-valuemin={0} aria-valuemax={100} title={`${left}% left ${words?.said ?? ''}`} className="flex w-8 flex-col items-center">
                    <GaugeFace label={words?.label ?? window.window} left={left} />
                  </span>
                )
              })}
            </span>
          ) : (
            // Every row has its ring, so a row with nothing to say still lines up; a dash claims no number. While its first reading is
            // under way an arc turns round it, where its usage then shows: nothing moves as the reading comes in (#2802).
            <span title={firstReading ? 'Getting usage…' : account.own ? 'No reading of its usage yet' : 'Not used yet'} className="flex w-8 shrink-0 flex-col items-center self-center">
              <GaugeFace label="usage" left={undefined} busy={firstReading} />
            </span>
          )}
        </button>
      </div>
      {isOpen && (
        <div className="col-span-full space-y-1.5 pr-4 pb-3 pl-11 text-sm @[40rem]:bg-foreground/4">
          <AccountFacts agent={agent} account={account} reads={reads} reading={reading} now={now} place={place} inUse={inUse} next={next} />
          <AccountParts at="name" props={card} />
          {/* Its presses give way to the question and back: the keyboard stays among them, on the way out of the question. */}
          <FocusHome landing={cancel} className="space-y-1.5">
            {open.asking ? (
              <>
                <p className="text-xs text-muted-foreground">{`Logs ${agent.name} out on ${account.computer ?? 'this computer'}, your terminal too.`}</p>
                <div role="group" aria-label={`Log out ${shown}`} className="flex items-center gap-1">
                  <Button size="sm" variant="destructive" disabled={busy} onClick={() => onPress(() => server(host).logOutOwn({ list: agent.id }).then(() => ({ ok: true as const }), (err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) })))}>
                    Log out
                  </Button>
                  <Button ref={cancel} size="sm" variant="ghost" disabled={busy} onClick={() => onOpen({})}>
                    Cancel
                  </Button>
                </div>
              </>
            ) : (
              <div className="-ml-2 flex flex-wrap items-center gap-1">
                <AccountParts at="press" props={card} />
                {account.own && account.mine !== false && (
                  <Button variant="ghost" size="sm" className="hover:text-danger" disabled={busy} aria-label={`Log out ${shown}`} onClick={() => onOpen({ asking: 'logout' })}>
                    Log out
                  </Button>
                )}
              </div>
            )}
          </FocusHome>
        </div>
      )}
    </li>
  )
}

/** The modules' parts of an account's open row at `at`: its name, or its presses. */
function AccountParts({ at, props }: { at: ViewPlaces['accounts.account']['entry']['at']; props: UiAccountProps }) {
  const views = useViewsAt('accounts.account', undefined).filter(view => view.at === at)
  return <CardViews views={views} props={props} label="account press" />
}

/**
 * The press that gives a coding agent an account, a module's (`accounts.connect`): on the card's row of an agent
 * with none, and in the window that connects one. With none, the command a terminal logs the agent in with: its
 * login shows on the card by itself.
 */
export function ConnectAgent(props: UiAccountConnectProps) {
  const views = useViewsAt('accounts.connect', undefined)
  const agent = AGENTS.find(each => each.id === props.list)
  if (views.length > 0) return <CardViews views={views.slice(0, 1)} props={props} label="press that adds an account" />
  // On the agent's own row its name is said already; in the window that connects one, it is not.
  return agent ? (
    <span className="text-xs text-muted-foreground">
      {props.label === undefined ? `${agent.name}, in a terminal: ` : 'In a terminal: '}
      <code className="rounded-sm bg-muted px-1 font-mono">{agent.terminal}</code>
    </span>
  ) : null
}

/**
 * An agent with no account, as a row of the card: its name, that it has none, and the press that
 * adds one. Where this computer does not have the agent's program, the press installs it first.
 */
function NoAccount({ agent, installed, primary, disabled, onEnded }: { agent: (typeof AGENTS)[number]; installed: boolean; /** Whether its press is the page's primary: the first agent's, while no agent has an account. */ primary: boolean; disabled: boolean; /** A sign-in ended: the accounts may have changed. */ onEnded: () => void }) {
  const { states, reload } = useAgentStates(useModuleHost())
  const state = installed ? undefined : states?.find(one => one.list === agent.id)
  return (
    <div className={cn(CELL, 'space-y-2')}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex h-5 w-4 shrink-0 items-center self-start">
          <agent.Logo className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{agent.name}</span>
          <span className="mt-1 block text-xs text-muted-foreground">{installed ? 'No account' : 'Not installed'}</span>
        </span>
        {installed && <ConnectAgent list={agent.id} label="Add account" {...(primary ? { primary: true } : {})} {...(disabled ? { disabled: true } : {})} onEnded={onEnded} />}
      </div>
      {/* Its install, with the command it runs, under its name: the two take the row's width. */}
      {!installed && state && (
        <div className="pl-7">
          <InstallAgent state={state} onChanged={() => void reload()} variant="secondary" />
        </div>
      )}
    </div>
  )
}

/** The card on the Overview: no press of it is the page's primary, which is the box's, or the first step's. */
export function OverviewAccounts() {
  return <AccountsCard quiet />
}

export function AccountsCard({ quiet = false }: { /** No press of the card is the page's primary. */ quiet?: boolean }) {
  const host = useModuleHost()
  const { value: list, state, reload } = usePolled<Read<Account, Listed> | undefined>(() => read<Account, Listed>(host, 'list'), undefined, LIST_EVERY_MS, [], { remember: 'account-rotation:list', stored: true })
  const { value: usage, reload: reloadUsage } = usePolled<Read<Usage> | undefined>(() => read<Usage>(host, 'usage'), undefined, USAGE_EVERY_MS, [], { remember: 'account-rotation:usage', stored: true })
  useReadingAgain(usage?.ok ? usage.accounts : undefined, reloadUsage)
  const adds = useViewsAt('accounts.add', undefined)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string>()
  // What the press that adds an account says under the card, by its module.
  const [said, setSaid] = useState<Readonly<Record<string, string>>>({})
  const down = useOpenAgentDown()
  const reloadAll = useCallback((): void => {
    void reload()
    void reloadUsage()
  }, [reload, reloadUsage])

  const press = (made: () => Promise<{ ok: true } | { ok: false; error: string }>): void => {
    setBusy(true)
    setFailed(undefined)
    void made()
      .then(answer => {
        if (!answer.ok) setFailed(answer.error)
        return Promise.all([reload(), reloadUsage()])
      })
      .finally(() => setBusy(false))
  }
  const changed = (why?: string): void => {
    setFailed(why)
    // A renamed account's usage goes by its new name.
    reloadAll()
  }

  // Rotation does something only for an agent with two accounts or more.
  // The person's own login, logged out, is not one to list; an added one signed out is, with its way back in.
  const shown = (agent: AgentId): Account[] => (list?.ok ? (list.accounts[agent] ?? []).filter(account => !(account.signedOut && account.own)) : [])
  const rotates = AGENTS.some(agent => shown(agent.id).length > 1)
  // An account is added with its agent's program: one not installed is offered no Add.
  const installed = (agent: AgentId): boolean => !(list?.ok && list.accounts.notInstalled?.includes(agent))
  const addable = AGENTS.filter(agent => installed(agent.id))
  const none = list?.ok === true && AGENTS.every(agent => shown(agent.id).length === 0)
  return (
    <PanelGroup
      bare
      title="Coding agent accounts"
      action={
        <>
          {/* What happens at a limit, said only where it does something: an agent with two accounts or more. */}
          {rotates && (
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="What happens at an account's limit" className="text-muted-foreground" />}>
                <Info className="size-4" aria-hidden />
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">When an account hits its limit, the next free one of the same agent takes the run over where it stopped.</TooltipContent>
            </Tooltip>
          )}
          {/* An account, at the heading: a module's press, which asks whose agent it is for. */}
          {list?.ok &&
            adds.map(view => {
              const key = `${view.package}/${view.id}`
              return (
                <ModuleSlot key={key} package={view.package} label="press that adds an account">
                  <view.View
                    lists={AGENTS.map(agent => ({ list: agent.id, installed: installed(agent.id), names: (list.accounts[agent.id] ?? []).map(account => account.who ?? account.name) }))}
                    onChanged={reloadAll}
                    say={words => setSaid(now => (now[key] === words ? now : Object.fromEntries(Object.entries({ ...now, [key]: words }).filter(([, each]) => each !== undefined)) as Record<string, string>))}
                  />
                </ModuleSlot>
              )
            })}
        </>
      }
    >
      {/* Waits in the room of its emptiest answer: a row an agent. */}
      <Slot className="@container" of={{ value: list, state }} shape={<Skeleton className="h-31 w-full rounded-lg" />}>
        {list =>
          !list!.ok ? (
            <p className="text-sm text-danger"><Linked text={list!.error} /></p>
          ) : (
            <Panel className={columns(AGENTS.reduce((sum, agent) => sum + Math.max(shown(agent.id).length, 1), 0))}>
              {AGENTS.map(agent => (
                <AgentAccounts
                  key={agent.id}
                  agent={agent}
                  accounts={shown(agent.id)}
                  usage={usage?.ok ? (usage.accounts[agent.id] ?? []) : []}
                  reading={usage === undefined}
                  busy={busy || down}
                  onPress={press}
                  onChanged={changed}
                  missing={<NoAccount agent={agent} installed={installed(agent.id)} primary={!quiet && none && addable[0] === agent} disabled={down} onEnded={reloadAll} />}
                />
              ))}
            </Panel>
          )
        }
      </Slot>
      {failed !== undefined && <p className="mt-2 text-sm text-danger"><Linked text={failed} /></p>}
      {/* What a module's press says under the card, as a sign-in that did not go through while nobody watched it. */}
      {Object.entries(said).map(([key, words]) => (
        <p key={key} role="alert" className="mt-2 whitespace-pre-line text-xs text-danger">
          <Linked text={words} />
        </p>
      ))}
    </PanelGroup>
  )
}
