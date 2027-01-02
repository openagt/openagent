import { Plus, UserRound } from 'lucide-react'
import { UsageDot, Segmented, inPlace, usageLeft } from '@openagt/ui/module'
import { SetupRow, useBoxMenu } from '@openagt/sessions/parts'
import { AUTOMATIC_ACCOUNT } from '../src/session-options.js'
import { paidBy } from './provider-logins.js'
import { accountUse, longest, sessionAccounts, takenAccount, timeUntil, type AccountRow, type AccountsView } from './accounts.js'

// The accounts of an agent provider, in the Account row of the menu under the message box and of a
// profile's editor: which one a session starts on, and how full each is.
// Adding and removing them is the accounts card's.

/** What a window is a limit of, in words; another is said by its own name ("5 h limit"). */
const LIMITS: Record<string, string> = { week: 'weekly limit', month: 'monthly limit' }

/**
 * How an account stands, as its tooltip says it: "94% of its weekly limit left, resets in 4 days";
 * "Limited: resets in 2 h" while a limit keeps it out, and why while its agent refuses it. None
 * before anything said it.
 */
export function standingWords(account: AccountRow, now: number): string | undefined {
  if (account.limitedUntil !== undefined) {
    const until = timeUntil(account.limitedUntil, now)
    return account.refused !== undefined ? `Refused, next try in ${until}: ${account.refused}` : `Limited: resets in ${until}`
  }
  const window = longest(account)
  if (window === undefined) return undefined
  const resets = window.resetsAt !== undefined && window.resetsAt > now ? `, resets in ${timeUntil(window.resetsAt, now)}` : ''
  return `${usageLeft(window.percent)}% of its ${LIMITS[window.label] ?? `${window.label} limit`} left${resets}`
}

/** The ring of what is left of an account, as the button under the message box draws it, or a person's icon before that is read. */
export function AccountRing({ account }: { account: AccountRow | undefined }) {
  const share = account && accountUse(account).share
  return share !== undefined ? <UsageDot left={usageLeft(share)} /> : <UserRound className="size-3.5 shrink-0" aria-hidden />
}

/**
 * The Account row: the agent provider's accounts in the row, one press each, as the
 * Agent provider, Model and Effort rows are (#2797: no dropdown inside the box's menu), each after the
 * ring of what is left of it, the rest in its tooltip (Rom's pick D, #3229), the one picked lit (at
 * its limit, the one the session starts on in its place, as the launcher's line names it). Before
 * them, of two or more, `Automatic`: none is picked, and a session starts on the one that resets
 * first (Rom's pick, #3418). One a limit keeps out, or its
 * agent refused, picked: its agent is asked again, now, whether it still is, as that can end before
 * its time (a bigger plan, a bill paid). After them, in the launcher, a press that adds an account in
 * Settings › Accounts. In a started session, the account it is on is lit, and another picked goes
 * with its next message. Of an agent whose account holds a login at each of several providers
 * (OpenCode), which logins the one lit has is said under them, as those pay. Where this computer has none of the accounts the agent profile ticks, the
 * row names them instead.
 */
export function AgentAccountsRow({
  view,
  value,
  automatic,
  busy,
  note,
  onPick,
  add,
  onRecheck,
}: {
  view: AccountsView & { missing?: readonly string[] }
  /** The account lit, by its name: a started session's, whatever a limit says of it. Unsaid, the one a session starts on. */
  value?: string | undefined
  /** None is picked: `Automatic` is lit. Unsaid where it is not offered, in a started session, which is on an account. */
  automatic?: boolean
  busy: boolean
  /** Said beside the row's label: "From your next message on", for a session's pick. */
  note?: string
  /** Told the account picked, or {@link AUTOMATIC_ACCOUNT}. */
  onPick: (account: string) => void
  /** Add account: a link where it goes. */
  add?: { href: string; onGo: () => void }
  onRecheck: () => Promise<void>
}) {
  const menu = useBoxMenu()
  const accounts = sessionAccounts(view)
  const taken = takenAccount(view)
  // Of one account there is nothing to pick.
  const offersAutomatic = automatic !== undefined && accounts.length > 1 && !view.ofProviders
  const lit = value ?? (offersAutomatic && automatic ? AUTOMATIC_ACCOUNT : taken?.id)
  const on = view.ofProviders ? accounts.find(account => account.id === lit) : undefined
  const said = [...(on ? [`${on.name}: ${paidBy(on.logins ?? [])}`] : []), ...(note !== undefined ? [note] : [])].join('. ')
  const pick = (id: string): void => {
    onPick(id)
    if (view.accounts.find(account => account.id === id)?.limitedUntil !== undefined) void onRecheck().catch(() => {})
  }
  if (view.missing !== undefined)
    return (
      <SetupRow icon={<UserRound aria-hidden />} label="Account">
        <span className="min-w-0 text-sm text-warning">Not on this computer: {view.missing.join(', ')}</span>
      </SetupRow>
    )
  return (
    <SetupRow icon={<UserRound aria-hidden />} label="Account" {...(said !== '' ? { note: said } : {})}>
      {/* The press stays beside the accounts: where the row is narrow, the accounts wrap among themselves, as the Model row's do. */}
      <span className="flex min-w-0 items-center gap-1.5">
        <Segmented
          size="sm"
          label="Account"
          value={lit ?? null}
          disabled={busy}
          className="min-w-0"
          options={[
            ...(offersAutomatic ? [{ value: AUTOMATIC_ACCOUNT, label: 'Automatic', description: `The account that resets first${automatic && taken ? `: ${taken.name} now` : ''}` }] : []),
            ...accounts.map(account => {
              const { left } = accountUse(account)
              return {
                value: account.id,
                icon: <AccountRing account={account} />,
                label: (
                  <>
                    <span className="max-w-32 min-w-0 truncate">{account.name}</span>
                    {left !== undefined && <span className="sr-only">{`, ${left}`}</span>}
                  </>
                ),
                description: standingWords(account, view.now),
              }
            }),
          ]}
          onChange={pick}
        />
        {add && (
          <a
            href={add.href}
            onClick={inPlace(() => {
              menu.close()
              add.onGo()
            })}
            aria-label="Add account"
            title="Add account, in Settings › Accounts"
            className={PRESS_CLASS}
          >
            <Plus className="size-3.5" aria-hidden />
          </a>
        )}
      </span>
    </SetupRow>
  )
}

/** An icon press beside the row's segments: as quiet as a segment not picked, the height of one. */
const PRESS_CLASS = 'focus-ring inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-md:h-9 max-md:min-w-9'
