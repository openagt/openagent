import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Check, Copy, Info, MoreHorizontal, Plus } from 'lucide-react'
import { Linked, Button, HEADING_PRESS_CLASS, isUnreachable, useAction, useAskOn, Dialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, FocusHome, GaugeFace, quotaLeft, Input, Panel, PanelGroup, Skeleton, Slot, Tooltip, TooltipContent, TooltipTrigger, ToggleRow, cn, formatAge, formatDateTime, useModuleHost, useOpenAgentDown, usePerson, usePolled, type ModuleHost } from '@openagt/ui/module'
import { ClaudeLogo, CodexLogo } from './logos.js'
import { server, useAgentStates } from './reads.js'
import { InstallAgent } from './setup.js'
import { useReadingAgain } from './reading-again.js'
import { accountWindows, fullWords, keptOutWords } from './accounts.js'
import { paceWords } from './pace.js'

// The accounts each coding agent's runs try, in order: how full each one is, whether it is at a
// limit, adding one: the command's own sign-in, which goes on by itself while the card follows it,
// in a dialog the "Add" at the card's title opens (his pick over a sign-in unfolding inside the card).
// A row looks as the Overview's other cards' do: the agent's mark, who, where it comes from, and how
// much of it is left in rings. Pressing it opens what can be done with it: renaming it, removing it,
// logging out. Which one a session starts on is picked beside its coding agent: under the message
// box, and for every session in the Default profile.

/** How often the order and the limits are asked again. */
const LIST_EVERY_MS = 30_000
/** How often how full each account is, is asked again: a slower answer, and Claude's own is kept for minutes anyway. */
const USAGE_EVERY_MS = 2 * 60_000
/** How often a sign-in under way is followed. */
const ADDING_EVERY_MS = 2_000

const AGENTS = [
  {
    id: 'claude',
    name: 'Claude Code',
    /** What the account is, by its service: an account at claude.ai. */
    account: 'Claude',
    Logo: ClaudeLogo,
    logIn: 'Log in to Claude',
    /** What logs the computer's own CLI in, typed in a terminal: its login shows here by itself. */
    terminal: 'claude auth login',
    help: "Opens this computer's browser, where you sign in to that account. If the browser is signed in to another account, copy the link into a private window, and paste the code it shows back here. The login is kept on this computer alone, and its usage shows here.",
    helpNoBrowser: "Gives you a page to open in a private window, so the browser's own account stays out of it: sign in there to that account, and paste the code it shows back here. The login is kept on this computer alone, and its usage shows here.",
    remove: 'Runs no longer use it, and its login is taken off this computer.',
    adding: (name: string) => `Adding ${name}'s account: say yes in the page this computer's browser opened, signed in to ${name}'s Claude account.`,
  },
  {
    id: 'codex',
    name: 'Codex',
    account: 'Codex',
    Logo: CodexLogo,
    logIn: 'Log in to Codex',
    terminal: 'codex login',
    help: "Opens this computer's browser, where you sign in once to that account. If the browser is signed in to another account, copy the link into a private window. The login is kept on this computer alone.",
    helpNoBrowser: "Gives you a code to type at ChatGPT's page on your own device, signed in to that account: in a private window if the browser is signed in to another. If it asks, first allow device code sign-in in ChatGPT's security settings. The login is kept on this computer alone.",
    remove: 'Runs no longer use it, and its login is taken off this computer.',
    adding: (name: string) => `Adding ${name}'s account: sign in to ${name}'s ChatGPT account in the page this computer's browser opened.`,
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

/** How adding stands for one agent, as `account-rotation adding` prints it. Never kept in the browser: it may hold a page to sign in at. */
interface AddingNow {
  adding?: { name: string; url?: string; code?: string; paste?: true; checking?: true; refused?: true }
  failed?: string
  /** This computer has no browser (Linux with no display): the person signs in on their own device. */
  noBrowser?: true
}

/** What a read answered: its output for each agent, and what it says beside them, or why there is none. A browser keeps this between visits, so a new version reads what an old one kept. */
type Read<T, Beside = object> = { ok: true; accounts: Record<AgentId, T[]> & Beside } | { ok: false; error: string }

/** Change the accounts, by the words of the command an agent is taught (`account-rotation`, `SKILL.md`); `code` is the one a sign-in waits for. */
const change = (host: ModuleHost, args: string[], code?: string) => host.callComputer('changeAccounts', { args, ...(code !== undefined ? { code } : {}) })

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

/** The field that names the account anew: its name as shown, saved by the press beside it. */
function RenameAccount({ shown, busy, onRename }: { shown: string; busy: boolean; onRename: (name: string) => void }) {
  const [name, setName] = useState(shown)
  const said = name.trim()
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={event => {
        event.preventDefault()
        if (said !== '' && said !== shown) onRename(said)
      }}
    >
      <Input name="account-name" aria-label="Account name" value={name} onChange={event => setName(event.target.value)} className="h-8 min-w-0 max-w-56 grow text-sm" />
      <Button type="submit" size="sm" variant="secondary" disabled={busy || said === '' || said === shown}>
        Rename
      </Button>
    </form>
  )
}

/** Whether a limit keeps an account out now. */
const isLimited = (account: Account, now: number): boolean => account.limitedUntil !== undefined && account.limitedUntil > now

/** The accounts a limit does not keep out, in the order runs try them. */
const freeOnes = (accounts: Account[], now: number): Account[] => accounts.filter(each => !isLimited(each, now))

/** What a code Claude did not take is told as: its page still has the right one. */
const REFUSED_WORDS = "Claude didn't take that code. Copy it whole from its page, and paste it again."

/** A sign-in under way: a page to open in a private window, as the browser is usually signed in to another account (#2756), or on another device: Claude's page whose code is pasted back here, Codex's code typed at its page; else this computer's browser, its page to copy into a private window. */
function SigningIn({ agent, adding, noBrowser, onChanged }: { agent: (typeof AGENTS)[number]; adding: NonNullable<AddingNow['adding']>; noBrowser: boolean; onChanged: () => void }) {
  const host = useModuleHost()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string>()
  // What was copied last: its press shows the check.
  const [copied, setCopied] = useState<string>()
  const down = useOpenAgentDown()
  const send = async (): Promise<void> => {
    setError(undefined)
    const done = await change(host, ['add-code', agent.id], code)
    if (!done.ok) setError(done.error)
    onChanged()
  }
  const copy = (text: string): void =>
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(text),
      () => {},
    )
  const copyIcon = (text: string): ReactNode => (copied === text ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />)
  const copyLink = (url: string): ReactNode => (
    <Button size="sm" variant="secondary" onClick={() => copy(url)}>
      {copyIcon(url)}
      {copied === url ? 'Copied' : 'Copy link for a private window'}
    </Button>
  )
  if (adding.code !== undefined && adding.url !== undefined)
    return (
      <div role="status" className="space-y-2 text-xs">
        <p className="text-muted-foreground">
          Type this code at the page below, in a private window signed in to {adding.name}'s ChatGPT account. If it asks, first allow device code sign-in in ChatGPT's security settings.
        </p>
        <div className="flex items-center gap-2">
          <code className="rounded-sm bg-muted px-2 py-1 font-mono text-sm font-medium tracking-wider">{adding.code}</code>
          <Button size="sm" variant="ghost" aria-label="Copy the code" onClick={() => copy(adding.code!)}>
            {copyIcon(adding.code)}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {copyLink(adding.url)}
          <a href={adding.url} target="_blank" rel="noreferrer" className="text-[var(--color-primary)] underline-offset-2 hover:underline">
            {adding.url.replace(/^https:\/\//, '')}
          </a>
        </div>
      </div>
    )
  if (adding.paste && adding.url !== undefined)
    return (
      <div role="status" className="space-y-2">
        <p className="text-xs text-muted-foreground">
          {noBrowser ? '' : `If the page this computer's browser opened is signed in to ${adding.name}'s Claude account, press Authorize there. Else: `}
          Open the link in a private window, sign in to {adding.name}'s Claude account, press Authorize, and paste the code it shows.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {copyLink(adding.url)}
          <a href={adding.url} target="_blank" rel="noreferrer" className="text-xs text-[var(--color-primary)] underline-offset-2 hover:underline">
            Open Claude ↗
          </a>
        </div>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={event => {
            event.preventDefault()
            void send()
          }}
        >
          <Input name="login-code" aria-label="Code from Claude" placeholder="Paste the code it shows" value={code} onChange={event => setCode(event.target.value)} className="h-9 min-w-0 grow basis-40 text-sm" />
          <Button type="submit" disabled={code.trim() === '' || adding.checking === true || down}>
            {adding.checking ? 'Checking…' : 'Done'}
          </Button>
        </form>
        {(error ?? (adding.refused ? REFUSED_WORDS : undefined)) !== undefined && (
          <p role="alert" className="text-xs text-danger">
            <Linked text={error ?? REFUSED_WORDS} />
          </p>
        )}
      </div>
    )
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <p className="text-xs text-muted-foreground">{noBrowser ? `Adding ${adding.name}'s account: getting the page to sign in at…` : agent.adding(adding.name)}</p>
      {adding.url !== undefined && copyLink(adding.url)}
    </div>
  )
}

/**
 * What the dialog that adds an account holds: asking whose account it is, the sign-in under way,
 * and why the last one did not go through. `onClose` closes the dialog, which gives up a sign-in
 * under way.
 */
function AddAccount({ agent, now, failed, suggested, field, onChanged, onClose }: { agent: (typeof AGENTS)[number]; now: AddingNow; failed: string | undefined; /** The name the field opens with: the person's own, where no account of the agent has it. */ suggested: string; /** The dialog's `initialFocus`. */ field: RefObject<HTMLInputElement | null>; onChanged: () => void; onClose: () => void }) {
  const host = useModuleHost()
  const [name, setName] = useState(suggested)
  // The dialog focuses the field it opens on; one shown later, after a sign-in that did not go through, takes the focus itself.
  const [opened, setOpened] = useState(false)
  useEffect(() => setOpened(true), [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const down = useOpenAgentDown()
  // The read shown when `add` answered that the sign-in began: any read after it is that sign-in's, the same words as the last one's included.
  const shown = useRef(now)
  shown.current = now
  const begunOver = useRef<AddingNow>(undefined)
  const start = async (): Promise<void> => {
    begunOver.current = undefined
    setBusy(true)
    setError(undefined)
    const done = await change(host, ['add', agent.id, name])
    if (done.ok) begunOver.current = shown.current
    else {
      setBusy(false)
      setError(done.error)
    }
    onChanged()
  }
  // A started sign-in keeps the press busy until a read shows it under way, or a read after it began says why it did not go through.
  useEffect(() => {
    if (now.adding || (now.failed !== undefined && begunOver.current !== undefined && now !== begunOver.current)) setBusy(false)
  }, [now])
  const shownError = error ?? failed
  return (
    <div className="space-y-3">
      {now.adding ? (
        <SigningIn agent={agent} adding={now.adding} noBrowser={now.noBrowser === true} onChanged={onChanged} />
      ) : (
        <>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={event => {
              event.preventDefault()
              void start()
            }}
          >
            <Input ref={field} autoFocus={opened} name="account-name" aria-label="Whose account" placeholder="Whose account, e.g. Dani" value={name} onChange={event => setName(event.target.value)} className="h-8 min-w-0 grow basis-32" />
            <Button type="submit" disabled={busy || down || name.trim() === ''}>
              {agent.logIn}
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">{now.noBrowser ? agent.helpNoBrowser : agent.help}</p>
          {/* The other way, for a person who wants their own terminal's agent logged in too. */}
          <p className="text-xs text-muted-foreground">
            Or in a terminal: <code className="rounded-sm bg-muted px-1 font-mono">{agent.terminal}</code>
          </p>
        </>
      )}
      {shownError !== undefined && (
        <p role="alert" className="whitespace-pre-line text-xs text-danger">
          <Linked text={shownError} />
        </p>
      )}
      <div className="flex justify-end">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

/**
 * The card's grid holds every agent's accounts, one after another: as many columns as fit, never more than there
 * are accounts. An open account's details take the whole card's width under its line of accounts, and `dense` lets
 * the accounts after it stay on that line, so opening one moves none sideways (#3251).
 */
const columns = (accounts: number): string => cn('grid-flow-row-dense grid-cols-1', accounts > 1 && '@[40rem]:grid-cols-2', accounts > 2 && '@[60rem]:grid-cols-3')

/** One place of the grid: 16 in from its edges, a hairline over it and one at its left. Both stand just outside it, so the card's own edge cuts off those of its first line and first column. */
const CELL = 'relative min-w-0 px-4 py-3 text-sm before:absolute before:-top-px before:right-4 before:left-4 before:h-px before:bg-hairline after:absolute after:inset-y-3 after:-left-px after:w-px after:bg-hairline'

/** An open row, and the press that waits for a yes in it: taking an account off is a sign-in to undo. */
type Opened = { asking?: 'remove' | 'logout' }

function AgentAccounts({ agent, accounts, usage, reading, onPress, onSignInAgain, busy, missing }: { agent: (typeof AGENTS)[number]; accounts: Account[]; usage: Usage[]; reading: boolean; onPress: (args: string[]) => void; /** Sign in to an added account signed out, under its name, from the press. */ onSignInAgain: (name: string, from: HTMLElement) => void; busy: boolean; /** What stands in the agent's place while it has no account. */ missing: ReactNode }) {
  // One row is open at a time.
  const [open, setOpen] = useState<{ name: string } & Opened>()
  const now = Date.now()
  const free = freeOnes(accounts, now)
  const press = (args: string[]): void => {
    setOpen(undefined)
    onPress(args)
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
              onSignInAgain={from => onSignInAgain(account.name, from)}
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
  onSignInAgain,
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
  onPress: (args: string[]) => void
  /** Sign in to it again, signed out: from the press. */
  onSignInAgain: (from: HTMLElement) => void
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
          {/* A teammate's account is theirs to name. */}
          {account.mine !== false && (
            <div className="pt-1">
              <RenameAccount shown={shown} busy={busy} onRename={name => onPress(['rename', agent.id, account.name, name])} />
            </div>
          )}
          {/* Its presses give way to the question and back: the keyboard stays among them, on the way out of the question. */}
          <FocusHome landing={cancel} className="space-y-1.5">
            {open.asking ? (
              <>
                <p className="text-xs text-muted-foreground">
                  {open.asking === 'logout' ? `Logs ${agent.name} out on ${account.computer ?? 'this computer'}, your terminal too.` : agent.remove}
                </p>
                <div role="group" aria-label={open.asking === 'logout' ? `Log out ${shown}` : `Remove ${shown}'s account`} className="flex items-center gap-1">
                  <Button size="sm" variant="destructive" disabled={busy} onClick={() => onPress(open.asking === 'logout' ? ['logout', agent.id] : ['remove', agent.id, account.name])}>
                    {open.asking === 'logout' ? 'Log out' : 'Remove'}
                  </Button>
                  <Button ref={cancel} size="sm" variant="ghost" disabled={busy} onClick={() => onOpen({})}>
                    Cancel
                  </Button>
                </div>
              </>
            ) : (
              <>
              <div className="-ml-2 flex items-center gap-1">
                {out && (
                  <Button variant="secondary" size="sm" disabled={busy} aria-label={`Sign in to ${shown} again`} onClick={event => onSignInAgain(event.currentTarget)}>
                    Sign in again
                  </Button>
                )}
                {/* On a machine shared by a team, the owner lets everyone's runs use it, or stops. */}
                {account.of !== undefined && account.mine && (
                  <Button variant="ghost" size="sm" disabled={busy} aria-label={account.shared ? `Stop sharing ${shown}` : `Share ${shown} with the team`} onClick={() => onPress(['share', agent.id, account.name, account.shared ? 'off' : 'on'])}>
                    {account.shared ? 'Stop sharing' : 'Share with the team'}
                  </Button>
                )}
                {account.own && account.mine !== false && (
                  <Button variant="ghost" size="sm" className="hover:text-danger" disabled={busy} aria-label={`Log out ${shown}`} onClick={() => onOpen({ asking: 'logout' })}>
                    Log out
                  </Button>
                )}
                {!account.own && account.mine !== false && (
                  <Button variant="ghost" size="sm" className="hover:text-danger" disabled={busy} aria-label={`Remove ${shown}'s account`} onClick={() => onOpen({ asking: 'remove' })}>
                    Remove
                  </Button>
                )}
              </div>
              {/* Said where sharing is pressed: what the agents' makers forbid is the person's to know before they do. */}
              {account.of !== undefined && account.mine && <p className="text-xs text-warning">{SHARING_WARNING}</p>}
              </>
            )}
          </FocusHome>
        </div>
      )}
    </li>
  )
}

/** What the coding agents' makers say of sharing an account, beside "Share with the team". */
export const SHARING_WARNING = "⚠️ Anthropic's and OpenAI's terms forbid sharing an account with anyone else."

/** The person's first name, as an account of theirs is called until they say otherwise. */
const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? ''

/** The windows open on this page now: a sign-in started in one is followed there, and opens no second one. */
let windowsOpen = 0

/**
 * Adding an account: the sign-ins as this computer says they go, and the window one is made in.
 * `adopt` opens the window on a sign-in found under way, started before this page was opened: the
 * card does, unless the sign-in has its window on this page already; a press that stands alone does
 * not. So one sign-in never opens two windows on a page.
 */
export function useAddAccount({ adopt, onEnded, taken }: { adopt: boolean; /** A sign-in ended: the accounts may have changed. */ onEnded: () => void; /** The names an agent's accounts go by. */ taken?: (agent: AgentId) => string[] }): {
  adding: Partial<Record<AgentId, AddingNow>> | undefined
  /** The agent the window is open on. */
  naming: AgentId | undefined
  /** Why the last sign-in did not go through, once the person closed the window on it. */
  dismissed: string | undefined
  /** Open the window for an agent; `from` is the press it was opened with, where that is not the one at the card's title; `again`, an added account signed out, signed in to again under its name. */
  open: (agent: AgentId, from?: HTMLElement, again?: string) => void
  /** The window, which gives the keyboard back to the press it was opened with as it closes, else to `finalFocus`. */
  dialog: (finalFocus: RefObject<HTMLElement | null>) => ReactNode
} {
  const host = useModuleHost()
  const { person } = usePerson()
  // Followed closely from a press until the sign-in has ended, which the person may take minutes over.
  const [following, setFollowing] = useState(false)
  const { value: adding, reload: reloadAdding, refresh: refreshAdding } = usePolled<Partial<Record<AgentId, AddingNow>> | undefined>(
    () => server(host).adding({}).then((output): Partial<Record<AgentId, AddingNow>> | undefined => output, () => undefined),
    undefined,
    following ? ADDING_EVERY_MS : LIST_EVERY_MS,
    [],
  )
  useAskOn(following, refreshAdding)
  // The agent an account is being added for: the dialog is open on it, from the press until the account is there or the dialog is closed.
  const [naming, setNaming] = useState<AgentId>()
  // The added account signed out that the window signs in to again, by its name: its name the field's.
  const [again, setAgain] = useState<string>()
  const nameField = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  // Why the last sign-in did not go through, once the person closed the dialog on it: not said again when it opens next.
  const [dismissed, setDismissed] = useState<string>()
  const signingIn = AGENTS.find(agent => adding?.[agent.id]?.adding !== undefined)?.id
  const underWay = signingIn !== undefined
  // Said in the render that sees a sign-in start or end, so the dialog never draws its form again over an account that is there.
  const [wasUnderWay, setWasUnderWay] = useState(false)
  if (underWay !== wasUnderWay) {
    setWasUnderWay(underWay)
    // A sign-in found under way, started before this page was opened, is shown as it is.
    if (underWay) {
      if (adopt && windowsOpen === 0) setNaming(now => now ?? signingIn)
    }
    // The account is there: the dialog closes on it. One that did not go through stays, with why.
    else setNaming(now => (now !== undefined && adding?.[now]?.failed === undefined ? undefined : now))
  }
  useEffect(() => {
    if (underWay) setFollowing(true)
    else if (following) {
      setFollowing(false)
      onEnded()
    }
    // Only when a sign-in starts or ends: the reads are the same from render to render in what they do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [underWay])
  const windowOpen = naming !== undefined
  useEffect(() => {
    if (!windowOpen) return
    windowsOpen++
    return () => void windowsOpen--
  }, [windowOpen])
  const changed = (): void => {
    setFollowing(true)
    void reloadAdding()
  }
  /** Closing the dialog gives up the sign-in under way, as its Cancel does, and forgets why the last one did not go through: the dialog said it. */
  const close = (): void => {
    const agent = naming
    setNaming(undefined)
    if (agent === undefined) return
    setDismissed(adding?.[agent]?.failed)
    if (adding?.[agent]?.adding || adding?.[agent]?.failed !== undefined) void change(host, ['add-cancel', agent]).then(changed)
  }
  const namingAgent = AGENTS.find(agent => agent.id === naming)
  const namingNow = (naming !== undefined ? adding?.[naming] : undefined) ?? {}
  const own = person ? firstName(person.name) : ''
  return {
    adding,
    naming,
    dismissed,
    open: (agent, from, name) => {
      opener.current = from ?? null
      setAgain(name)
      setNaming(agent)
    },
    dialog: finalFocus => (
      <Dialog open={namingAgent !== undefined} onOpenChange={open => !open && close()} title={namingAgent ? (again !== undefined ? `Sign in to ${again} again` : `Add a ${namingAgent.account} account`) : ''} initialFocus={nameField} finalFocus={opener.current ? opener : finalFocus}>
        {namingAgent && (
          <AddAccount
            key={namingAgent.id}
            agent={namingAgent}
            now={namingNow}
            failed={namingNow.failed !== dismissed ? namingNow.failed : undefined}
            suggested={again ?? (taken?.(namingAgent.id).includes(own) ? '' : own)}
            field={nameField}
            onChanged={changed}
            onClose={close}
          />
        )}
      </Dialog>
    ),
  }
}

/**
 * The press that connects one coding agent, where a new install is asked for one: the agent's
 * name on it, and the same window the card's "Add" opens.
 */
export function ConnectAgent({
  agent: id,
  primary,
  label,
  small,
  onConnected,
}: {
  agent: AgentId
  /** It is the page's primary press: the first agent's. */
  primary?: boolean
  /** Its words, in place of the agent's mark and name: "Add account". */
  label?: string
  small?: boolean
  /** An account was added, or the window closed: the agent's state may have changed. */
  onConnected: () => void
}) {
  const agent = AGENTS.find(each => each.id === id)!
  const press = useRef<HTMLButtonElement>(null)
  const add = useAddAccount({ adopt: false, onEnded: onConnected })
  const down = useOpenAgentDown()
  return (
    <>
      {/* On a phone a finger's 44, as the page's other presses. */}
      <Button ref={press} {...(primary ? {} : { variant: 'secondary' as const })} {...(small ? { size: 'sm' as const } : {})} disabled={down} aria-label={label === undefined ? `Connect ${agent.name}` : `Add a ${agent.account} account`} onClick={() => add.open(agent.id)} className={cn(!small && 'max-md:h-11')}>
        {label ?? (
          <>
            <agent.Logo className="size-3.5" />
            {agent.account}
          </>
        )}
      </Button>
      {add.dialog(press)}
    </>
  )
}

/**
 * An agent with no account, as a row of the card: its name, that it has none, and the press that
 * adds one. Where this computer does not have the agent's program, the press installs it first.
 */
function NoAccount({ agent, installed, primary, disabled, onAdd }: { agent: (typeof AGENTS)[number]; installed: boolean; /** Whether its press is the page's primary: the first agent's, while no agent has an account. */ primary: boolean; disabled: boolean; /** Told the press, which takes the keyboard back as the window closes. */ onAdd: (press: HTMLElement) => void }) {
  const { states, reload } = useAgentStates(useModuleHost())
  const state = installed ? undefined : states?.find(one => one.list === agent.id)
  return (
    <div className={cn(CELL, 'space-y-2')}>
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-5 w-4 shrink-0 items-center self-start">
          <agent.Logo className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{agent.name}</span>
          <span className="mt-1 block text-xs text-muted-foreground">{installed ? 'No account' : 'Not installed'}</span>
        </span>
        {installed && (
          <Button {...(primary ? {} : { variant: 'secondary' as const })} disabled={disabled} aria-label={`Add a ${agent.account} account`} onClick={event => onAdd(event.currentTarget)} className="shrink-0 max-md:h-11">
            Add account
          </Button>
        )}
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

export function AccountsCard({ quiet = false, inSettings = false }: { /** No press of the card is the page's primary. */ quiet?: boolean; /** In Settings › Accounts: the switch of several accounts per agent stands under the accounts. */ inSettings?: boolean }) {
  const host = useModuleHost()
  // Off, each agent has one account: another is added only for an agent with none.
  const { value: several, reload: reloadSeveral } = usePolled<boolean | undefined>(() => server(host).severalAccounts({}), undefined, LIST_EVERY_MS, [], { remember: 'account-rotation:several' })
  const saving = useAction()
  const { value: list, state, reload } = usePolled<Read<Account, Listed> | undefined>(() => read<Account, Listed>(host, 'list'), undefined, LIST_EVERY_MS, [], { remember: 'account-rotation:list', stored: true })
  const { value: usage, reload: reloadUsage } = usePolled<Read<Usage> | undefined>(() => read<Usage>(host, 'usage'), undefined, USAGE_EVERY_MS, [], { remember: 'account-rotation:usage', stored: true })
  useReadingAgain(usage?.ok ? usage.accounts : undefined, reloadUsage)
  const addPress = useRef<HTMLButtonElement>(null)
  // The person's own name is offered for an account, unless one of the agent's has it already.
  const add = useAddAccount({
    adopt: true,
    onEnded: () => {
      void reload()
      void reloadUsage()
    },
    taken: agent => (list?.ok ? (list.accounts[agent] ?? []).map(account => account.who ?? account.name) : []),
  })
  const { adding, naming, dismissed } = add
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string>()
  const down = useOpenAgentDown()

  const press = (args: string[]): void => {
    setBusy(true)
    setFailed(undefined)
    void change(host, args)
      .then(answer => {
        if (!answer.ok) setFailed(answer.error)
        // A renamed account's usage goes by its new name.
        return Promise.all([reload(), reloadUsage()])
      })
      .finally(() => setBusy(false))
  }

  // Rotation does something only for an agent with two accounts or more.
  // The person's own login, logged out, is not one to list; an added one signed out is, with its way back in.
  const shown = (agent: AgentId): Account[] => (list?.ok ? (list.accounts[agent] ?? []).filter(account => !(account.signedOut && account.own)) : [])
  const rotates = AGENTS.some(agent => shown(agent.id).length > 1)
  // An account is added with its agent's program: one not installed is offered no Add. With one account per agent, only an agent with none is.
  const installed = (agent: AgentId): boolean => !(list?.ok && list.accounts.notInstalled?.includes(agent))
  const addable = AGENTS.filter(agent => installed(agent.id) && (several === true || shown(agent.id).length === 0))
  const none = list?.ok === true && AGENTS.every(agent => shown(agent.id).length === 0)
  return (
    <PanelGroup
      bare
      title="Coding agent accounts"
      action={
        <>
          {/* What this card's package does with them, said only where it does something: an agent with two accounts or more. */}
          {rotates && (
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="What happens at an account's limit" className="text-muted-foreground" />}>
                <Info className="size-4" aria-hidden />
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">When an account hits its limit, the next free one of the same agent takes the run over where it stopped.</TooltipContent>
            </Tooltip>
          )}
          {/* An account, at the heading: whose agent it is for, then its sign-in in a dialog. */}
          {list?.ok && addable.length > 0 && (
            <DropdownMenu>
              {/* Unpainted, as a part's heading's presses are, pulled out by its own padding so its last mark ends on the card's edge. */}
              <DropdownMenuTrigger ref={addPress} className={HEADING_PRESS_CLASS} aria-label="Add an account">
                <Plus className="size-3.5" aria-hidden />
                Add
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[10rem]">
                {addable.map(agent => (
                  <DropdownMenuItem key={agent.id} aria-label={`Add a ${agent.account} account`} onClick={() => add.open(agent.id)}>
                    <agent.Logo className="size-3.5" />
                    {`${agent.account} account`}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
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
                  onSignInAgain={(name, from) => add.open(agent.id, from, name)}
                  missing={<NoAccount agent={agent} installed={installed(agent.id)} primary={!quiet && none && addable[0] === agent} disabled={down} onAdd={press => add.open(agent.id, press)} />}
                />
              ))}
            </Panel>
          )
        }
      </Slot>
      {failed !== undefined && <p className="mt-2 text-sm text-danger"><Linked text={failed} /></p>}
      {inSettings && (
        <div className="mt-6 space-y-2">
          <ToggleRow
            label="Several accounts per agent"
            description="Add more than one account to a coding agent: when one hits its usage limit, the next free one takes the run over where it stopped. Off, each agent has one account: your own login, or the one you added where it has none."
            checked={several ?? false}
            onChange={next =>
              saving.run(async () => {
                await server(host).setSeveralAccounts({ on: next })
                await Promise.all([reloadSeveral(), reload(), reloadUsage()])
              }, 'Could not save that.')
            }
          />
          {saving.error && (
            <p role="alert" className="text-xs text-danger">
              {saving.error}
            </p>
          )}
        </div>
      )}
      {/* A sign-in that did not go through while nobody watched it, a page opened since: said here, under the card, as the dialog is closed. */}
      {AGENTS.map(agent => {
        const why = adding?.[agent.id]?.failed
        return why !== undefined && why !== dismissed && naming !== agent.id ? (
          <p key={agent.id} role="alert" className="mt-2 whitespace-pre-line text-xs text-danger">
            <Linked text={`${agent.name}: ${why}`} />
          </p>
        ) : null
      })}
      {add.dialog(addPress)}
    </PanelGroup>
  )
}
