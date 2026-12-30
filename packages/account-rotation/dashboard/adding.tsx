import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Check, Copy } from 'lucide-react'
import { Linked, Button, Dialog, Input, cn, computerRpcClient, useAskOn, useModuleHost, useOpenAgentDown, usePerson, usePolled, type ModuleHost } from '@openagt/ui/module'
import type { UiAccountConnectProps } from '@openagt/sessions/parts'
import type { AddingNow } from '../src/server.js'
import { AGENTS, agentOf, type Agent, type AgentId } from './agents.js'

// Adding an account (#2930): the command's own sign-in, which goes on by itself while the page follows it, in a
// window that asks whose account it is (his pick over a sign-in unfolding inside the card). The card's "Add"
// opens it, and so does the press of an agent with no account (`ConnectAgent`), and an added account's
// "Sign in again".

/** How often a sign-in under way is followed. */
const ADDING_EVERY_MS = 2_000
/** How often how adding stands is asked while nothing is under way: a sign-in started elsewhere is found. */
const ADDING_IDLE_MS = 30_000

type Server = typeof import('../src/server.js')

/** The plugin's server part, for the host the piece is drawn with: it changes this computer's accounts, in no project. */
export const server = (host: Pick<ModuleHost, 'callComputer'>) => computerRpcClient<Server>(host)

/** Change the accounts, by the words of the command an agent is taught (`account-rotation`, `SKILL.md`); `code` is the one a sign-in waits for. */
export const change = (host: ModuleHost, args: string[], code?: string) => host.callComputer('changeAccounts', { args, ...(code !== undefined ? { code } : {}) })

/** What a code Claude did not take is told as: its page still has the right one. */
const REFUSED_WORDS = "Claude didn't take that code. Copy it whole from its page, and paste it again."

/** A sign-in under way: a page to open in a private window, as the browser is usually signed in to another account (#2756), or on another device: Claude's page whose code is pasted back here, Codex's code typed at its page; else this computer's browser, its page to copy into a private window. */
function SigningIn({ agent, adding, noBrowser, onChanged }: { agent: Agent; adding: NonNullable<AddingNow['adding']>; noBrowser: boolean; onChanged: () => void }) {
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
function AddAccount({ agent, now, failed, suggested, field, onChanged, onClose }: { agent: Agent; now: AddingNow; failed: string | undefined; /** The name the field opens with: the person's own, where no account of the agent has it. */ suggested: string; /** The dialog's `initialFocus`. */ field: RefObject<HTMLInputElement | null>; onChanged: () => void; onClose: () => void }) {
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
    following ? ADDING_EVERY_MS : ADDING_IDLE_MS,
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
 * The press that gives one coding agent an account (`accounts.connect`), where a new install is asked for one, and on
 * the card's row of an agent with none: the agent's name on it, and the same window the card's "Add" opens. `open`:
 * the window is open from the start, with no press.
 */
export function ConnectAgent({ list, primary, label, small, disabled, open, onEnded, onClosed }: UiAccountConnectProps) {
  const agent = agentOf(list)
  const press = useRef<HTMLButtonElement>(null)
  const add = useAddAccount({ adopt: false, onEnded })
  const down = useOpenAgentDown()
  // Opened at once: closed with no sign-in ended, the press that asked for it is done all the same.
  const opened = useRef(false)
  useEffect(() => {
    if (open && agent) add.open(agent.id)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return
    if (add.naming !== undefined) opened.current = true
    else if (opened.current) onClosed?.()
  }, [add.naming]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!agent) return null
  if (open) return <>{add.dialog(press)}</>
  return (
    <>
      {/* On a phone a finger's 44, as the page's other presses. */}
      <Button ref={press} {...(primary ? {} : { variant: 'secondary' as const })} {...(small ? { size: 'sm' as const } : {})} disabled={down || disabled === true} aria-label={label === undefined ? `Connect ${agent.name}` : `Add a ${agent.account} account`} onClick={() => add.open(agent.id)} className={cn('shrink-0', !small && 'max-md:h-11')}>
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
