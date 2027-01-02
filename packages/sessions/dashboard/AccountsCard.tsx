import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Check, Copy, Info, MoreHorizontal, Plus } from 'lucide-react'
import { CodeWords, Button, ButtonLink, HEADING_PRESS_CLASS, isUnreachable, useAskOn, Dialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, FocusHome, usageLeft, Input, Panel, PanelGroup, Skeleton, Slot, Tooltip, TooltipContent, TooltipTrigger, cn, formatAge, formatDateTime, useModuleHost, useOpenAgentDown, usePerson, usePolled, type ModuleHost } from '@openagt/ui/module'
import { InstallAgent } from '@openagt/sessions/parts'
import { ClaudeLogo, CodexLogo, OpencodeLogo } from './logos.js'
import { server, useAgentStates } from './reads.js'
import { useReadingAgain } from './reading-again.js'
import { accountWindows, keptOutWords, pickedFirst, timeUntil, type AccountWindow } from './accounts.js'
import type { CountedAccount } from './advice.js'
import { ProviderLogins } from './ProviderLogins.js'
import { limitsWords, loginWords, paidBy } from './provider-logins.js'
import type { AccountLimit, ProviderLogin } from '@openagt/agent-driver/browser'
import { paceWords } from './pace.js'
import { planOf } from './plans.js'
import { UsedTogether } from './UsedTogether.js'
import { useAtWork } from './use-at-work.js'

// The accounts each coding agent's sessions try, in order, the one that resets first first (#3418): which ones
// sessions are running on now, how much is left of each, adding one: the
// command's own sign-in, which goes on by itself while the card follows it, in a dialog the "Add" at
// the card's title opens (his pick over a sign-in unfolding inside the card). On the Overview it is
// the Usage card (#3361), one card (#3367): how all the accounts are used together at its top, then a part for each
// agent, with how its own are beside them (`UsedTogether.tsx`); in Settings › Accounts, the accounts alone.
// A row says what is left of each of the account's limits, in bars as long as its plan's capacity
// beside the other accounts', or, where no session can take it, why, with the press that mends it.
// No account has a colour, even one used up or signed out: the colours are for how the accounts are used together (#3385).
// Pressing it opens the rest: whose it is, when it was read, renaming it, removing it, signing out.
// Which one a session starts on is picked beside its coding agent: under the message box, and for
// every session in the Default profile.

/** How often the order and the limits are asked again. */
const LIST_EVERY_MS = 30_000
/** How often how full each account is, is asked again: a slower answer, and Claude's own is kept for minutes anyway. */
const USAGE_EVERY_MS = 2 * 60_000
/** How often a sign-in under way is followed. */
const ADDING_EVERY_MS = 2_000

/** An agent whose account is one login, and how it is signed in to. */
interface OneLogin {
  signIn: string
  /** What logs the computer's own CLI in, typed in a terminal: its login shows here by itself. */
  terminal: string
  help: string
  helpNoBrowser: string
  adding: (name: string) => string
}

interface CardAgent<Id extends string = string> {
  id: Id
  /** Its coding agent's id. */
  driver: string
  name: string
  /** What the account is, by its service: an account at claude.ai. */
  account: string
  Logo: typeof ClaudeLogo
  remove: string
  /** Whose terms the account is under, and where they forbid sharing it, as "Share with the team" says; each provider's own where it holds a login at several. */
  terms?: { maker: string; url: string }
  /** None: its account is a person, with a login at each of several providers ({@link ProviderLogins}), and it is on the card while its plugin is on. It does not say how full one is. */
  login?: OneLogin
}

const agentOf = <Id extends string>(agent: CardAgent<Id>): CardAgent<Id> => agent

const AGENTS = [
  agentOf({
    id: 'claude',
    /** What a session's record names it by. */
    driver: 'claude-code',
    name: 'Claude Code',
    account: 'Claude',
    Logo: ClaudeLogo,
    terms: { maker: "Anthropic's", url: 'https://www.anthropic.com/legal/consumer-terms' },
    remove: 'Sessions can no longer use this account, and its login is deleted from this computer.',
    login: {
      signIn: 'Sign in to Claude',
      terminal: 'claude auth login',
      help: "Opens Claude's sign-in page in this computer's browser. The login is saved on this computer only.",
      helpNoBrowser: "Gives you a link to open in your own browser. After you sign in there, Claude shows a code to paste here. The login is saved on this computer only.",
      adding: name => `In the page that opened in this computer's browser, sign in to ${name}'s Claude account and press Authorize.`,
    },
  }),
  agentOf({
    id: 'codex',
    driver: 'codex',
    name: 'Codex',
    account: 'Codex',
    Logo: CodexLogo,
    terms: { maker: "OpenAI's", url: 'https://openai.com/policies/terms-of-use/' },
    remove: 'Sessions can no longer use this account, and its login is deleted from this computer.',
    login: {
      signIn: 'Sign in to Codex',
      terminal: 'codex login',
      help: "Opens ChatGPT's sign-in page in this computer's browser. The login is saved on this computer only.",
      helpNoBrowser: "Gives you a code to enter on ChatGPT's website, in your own browser. The login is saved on this computer only.",
      adding: name => `In the page that opened in this computer's browser, sign in to ${name}'s ChatGPT account. If the browser is signed in to another account, copy the link into a private window.`,
    },
  }),
  agentOf({
    id: 'opencode',
    driver: 'opencode',
    name: 'OpenCode',
    account: 'OpenCode',
    Logo: OpencodeLogo,
    remove: 'Sessions can no longer use this account, and all its logins are deleted from this computer.',
  }),
]

type Agent = (typeof AGENTS)[number]

/** An agent's list of accounts, as the card knows it: `claude`, `codex`, `opencode`. */
export type AgentId = Agent['id']

/** "a Claude account", "an OpenCode account". */
const anAccount = ({ account }: Agent): string => `${/^[AEIOU]/.test(account) ? 'an' : 'a'} ${account} account`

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
  signedInAs?: { name?: string; email?: string; plan?: string; logins?: ProviderLogin[] }
  /** What keeps it out at one of several providers, by the provider's id. */
  limits?: Record<string, AccountLimit>
  /** On a computer shared by a team: whose it is, in words ("@brillout's"), whether it is the caller's, and whether its owner shares it. */
  of?: string
  mine?: boolean
  shared?: true
  /** The person's Default profile starts sessions on it. */
  picked?: true
}

/** How full an account is, as `account-rotation usage` prints it. */
interface Usage {
  name: string
  /** Shortest first. */
  windows: { window: string; percentUsed: number; resetsAt?: number }[]
  /** When this is what its last session saw, rather than a reading now. */
  at?: number
  /** No reading has named it yet, such as an account just added: one is being taken. */
  unread?: true
}

/** How adding stands for one agent, as `account-rotation adding` prints it. Never kept in the browser: it may hold a page to sign in at. */
interface AddingNow {
  adding?: { name: string; provider?: string; url?: string; code?: string; paste?: true; checking?: true; refused?: true }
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

/** Whether the account's login is gone: an added one's, signed in to again from its row (the person's own, signed out, has no row). */
const isSignedOut = (account: Account): boolean => account.signedOut === true && !account.own

/** Where the person pays for an account its agent refused over its plan or a payment: the billing page the refusal names. */
const billingPage = (account: Account): string | undefined => account.refused?.match(/https:\/\/\S*billing[^\s.,)]*/)?.[0]

/** How long an account's longest limit lasts, by its window; one of no other window counts in the week's advice. */
const LASTS: Record<string, number> = { seven_day: 7 * 24 * 60 * 60_000, thirty_day: 30 * 24 * 60 * 60_000 }

/** The accounts of `agent` as the week's advice counts them: signed in, not refused, and read. */
function countedAccounts(agent: AgentId, accounts: readonly Account[], usage: readonly Usage[], now: number): CountedAccount[] {
  return accounts.flatMap(account => {
    const windows = accountWindows(usage.find(each => each.name === account.name)?.windows ?? [])
    const longest = windows.at(-1)
    const lasts = longest && LASTS[longest.window]
    const limited = isLimited(account, now)
    if (lasts === undefined || isShut(account, now)) return []
    const resets = [...(limited ? [account.limitedUntil!] : []), ...windows.flatMap(({ percent, resetsAt }) => (percent >= 100 && resetsAt !== undefined && resetsAt > now ? [resetsAt] : []))]
    return [
      {
        capacity: planOf(agent, account.signedInAs?.plan).capacity,
        percentUsed: longest!.percent,
        lasts,
        ...(longest!.resetsAt !== undefined ? { resetsAt: longest!.resetsAt } : {}),
        ...(resets.length > 0 ? { outUntil: Math.max(...resets) } : {}),
      },
    ]
  })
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
 * What is known of an account beside what its row says, under the row as it opens (#2529): who its
 * login is at the agent's service, where it comes from, whose it is on a team, the moment each of its
 * limits resets and how its week is going (#3356), when that was read, a limit and when it was hit,
 * and its place in the order sessions try them, saying which one the next session starts on, and which one the Default profile puts first.
 */
function AccountFacts({ agent, account, reads, now, place, next }: { agent: Agent; account: Account; reads: Usage | undefined; now: number; place: { at: number; of: number }; next: boolean }) {
  const who = account.signedInAs
  const signedIn = [who?.name, who?.email].filter(Boolean).join(' · ')
  const from = account.own
    ? `Your ${agent.account} ${agent.login ? 'login' : 'logins'}${account.computer !== undefined ? ` on ${account.computer}` : ''}`
    : `Added${account.added !== undefined ? ` ${new Date(account.added).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}` : ''}`
  const windows = accountWindows(reads?.windows ?? [])
  const resetting = windows.filter(window => window.resetsAt !== undefined && window.resetsAt > now)
  return (
    <dl className="space-y-1 text-xs">
      {agent.login ? (
        <Fact name="Signed in as">{account.signedOut ? 'Signed out' : signedIn || <span className="text-muted-foreground">Unknown</span>}</Fact>
      ) : (
        who?.logins && (
          <Fact name="Signed in to">
            {who.logins.map(login => (
              <span key={login.provider} className="block">
                {loginWords(login)}
                {login.email !== undefined && <span className="text-muted-foreground">{` · ${login.email}`}</span>}
              </span>
            ))}
          </Fact>
        )
      )}
      <Fact name="From">{from}</Fact>
      {account.of !== undefined && <Fact name="Whose">{[account.mine ? 'Yours' : account.of, account.shared ? 'shared with the team' : 'not shared'].join(' · ')}</Fact>}
      {resetting.length > 0 && (
        <Fact name="Resets">
          {resetting.map(({ window, label, percent, resetsAt }) => (
            <span key={window} className="block">
              {moment(resetsAt!, now)}
              <span className="text-muted-foreground">{` (${label}${window === 'seven_day' ? `, ${paceWords(percent, resetsAt!, now)}` : ''})`}</span>
            </span>
          ))}
        </Fact>
      )}
      {windows.length > 0 && <Fact name="Usage as of">{reads?.at !== undefined ? <><Ago at={reads.at} />, from its last session</> : 'Now'}</Fact>}
      {isLimited(account, now) && account.refused === undefined && (
        <Fact name="Limit">
          {`Resets ${moment(account.limitedUntil!, now)}`}
          {account.limitedAt !== undefined && <span className="text-muted-foreground">, hit <Ago at={account.limitedAt} /></span>}
        </Fact>
      )}
      {isLimited(account, now) && account.refused !== undefined && (
        <Fact name="Refused">
          <span className="block"><CodeWords text={account.refused} /></span>
          <span className="text-muted-foreground">{`Sessions don't use it until ${moment(account.limitedUntil!, now)}`}</span>
        </Fact>
      )}
      {place.of > 1 && <Fact name="Order">{[`${ordinal(place.at)} of ${place.of}`, ...(next ? ['next in line'] : []), ...(account.picked ? ['picked in the Default agent profile'] : [])].join(' · ')}</Fact>}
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
/** Whether no session can take it until the person does something: it is signed out, or its agent refuses it. */
const isShut = (account: Account, now: number): boolean => isSignedOut(account) || (isLimited(account, now) && account.refused !== undefined)

/** The accounts a session can take now, signed in and kept out by no limit, in the order sessions try them. */
const freeOnes = (accounts: Account[], now: number): Account[] => accounts.filter(each => !isSignedOut(each) && !isLimited(each, now))

/** What a code Claude did not take is told as: its page still has the right one. */
const REFUSED_WORDS = "Claude didn't accept that code. Copy the whole code from Claude's page and paste it again."

/** A sign-in under way: a page to open in a private window, as the browser is usually signed in to another account (#2756), or on another device: Claude's page whose code is pasted back here, Codex's code typed at its page; else this computer's browser, its page to copy into a private window. */
function SigningIn({ agent, login, adding, noBrowser, onChanged }: { agent: Agent; login: OneLogin; adding: NonNullable<AddingNow['adding']>; noBrowser: boolean; onChanged: () => void }) {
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
          Open the link below in a private window, sign in to {adding.name}'s ChatGPT account, and enter this code. If ChatGPT asks, first allow device code sign-in in its security settings.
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
          {noBrowser ? 'Open' : `If the page that opened in this computer's browser shows ${adding.name}'s Claude account, press Authorize there. Otherwise, open`} the link in a private window, sign in to {adding.name}'s Claude account, press Authorize, and paste the code it shows.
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
            <CodeWords text={error ?? REFUSED_WORDS} />
          </p>
        )}
      </div>
    )
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <p className="text-xs text-muted-foreground">{noBrowser ? 'Getting the sign-in link…' : login.adding(adding.name)}</p>
      {adding.url !== undefined && copyLink(adding.url)}
    </div>
  )
}

/**
 * What the dialog that adds an account holds: asking whose account it is, the sign-in under way,
 * and why the last one did not go through. `onClose` closes the dialog, which gives up a sign-in
 * under way.
 */
function AddAccount({ agent, login, now, failed, suggested, field, onChanged, onClose }: { agent: Agent; login: OneLogin; now: AddingNow; failed: string | undefined; /** The name the field opens with: the person's own, where no account of the agent has it. */ suggested: string; /** The dialog's `initialFocus`. */ field: RefObject<HTMLInputElement | null>; onChanged: () => void; onClose: () => void }) {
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
        <SigningIn agent={agent} login={login} adding={now.adding} noBrowser={now.noBrowser === true} onChanged={onChanged} />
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
              {login.signIn}
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">{now.noBrowser ? login.helpNoBrowser : login.help}</p>
          {/* The other way, for a person who wants their own terminal's agent signed in too. */}
          <p className="text-xs text-muted-foreground">
            To add your terminal's own login instead, run <code className="rounded-sm bg-muted px-1 font-mono">{login.terminal}</code> in a terminal.
          </p>
        </>
      )}
      {shownError !== undefined && (
        <p role="alert" className="whitespace-pre-line text-xs text-danger">
          <CodeWords text={shownError} />
        </p>
      )}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={onClose}>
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

/** An open row, and the press that waits for a yes in it: removing an account is a sign-in to undo. */
type Opened = { asking?: 'remove' | 'sign-out' }

function AgentAccounts({ agent, accounts, usage, inUse, reading, apart, widest, names, onPress, onSignInAgain, onCheckAgain, busy, missing }: { agent: Agent; accounts: Account[]; usage: Usage[]; /** The accounts sessions are running on now, by name. */ inUse: ReadonlySet<string>; reading: boolean; /** It has a part of the card to itself, its accounts beside how they are used together: on the Overview. */ apart: boolean; /** The capacity whose bars take a row's whole width: the largest of the card's accounts. */ widest: number; /** A row of the card has its limits' names: every bar starts after them. */ names: boolean; onPress: (args: string[]) => void; /** Sign in to an added account signed out, under its name, from the press. */ onSignInAgain: (name: string, from: HTMLElement) => void; /** Ask the agents again, now, whether each account kept out still is. */ onCheckAgain: () => void; busy: boolean; /** What stands in the agent's place while it has no account. */ missing: ReactNode }) {
  // One row is open at a time.
  const [open, setOpen] = useState<{ name: string } & Opened>()
  const now = Date.now()
  // The one the next session starts on, of two or more.
  const next = accounts.length > 1 ? freeOnes(accounts, now)[0] : undefined
  const press = (args: string[]): void => {
    setOpen(undefined)
    onPress(args)
  }
  return (
    // One item of the card per agent, for a screen reader. Its accounts stand in the card's own grid, or, in a part
    // of their own, in one beside how they are used together, on gray; under it where the card is narrow. A line
    // from edge to edge over the part, which cuts off the hairline of a row that has one.
    <li className={apart ? 'overflow-hidden border-hairline not-first:border-t' : 'contents'}>
      <FocusHome as="section" aria-label={agent.name} className={apart && accounts.length > 0 ? 'grid grid-cols-1 @[44rem]:grid-cols-[18rem_minmax(0,1fr)]' : 'contents'}>
        {apart && accounts.length > 0 && (
          <div className="flex flex-col justify-center border-hairline bg-foreground/4 px-4 py-3 @max-[44rem]:border-b @[44rem]:border-r">
            <UsedTogether name={agent.account} logos={[agent.Logo]} accounts={countedAccounts(agent.id, accounts, usage, now)} now={now} />
          </div>
        )}
        {/* An agent with no account keeps its place on the card, as a row that adds one. */}
        {accounts.length === 0 && missing}
        <ul className={apart ? cn('min-w-0 self-center', accounts.length > 0 && 'py-1') : 'contents'}>
          {accounts.map((account, index) => (
            <AccountRow
              key={account.name}
              agent={agent}
              account={account}
              reads={usage.find(each => each.name === account.name)}
              reading={reading}
              widest={widest}
              names={names}
              marked={!apart}
              now={now}
              inUse={inUse.has(account.name)}
              next={next === account}
              place={{ at: index, of: accounts.length }}
              open={open?.name === account.name ? open : undefined}
              onOpen={opened => setOpen(opened && { ...opened, name: account.name })}
              onPress={press}
              onSignInAgain={from => onSignInAgain(account.name, from)}
              onCheckAgain={onCheckAgain}
              busy={busy}
            />
          ))}
        </ul>
      </FocusHome>
    </li>
  )
}

const upperFirst = (said: string): string => said.charAt(0).toUpperCase() + said.slice(1)

/** Whether an account's limits have their names on its row: one alone goes without, but for the 5 hours, which would be read as the week. */
const limitsNamed = (windows: readonly { window: string }[]): boolean => windows.length > 1 || windows[0]?.window === 'five_hour'

/**
 * One of an account's limits, on a line: its name, a bar of what is left, as long as the account's plan beside the
 * others (`width`, a share of the room), and when it resets, under the bar where the row is narrow. The bars of all
 * the rows start and end on the same lines, as their lengths are compared: `name` is empty where another row has names.
 */
function LimitLine({ window: { label, percent, resetsAt }, name, width, now }: { window: AccountWindow; name: string | undefined; width: number; now: number }) {
  const left = usageLeft(percent)
  const resets = resetsAt !== undefined && resetsAt > now ? `resets in ${timeUntil(resetsAt, now)}` : undefined
  return (
    <div role="meter" aria-label={label} aria-valuenow={left} aria-valuemin={0} aria-valuemax={100} aria-valuetext={[`${left}% left`, resets].filter(Boolean).join(', ')} className="flex flex-wrap items-center gap-x-2 text-xs">
      {/* Between the two widths it stands under the account's name, as wide as that. */}
      {name !== undefined && <span className={cn('w-9 shrink-0 text-muted-foreground', name === '' ? '@min-[24rem]/account:@max-[30rem]/account:hidden' : '@min-[24rem]/account:@max-[30rem]/account:w-37')}>{name}</span>}
      <span className="min-w-0 flex-1">
        <span data-capacity={width} style={{ width: `${width * 100}%` }} className="block h-1.5 min-w-0.5 overflow-hidden rounded-full bg-foreground/10">
          <span className="block h-full rounded-full bg-foreground/45" style={{ width: `${left}%` }} />
        </span>
      </span>
      <span className="w-14 shrink-0 text-right font-medium tabular-nums">{`${left}% left`}</span>
      {/* With none to say it keeps its room, so that the bars of all the rows end on one line. */}
      <span className={cn('w-full shrink-0 text-right whitespace-nowrap text-muted-foreground @[22rem]/account:w-24', resets === undefined && '@max-[22rem]/account:hidden')}>{resets}</span>
    </div>
  )
}

/** One account's row: who it is, its plan, and, beside them, or under them where it is narrow, what is left of each of its limits, or why no session can take it; pressed, the rest and what can be done with it. */
function AccountRow({
  agent,
  account,
  reads,
  reading,
  widest,
  names,
  marked,
  now,
  inUse,
  next,
  place,
  open,
  onOpen,
  onPress,
  onSignInAgain,
  onCheckAgain,
  busy,
}: {
  agent: Agent
  account: Account
  reads: Usage | undefined
  /** How much is left of the accounts is still being read. */
  reading: boolean
  /** The capacity whose bars take the row's whole width. */
  widest: number
  /** A row of the card has its limits' names. */
  names: boolean
  /** It stands among other agents' accounts: with its agent's mark, and hairlines around it. */
  marked: boolean
  now: number
  /** A session is running on it now. */
  inUse: boolean
  /** The next session starts on it, of two accounts or more. */
  next: boolean
  /** Its place in the order sessions try them, of how many. */
  place: { at: number; of: number }
  /** Undefined while the row is closed. */
  open: Opened | undefined
  onOpen: (open: Opened | undefined) => void
  onPress: (args: string[]) => void
  /** Sign in to it again, signed out: from the press. */
  onSignInAgain: (from: HTMLElement) => void
  /** Ask its agent again, now, whether it still refuses it. */
  onCheckAgain: () => void
  busy: boolean
}) {
  const plan = planOf(agent.id, account.signedInAs?.plan)
  const windows = accountWindows(reads?.windows ?? [])
  const limited = isLimited(account, now)
  const out = isSignedOut(account)
  const refused = !out && limited && account.refused !== undefined
  const shut = isShut(account, now)
  const billing = refused ? billingPage(account) : undefined
  // A limit a session hit that no line of the row shows as used up (#2535).
  const unsaidLimit = limited && !out && !refused && !windows.some(window => window.percent >= 100 && window.resetsAt !== undefined && window.resetsAt > now)
  const named = !shut && limitsNamed(windows)
  const shown = account.who ?? account.name
  const logins = agent.login ? undefined : (account.signedInAs?.logins ?? [])
  const isOpen = open !== undefined
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    // The account's place in the grid, lit under the pointer, the press on its name covering it; open, its details after it.
    // Where accounts stand side by side, the open one and its details are lit as one.
    <li className="contents">
      <div
        className={cn(
          marked ? CELL : 'relative min-w-0 px-4 py-2 text-sm',
          '@container/account',
          'pointer-fine:hover:bg-foreground/4 has-[[data-cover]:active]:bg-foreground/8',
          'has-[[data-cover]:focus-visible]:ring-2 has-[[data-cover]:focus-visible]:ring-focus has-[[data-cover]:focus-visible]:ring-inset',
          isOpen && 'pb-2 @[40rem]:bg-foreground/4',
        )}
      >
        {/* Its limits stand under its name where it is narrow, beside it where it is not; in between, only those without names have the room. */}
        <div className={cn('grid grid-cols-[minmax(0,1fr)_1rem] items-center gap-x-2 gap-y-1 @[30rem]/account:grid-cols-[11rem_minmax(0,1fr)_1rem] @[30rem]/account:gap-x-3', shut ? '@min-[24rem]/account:@max-[30rem]/account:grid-cols-[auto_minmax(0,1fr)_1rem]' : !named && '@min-[24rem]/account:@max-[30rem]/account:grid-cols-[9.25rem_minmax(0,1fr)_1rem]')}>
          <button data-cover type="button" aria-label={`Details of ${shown}`} aria-expanded={isOpen} onClick={() => onOpen(isOpen ? undefined : {})} className="flex min-w-0 items-center gap-2 text-left outline-none after:absolute after:inset-0">
            {marked && <agent.Logo className="size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 truncate font-medium">{shown}</span>
            {/* Of a long name and a long plan, the plan is cut first. */}
            {plan.label !== undefined && <span className="min-w-0 shrink-[9] truncate text-xs text-muted-foreground">{plan.label}</span>}
            {inUse && <span className="shrink-0 rounded-full bg-primary px-2 text-[11px] leading-4.5 font-medium text-primary-foreground">In use</span>}
          </button>
          <MoreHorizontal className={cn('size-4 text-muted-foreground @[30rem]/account:order-last', !named && '@[24rem]/account:order-last')} aria-hidden />
          <div className={cn('min-w-0 space-y-1 @[30rem]/account:col-span-1', named ? '@max-[24rem]/account:col-span-full' : 'col-span-full @[24rem]/account:col-span-1')}>
            {logins !== undefined ? (
              <>
                <p className="text-xs text-muted-foreground">{upperFirst(paidBy(logins))}</p>
                {limitsWords(account.limits ?? {}, logins, now).map(words => (
                  <p key={words} className="text-xs text-muted-foreground">{words}</p>
                ))}
              </>
            ) : shut ? (
              <div className="flex items-center gap-x-1">
                <p className="mr-auto text-xs text-muted-foreground">{out ? 'Signed out' : billing !== undefined ? 'Payment failed, or plan ended' : upperFirst(keptOutWords({ limitedUntil: account.limitedUntil!, refused: account.refused }, now))}</p>
                {/* Over the press that covers the row. */}
                <span className="relative flex shrink-0 items-center gap-2">
                  {/* Where it has no room, and once the row is open, it is among the row's presses. */}
                  {refused && !isOpen && (
                    <Button variant="secondary" size="sm" className="@max-[30rem]/account:hidden" disabled={busy} aria-label={`Check ${shown} again`} onClick={onCheckAgain}>
                      Check again
                    </Button>
                  )}
                  {/* A teammate's account is theirs to pay. */}
                  {billing !== undefined && account.mine !== false && (
                    <ButtonLink variant="secondary" size="sm" href={billing} target="_blank" rel="noreferrer" aria-label={`Pay for ${shown} now`}>
                      Pay now
                    </ButtonLink>
                  )}
                  {out && (
                    <Button variant="secondary" size="sm" disabled={busy} aria-label={`Sign in to ${shown} again`} onClick={event => onSignInAgain(event.currentTarget)}>
                      Sign in again
                    </Button>
                  )}
                </span>
              </div>
            ) : (
              <>
                {unsaidLimit && <p className="text-xs text-muted-foreground">{upperFirst(keptOutWords({ limitedUntil: account.limitedUntil! }, now))}</p>}
                {windows.map(window => (
                  <LimitLine key={window.window} window={window} name={named ? upperFirst(window.label) : names ? '' : undefined} width={plan.capacity / widest} now={now} />
                ))}
                {/* On the line its limits then show on: nothing moves up as the reading comes in (#2796). */}
                {reading ? (
                  <Skeleton className="h-4 w-full" />
                ) : (
                  windows.length === 0 && <p className="text-xs text-muted-foreground">{reads?.unread ? 'Getting usage…' : 'Usage not known yet'}</p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {isOpen && (
        <div className="col-span-full space-y-1.5 px-4 pb-3 text-sm @[40rem]:bg-foreground/4">
          <AccountFacts agent={agent} account={account} reads={reads} now={now} place={place} next={next} />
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
                  {open.asking === 'sign-out' ? `Signs you out of ${agent.name} on ${account.computer ?? 'this computer'}, including in your terminal.` : agent.remove}
                </p>
                <div role="group" aria-label={open.asking === 'sign-out' ? `Sign out ${shown}` : `Remove ${shown}'s account`} className="flex items-center gap-2">
                  <Button size="sm" variant="destructive" disabled={busy} onClick={() => onPress(open.asking === 'sign-out' ? ['sign-out', agent.id] : ['remove', agent.id, account.name])}>
                    {open.asking === 'sign-out' ? 'Sign out' : 'Remove'}
                  </Button>
                  <Button ref={cancel} size="sm" variant="secondary" disabled={busy} onClick={() => onOpen({})}>
                    Cancel
                  </Button>
                </div>
              </>
            ) : (
              <>
              <div className="flex flex-wrap items-center gap-2">
                {(refused || (logins !== undefined && limitsWords(account.limits ?? {}, logins, now).length > 0)) && (
                  <Button variant="secondary" size="sm" disabled={busy} aria-label={`Check ${shown} again`} onClick={onCheckAgain}>
                    Check again
                  </Button>
                )}
                {logins !== undefined && account.mine !== false && (
                  <Button variant="secondary" size="sm" disabled={busy} aria-label={`Logins of ${shown}`} onClick={event => onSignInAgain(event.currentTarget)}>
                    Add or remove logins
                  </Button>
                )}
                {/* On a computer shared by a team, the owner lets everyone's sessions use it, or stops. */}
                {account.of !== undefined && account.mine && (
                  <Button variant="secondary" size="sm" disabled={busy} aria-label={account.shared ? `Stop sharing ${shown}` : `Share ${shown} with the team`} onClick={() => onPress(['share', agent.id, account.name, account.shared ? 'off' : 'on'])}>
                    {account.shared ? 'Stop sharing' : 'Share with the team'}
                  </Button>
                )}
                {agent.login && account.own && account.mine !== false && (
                  <Button variant="secondary" size="sm" className="hover:text-danger" disabled={busy} aria-label={`Sign out ${shown}`} onClick={() => onOpen({ asking: 'sign-out' })}>
                    Sign out
                  </Button>
                )}
                {!account.own && account.mine !== false && (
                  <Button variant="secondary" size="sm" className="hover:text-danger" disabled={busy} aria-label={`Remove ${shown}'s account`} onClick={() => onOpen({ asking: 'remove' })}>
                    Remove
                  </Button>
                )}
              </div>
              {/* Said where sharing is pressed: what the agent's maker forbids is the person's to know before they do it. */}
              {account.of !== undefined && account.mine && (
                <p className="text-xs text-warning">
                  {agent.terms ? (
                    <>
                      ⚠️ {agent.terms.maker} terms{' '}
                      <a href={agent.terms.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                        forbid sharing accounts
                      </a>
                      .
                    </>
                  ) : (
                    '⚠️ The terms of a plan, such as ChatGPT or Copilot, can forbid sharing it.'
                  )}
                </p>
              )}
              </>
            )}
          </FocusHome>
        </div>
      )}
    </li>
  )
}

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
    // The account is there: the dialog closes on it, unless it may take more logins. One that did not go through stays, with why.
    else setNaming(now => (now !== undefined && loginOf(now) !== undefined && adding?.[now]?.failed === undefined ? undefined : now))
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
      <Dialog open={namingAgent !== undefined} onOpenChange={open => !open && close()} title={namingAgent ? (again === undefined ? `Add ${anAccount(namingAgent)}` : namingAgent.login ? `Sign in to ${again} again` : `${again}'s ${namingAgent.account} logins`) : ''} initialFocus={nameField} finalFocus={opener.current ? opener : finalFocus}>
        {namingAgent && !namingAgent.login && (
          <AccountLogins
            key={namingAgent.id}
            agent={namingAgent}
            opened={again ?? namingNow.adding?.name}
            isNew={again === undefined}
            now={namingNow}
            failed={namingNow.failed !== dismissed ? namingNow.failed : undefined}
            suggested={taken?.(namingAgent.id).includes(own) ? '' : own}
            field={nameField}
            onChanged={changed}
            onClose={() => {
              close()
              onEnded()
            }}
          />
        )}
        {namingAgent?.login && (
          <AddAccount
            key={namingAgent.id}
            agent={namingAgent}
            login={namingAgent.login}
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

const loginOf = (id: AgentId): OneLogin | undefined => AGENTS.find(agent => agent.id === id)?.login

/** The window of an account that holds several logins, on what the list says of it now. `opened`: the account it is on, a new one where there is none. */
function AccountLogins({ agent, opened, isNew, now, failed, suggested, field, onChanged, onClose }: { agent: Agent; opened: string | undefined; isNew: boolean; now: AddingNow; failed: string | undefined; suggested: string; field: RefObject<HTMLInputElement | null>; onChanged: () => void; onClose: () => void }) {
  const host = useModuleHost()
  const { value: list, reload } = usePolled<Read<Account, Listed> | undefined>(() => read<Account, Listed>(host, 'list'), undefined, LIST_EVERY_MS, [], { remember: 'account-rotation:list', stored: true })
  const [on, setOn] = useState(opened)
  const accounts = list?.ok ? (list.accounts[agent.id] ?? []) : []
  const account = accounts.find(each => each.name === on)
  const underWay = now.adding !== undefined
  useEffect(() => void reload(), [underWay]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <ProviderLogins
      list={agent.id}
      service={agent.account}
      account={account?.name}
      isNew={isNew}
      names={accounts.flatMap(each => [each.name, ...(each.who !== undefined ? [each.who] : [])])}
      logins={account?.signedInAs?.logins ?? []}
      now={now.adding}
      failed={failed}
      field={field}
      suggested={suggested}
      change={async (args, key) => {
        const done = await change(host, args, key)
        return done.ok ? undefined : done.error
      }}
      onChanged={name => {
        setOn(name)
        void reload()
        onChanged()
      }}
      onClose={onClose}
    />
  )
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
      <Button ref={press} {...(primary ? {} : { variant: 'secondary' as const })} {...(small ? { size: 'sm' as const } : {})} disabled={down} aria-label={label === undefined ? `Connect ${agent.name}` : `Add ${anAccount(agent)}`} onClick={() => add.open(agent.id)} className={cn(!small && 'max-md:h-11')}>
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
function NoAccount({ agent, installed, primary, disabled, onAdd }: { agent: Agent; installed: boolean; /** Whether its press is the page's primary: the first agent's, while no agent has an account. */ primary: boolean; disabled: boolean; /** Told the press, which takes the keyboard back as the window closes. */ onAdd: (press: HTMLElement) => void }) {
  const host = useModuleHost()
  const { states, reload } = useAgentStates(host)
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
          <Button {...(primary ? {} : { variant: 'secondary' as const })} disabled={disabled} aria-label={`Add ${anAccount(agent)}`} onClick={event => onAdd(event.currentTarget)} className="shrink-0 max-md:h-11">
            Add account
          </Button>
        )}
      </div>
      {/* Its install, with the command it runs, under its name: the two take the row's width. */}
      {!installed && state && (
        <div className="pl-7">
          <InstallAgent state={state} onChanged={() => void reload()} variant="secondary" host={host} />
        </div>
      )}
    </div>
  )
}

/** The Overview's Usage card. */
export function UsageCard() {
  return <AccountsCard overview />
}

export function AccountsCard({ overview = false }: { /** On the Overview: how the accounts are used together over them, and no press of the card the page's primary, which is the box's, or the first step's. */ overview?: boolean }) {
  const host = useModuleHost()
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

  const checkAgain = (): void => {
    setBusy(true)
    void server(host)
      .recheck({})
      .catch(() => {})
      .then(() => Promise.all([reload(), reloadUsage()]))
      .finally(() => setBusy(false))
  }

  // An account is added with its agent's program: one not installed is offered no Add.
  const installed = (agent: AgentId): boolean => !(list?.ok && list.accounts.notInstalled?.includes(agent))
  // The person's own login, signed out, is not one to list; an added one signed out is, with its way back in.
  // One of several logins is always there, as it has the free models: with its program.
  const shown = (agent: AgentId): Account[] => (list?.ok ? pickedFirst(list.accounts[agent] ?? []).filter(account => !(account.own && (account.signedOut || (loginOf(agent) === undefined && !installed(agent))))) : [])
  // The ones whose plugin is on; the Overview is about usage, which not every agent says.
  const agents = AGENTS.filter(agent => agent.login || (!overview && list?.ok && list.accounts[agent.id] !== undefined))
  // Rotation does something only for an agent with two accounts or more.
  const rotates = agents.some(agent => shown(agent.id).length > 1)
  const addable = agents.filter(agent => installed(agent.id))
  const { active } = useAtWork()
  const runningOn = (driver: string): Set<string> => new Set(active.flatMap(session => (session.driver === driver && session.codingAccount !== undefined ? [session.codingAccount] : [])))
  const used = (agent: AgentId): Usage[] => (usage?.ok ? (usage.accounts[agent] ?? []) : [])
  const counted = (agent: Agent): CountedAccount[] => countedAccounts(agent.id, shown(agent.id), used(agent.id), Date.now())
  const counting = agents.filter(agent => counted(agent).length > 0)
  const widest = Math.max(...agents.flatMap(agent => shown(agent.id).map(account => planOf(agent.id, account.signedInAs?.plan).capacity)))
  const names = agents.some(agent => shown(agent.id).some(account => !isShut(account, Date.now()) && limitsNamed(accountWindows(used(agent.id).find(reads => reads.name === account.name)?.windows ?? []))))
  const none = list?.ok === true && agents.every(agent => shown(agent.id).length === 0)
  const accountsOf = (agent: Agent): ReactNode => (
    <AgentAccounts
      key={agent.id}
      agent={agent}
      accounts={shown(agent.id)}
      usage={used(agent.id)}
      inUse={runningOn(agent.driver)}
      reading={usage === undefined}
      apart={overview && !none}
      widest={widest}
      names={names}
      busy={busy || down}
      onPress={press}
      onSignInAgain={(name, from) => add.open(agent.id, from, name)}
      onCheckAgain={checkAgain}
      missing={<NoAccount agent={agent} installed={installed(agent.id)} primary={!overview && none && addable[0] === agent} disabled={down} onAdd={press => add.open(agent.id, press)} />}
    />
  )
  return (
    <PanelGroup
      bare
      title={overview ? 'Usage' : 'Coding agent accounts'}
      action={
        <>
          {/* What this card's package does with them, said only where it does something: an agent with two accounts or more. */}
          {rotates && (
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Which account a session uses" className="text-muted-foreground" />}>
                <Info className="size-4" aria-hidden />
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">A new session starts on the account that resets first, unless you picked one. When an account hits its usage limit, the session continues on the next account of the same coding agent that has usage left.{agents.some(agent => !agent.login) && ' An OpenCode session starts on this computer\'s own logins, unless you picked an account, and continues only on an account that has the same model.'}</TooltipContent>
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
                  <DropdownMenuItem key={agent.id} aria-label={`Add ${anAccount(agent)}`} onClick={() => add.open(agent.id)}>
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
            <p className="text-sm text-danger"><CodeWords text={list!.error} /></p>
          ) : (
            // On the Overview, a part of the card for each agent, once one has an account.
            overview && !none ? (
              <Panel className="grid-cols-1">
                {counting.length > 1 && (
                  <li className="px-4 py-3">
                    <UsedTogether logos={counting.map(agent => agent.Logo)} accounts={counting.flatMap(counted)} now={Date.now()} />
                  </li>
                )}
                {agents.map(accountsOf)}
              </Panel>
            ) : (
              <Panel className={columns(agents.reduce((sum, agent) => sum + Math.max(shown(agent.id).length, 1), 0))}>{agents.map(accountsOf)}</Panel>
            )
          )
        }
      </Slot>
      {failed !== undefined && <p role="alert" className="mt-2 text-sm text-danger"><CodeWords text={failed} /></p>}
      {/* A sign-in that did not go through while nobody watched it, a page opened since: said here, under the card, as the dialog is closed. */}
      {agents.map(agent => {
        const why = adding?.[agent.id]?.failed
        return why !== undefined && why !== dismissed && naming !== agent.id ? (
          <p key={agent.id} role="alert" className="mt-2 whitespace-pre-line text-xs text-danger">
            <CodeWords text={`${agent.name}: ${why}`} />
          </p>
        ) : null
      })}
      {add.dialog(addPress)}
    </PanelGroup>
  )
}
