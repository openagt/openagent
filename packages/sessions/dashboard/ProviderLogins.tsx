import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Check, Copy, Search } from 'lucide-react'
import type { LoginProvider, ProviderLogin } from '@openagt/agent-driver/browser'
import { Button, CodeWords, Input, useModuleHost, useOpenAgentDown, usePolled } from '@openagt/ui/module'
import { planOf } from '@openagt/util-ui-components/usage'
import { server } from './reads.js'

// The window of an account that holds a login at each of several providers (OpenCode's): a person's
// name, then every login they have, each signed in to in its own row. The account is there with
// its first login; the window stays open for the next.

/** A sign-in under way, as far as it got. */
export interface SigningIn {
  name: string
  provider?: string
  url?: string
  code?: string
  paste?: true
  checking?: true
  refused?: true
}

/** How many of the providers a search finds are shown. */
const FOUND = 8

export function ProviderLogins({ list, service, account, isNew, names, logins, now, failed, field, suggested, change, onChanged, onClose }: {
  /** The accounts' list: `opencode`. */
  list: string
  service: string
  /** The account the window is open on, by its name; none while it is a new one with no login yet. */
  account: string | undefined
  /** The window adds an account: it has its name to give, and says it once it is there. */
  isNew: boolean
  /** The names taken already. */
  names: readonly string[]
  /** The account's logins. */
  logins: readonly ProviderLogin[]
  now: SigningIn | undefined
  /** Why the last sign-in did not go through. */
  failed: string | undefined
  /** The window's `initialFocus`. */
  field: RefObject<HTMLInputElement | null>
  /** The name the field opens with. */
  suggested: string
  /** Change the accounts, by the words of the command (`account-rotation`); `key` is the API key. Why not, where it did not go through. */
  change: (args: string[], key?: string) => Promise<string | undefined>
  /** Told the name the window is on, once a login of it was begun or changed. */
  onChanged: (account: string) => void
  onClose: () => void
}) {
  const host = useModuleHost()
  const down = useOpenAgentDown()
  const [name, setName] = useState(suggested)
  const [search, setSearch] = useState<string>()
  // The provider whose row is open: its API key is asked, or its sign-in was pressed.
  const [open, setOpen] = useState<{ provider: string; key?: true }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const { value: providers, failing } = usePolled<LoginProvider[] | undefined>(() => server(host).providers({ list }), undefined, PROVIDERS_MS, [list], { remember: `sessions:providers:${list}` })
  // A sign-in found under way is for the name it was begun with.
  const said = account ?? now?.name ?? name.trim()
  const taken = account === undefined && names.some(one => one.toLowerCase() === said.toLowerCase())
  const run = async (args: string[], key?: string): Promise<void> => {
    setBusy(true)
    setError(undefined)
    const why = await change(args, key)
    setBusy(false)
    setError(why)
    if (why === undefined && key !== undefined) setOpen(undefined)
    onChanged(said)
  }
  const signIn = (provider: string): void => {
    setOpen({ provider })
    void run(['add', list, said, provider])
  }
  const under = now?.provider
  const common = (providers ?? []).filter(one => one.common && !logins.some(login => login.provider === one.id))
  const words = search?.trim().toLowerCase() ?? ''
  const found = words === '' ? [] : (providers ?? []).filter(one => !common.includes(one) && !logins.some(login => login.provider === one.id) && `${one.name} ${one.id}`.toLowerCase().includes(words)).slice(0, FOUND)
  const can = said !== '' && !taken && !busy && !down && now === undefined
  const why = error ?? failed
  const offer = (one: LoginProvider): ReactNode => (
    <ProviderRow
      key={one.id}
      name={one.name}
      about={one.page ? (one.key ? 'Your plan, or an API key' : 'Your plan') : 'Paid by use'}
      action={
        under !== one.id && (
          <>
            {one.key && (
              <Button size="sm" variant={one.page ? 'ghost' : 'secondary'} disabled={!can} aria-label={`Use an API key for ${one.name}`} onClick={() => setOpen({ provider: one.id, key: true })}>
                Add API key
              </Button>
            )}
            {one.page && (
              <Button size="sm" variant="secondary" disabled={!can} aria-label={`Sign in to ${one.name}`} onClick={() => signIn(one.id)}>
                Sign in
              </Button>
            )}
          </>
        )
      }
    >
      {under === one.id && now ? <SignInSteps provider={one.name} now={now} send={code => change(['add-code', list], code)} onCancel={() => void run(['add-cancel', list])} /> : open?.provider === one.id && open.key ? <KeyField provider={one.name} busy={busy} onKey={key => void run(['add', list, said, one.id, '--key'], key)} onCancel={() => setOpen(undefined)} /> : undefined}
      {open?.provider === one.id && under === undefined && !busy && why !== undefined && (
        <p role="alert" className="whitespace-pre-line text-xs text-danger">
          <CodeWords text={why} />
        </p>
      )}
    </ProviderRow>
  )
  const shown = [...common, ...found]
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{`One person, with every login they use in ${service}. The free models need none.`}</p>
      {isNew && (
        <div className="space-y-1.5">
          <label className="block space-y-1.5 text-sm font-medium">
            Name
            <Input ref={field} name="account-name" placeholder="Whose account, e.g. Dani" value={account ?? now?.name ?? name} disabled={account !== undefined || now !== undefined} onChange={event => setName(event.target.value)} className="h-9 font-normal" />
          </label>
          {taken && <p role="alert" className="text-xs text-danger">{`There is an account named ${said} already. Open it in the list to add a login to it.`}</p>}
        </div>
      )}
      <div>
        <h3 className="text-sm font-medium">Logins</h3>
        <ul aria-label="Logins" className="mt-1">
          {logins.map(login => (
            <ProviderRow
              key={login.provider}
              name={login.name}
              about={login.key ? 'API key' : [login.email, planWords(login)].filter(Boolean).join(', ') || 'Signed in'}
              action={
                <>
                  <Button size="sm" variant="ghost" disabled={busy || down || now !== undefined || account === undefined} aria-label={`Sign out of ${login.name}`} onClick={() => void run(['sign-out', list, said, login.provider])}>
                    Sign out
                  </Button>
                  <Check className="size-4 text-success" aria-label="Signed in" />
                </>
              }
            />
          ))}
          {providers === undefined && <li className="py-2 text-xs text-muted-foreground">{failing ? `${service} did not say which model providers it has. Trying again…` : 'Getting the model providers…'}</li>}
          {common.map(offer)}
          {providers !== undefined && (
            <ProviderRow name="Another model provider" about={`Search the ${providers.length} model providers ${service} has`} action={search === undefined ? <Button size="icon-sm" variant="ghost" aria-label="Search the model providers" onClick={() => setSearch('')}><Search className="size-4" aria-hidden /></Button> : undefined}>
              {search !== undefined && <Input autoFocus name="provider" aria-label="Search the model providers" placeholder="e.g. Anthropic" value={search} onChange={event => setSearch(event.target.value)} className="h-9" />}
              {words !== '' && found.length === 0 && <p className="text-xs text-muted-foreground">No other model provider has that name.</p>}
            </ProviderRow>
          )}
          {found.map(offer)}
        </ul>
      </div>
      {why !== undefined && !(open !== undefined && shown.some(one => one.id === open.provider)) && (
        <p role="alert" className="whitespace-pre-line text-xs text-danger">
          <CodeWords text={why} />
        </p>
      )}
      <div className="flex justify-end">
        <Button variant={logins.length > 0 ? 'default' : 'secondary'} onClick={onClose}>
          {logins.length > 0 ? 'Done' : 'Cancel'}
        </Button>
      </div>
    </div>
  )
}

/** They change with a new version of the agent alone. */
const PROVIDERS_MS = 60 * 60_000

const planWords = ({ plan }: ProviderLogin): string | undefined => {
  const { label } = planOf('codex', plan)
  return label !== undefined ? `${label} plan` : undefined
}

/** One provider: its name, what its login is, and the press at its right; `children` under it. */
function ProviderRow({ name, about, action, children }: { name: string; about: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <li className="space-y-2 border-t border-hairline py-2 first:border-t-0">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">{about}</span>
        </span>
        {action && <span className="flex shrink-0 items-center gap-2">{action}</span>}
      </div>
      {children}
    </li>
  )
}

/** The API key of a provider, never shown again once it is given. */
function KeyField({ provider, busy, onKey, onCancel }: { provider: string; busy: boolean; onKey: (key: string) => void; onCancel: () => void }) {
  const [key, setKey] = useState('')
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={event => {
        event.preventDefault()
        onKey(key)
      }}
    >
      <Input autoFocus type="password" name="api-key" autoComplete="off" aria-label={`API key for ${provider}`} placeholder="Paste the API key" value={key} onChange={event => setKey(event.target.value)} className="h-9 min-w-0 grow" />
      <Button type="submit" size="sm" disabled={busy || key.trim() === ''}>
        {busy ? 'Saving…' : 'Save'}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </form>
  )
}

/** A sign-in on a provider's page: a code to type there, or the page's own brought back here. */
function SignInSteps({ provider, now, send, onCancel }: { provider: string; now: SigningIn; send: (code: string) => Promise<string | undefined>; onCancel: () => void }) {
  const [brought, setBrought] = useState('')
  const [error, setError] = useState<string>()
  const [copied, setCopied] = useState<string>()
  const steps = useRef<HTMLDivElement>(null)
  // The press that began it is gone: the steps come into view in its place.
  useEffect(() => void steps.current?.scrollIntoView?.({ block: 'nearest' }), [now.url])
  const copy = (text: string): void =>
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(text),
      () => {},
    )
  const copying = (text: string, words: string): ReactNode => (
    <Button size="sm" variant="secondary" aria-label={words} onClick={() => copy(text)}>
      {copied === text ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {copied === text ? 'Copied' : words}
    </Button>
  )
  const refused = error ?? (now.refused ? `${provider} did not accept that. Copy the whole address and paste it again.` : undefined)
  return (
    <div ref={steps} role="status" className="space-y-2 text-xs">
      {now.url === undefined ? (
        <p className="text-muted-foreground">Getting the sign-in page…</p>
      ) : (
        <>
          <p className="text-muted-foreground">
            {now.code !== undefined
              ? `Open the page in a private window, sign in to ${now.name}'s ${provider}, and enter this code.${provider === 'ChatGPT' ? ' If ChatGPT asks, first allow device code sign-in in its security settings.' : ''}`
              : now.paste
                ? `Open the page in a private window and sign in to ${now.name}'s ${provider}. If it ends on a page that does not load, or on a code, paste that page's whole address, or the code, here.`
                : `Open the page in this computer's browser and sign in to ${now.name}'s ${provider}.`}
          </p>
          {now.code !== undefined && (
            <div className="flex items-center gap-2">
              <code className="rounded-sm bg-muted px-2 py-1 font-mono text-sm font-medium tracking-wider">{now.code}</code>
              {copying(now.code, 'Copy code')}
            </div>
          )}
          {now.paste && (
            <form
              className="flex items-center gap-2"
              onSubmit={event => {
                event.preventDefault()
                void send(brought).then(setError)
              }}
            >
              <Input name="login-code" aria-label={`Address or code from ${provider}`} placeholder="Paste the address or the code" value={brought} onChange={event => setBrought(event.target.value)} className="h-9 min-w-0 grow" />
              <Button type="submit" size="sm" disabled={brought.trim() === '' || now.checking === true}>
                {now.checking ? 'Checking…' : 'Done'}
              </Button>
            </form>
          )}
          {refused !== undefined && (
            <p role="alert" className="text-danger">
              <CodeWords text={refused} />
            </p>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {now.url !== undefined && (
          <>
            {copying(now.url, 'Copy link')}
            <a href={now.url} target="_blank" rel="noreferrer" className="text-[var(--color-primary)] underline-offset-2 hover:underline">
              Open the page ↗
            </a>
          </>
        )}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onCancel}>
          Cancel sign-in
        </Button>
      </div>
    </div>
  )
}
