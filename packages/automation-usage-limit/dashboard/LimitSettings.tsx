import { useState, type ComponentType, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { ACCOUNTS_SETTINGS, CodeWords, SettingsRowShapes, SettingsSection, Slot, cn, inPlace, useModuleHost, usePolled } from '@openagt/ui/module'
import { useAgentProviderAccounts, type AgentProviderAccount } from '@openagt/sessions/parts'
import type { CountedAccount } from '@openagt/util-ui-components/usage'
import { isOn, limitsOn, reachedBy, roomOn, type LimitedAccount, type Limits, type List, type SavedLimits, type Scope } from '../src/limits.js'
import { LimitRows } from './LimitRows.js'
import { readLimits, saveLimits, type Saved } from './limits.js'

// Settings › Automation usage limit (#3470): what automations stop at, for each agent provider's accounts together, for all of them
// together, and, folded away, for a single one, each limit beside where the accounts are now. The limits are this
// computer's, whoever's account it is and whoever the session is for.

const ABOUT = 'Beta. Automations stop when a ticked limit is reached. The sessions you start and your comments to an agent never wait for it.'

/** An account of the page as the limits look at it. */
const limited = ({ id, name, counted, out }: AgentProviderAccount): LimitedAccount => ({ scope: id as Scope, name, counted, free: out === undefined })
const countedIn = (accounts: readonly AgentProviderAccount[]): CountedAccount[] => accounts.flatMap(account => account.counted ?? [])

type Change = (scope: Scope, limits: Partial<Limits>) => Promise<Saved>

/** The limits as read, with the changes that no read has brought back yet, and what changes them. */
function useLimits() {
  const host = useModuleHost()
  const read = usePolled<SavedLimits | undefined>(() => readLimits(host), undefined, 10_000, [host.package], { remember: `automation-usage-limit:limits:${host.package}` })
  const [changed, setChanged] = useState<SavedLimits>({})
  const [error, setError] = useState<string>()
  const change: Change = async (scope, limits) => {
    setError(undefined)
    setChanged(was => ({ ...was, [scope]: { ...was[scope], ...limits } }))
    const answer = await saveLimits(host, scope, limits)
    await read.reload().catch(() => {})
    // But for one changed again meanwhile, whose own save is on its way.
    setChanged(was => ({ ...was, [scope]: Object.fromEntries(Object.entries(was[scope] ?? {}).filter(([kind, limit]) => limits[kind as keyof Limits] !== limit)) }))
    if (!answer.ok) setError(`Could not save the limit: ${answer.error}`)
    return answer
  }
  const saved = read.value && Object.fromEntries([...new Set([...Object.keys(read.value), ...Object.keys(changed)])].map(scope => [scope, { ...read.value![scope], ...changed[scope] }]))
  return { read, saved, change, error }
}

export function LimitSettings() {
  const host = useModuleHost()
  const { read, saved, change, error } = useLimits()
  const accounts = useAgentProviderAccounts()
  return (
    <SettingsSection description={ABOUT}>
      {read.failing && saved === undefined ? (
        <p role="alert" className="text-xs text-danger">
          Could not read the limits.
        </p>
      ) : (
        <Slot of={{ value: saved && accounts, state: saved && accounts ? 'fresh' : 'unknown' }} shape={<SettingsRowShapes rows={3} />}>
          {accounts =>
            accounts &&
            saved &&
            (accounts.accounts.length > 0 ? (
              <Groups {...accounts} saved={saved} onChange={change} />
            ) : (
              <p className="text-sm text-muted-foreground">
                No agent provider account yet.{' '}
                <a href={host.settingsHref(ACCOUNTS_SETTINGS)} onClick={inPlace(() => host.openSettings(ACCOUNTS_SETTINGS))} className="focus-ring rounded-sm text-foreground underline decoration-foreground/35 underline-offset-3 hover:decoration-foreground">
                  Add one
                </a>
              </p>
            ))
          }
        </Slot>
      )}
      {error !== undefined && (
        <p role="alert" className="text-xs text-danger">
          <CodeWords text={error} />
        </p>
      )}
    </SettingsSection>
  )
}

function Groups({ accounts, now, saved, onChange }: { accounts: readonly AgentProviderAccount[]; now: number; saved: SavedLimits; onChange: Change }) {
  const lists = (['claude', 'codex'] satisfies List[]).map(list => ({ list, accounts: accounts.filter(account => account.list === list) })).filter(({ accounts }) => accounts.length > 0)
  const all = limitsOn('all', saved)
  const counted = countedIn(accounts)
  const reached = reachedBy(counted, all, now)
  return (
    <div className="flex flex-col gap-3">
      {lists.map(({ list, accounts: its }) => (
        <AgentGroup key={list} list={list} accounts={its} every={accounts} now={now} saved={saved} onChange={onChange} />
      ))}
      {/* Of one agent provider alone, all the accounts are its own. */}
      {(lists.length > 1 || isOn(all)) && (
        <Group name="All accounts together" logos={lists.map(({ accounts }) => accounts[0]!.Logo)} status={!isOn(all) ? NO_LIMIT : counted.length === 0 ? UNKNOWN : reached.left || reached.speed ? STOPPED : { dot: 'bg-success', words: 'Automations can use them' }}>
          <LimitRows name="All accounts together" accounts={counted} unknown={UNKNOWN.words} limits={all} now={now} onChange={limits => onChange('all', limits)} />
        </Group>
      )}
    </div>
  )
}

/** What automations do about some accounts now. */
interface Status {
  dot: string
  words: string
}
const NO_LIMIT: Status = { dot: 'bg-foreground/25', words: 'No limit' }
const UNKNOWN: Status = { dot: 'bg-foreground/25', words: 'Usage unknown' }
const STOPPED: Status = { dot: 'bg-warning', words: 'Automations stopped' }

function AgentGroup({ list, accounts, every, now, saved, onChange }: { list: List; accounts: readonly AgentProviderAccount[]; every: readonly AgentProviderAccount[]; now: number; saved: SavedLimits; onChange: Change }) {
  const { agent: name, Logo } = accounts[0]!
  const limits = limitsOn(list, saved)
  const single = accounts.map(account => ({ account, limits: limitsOn(account.id as Scope, saved) }))
  const singleOn = single.some(({ limits }) => isOn(limits))
  const [open, setOpen] = useState(singleOn)
  const room = roomOn({ list, name, accounts: accounts.map(limited), every: every.map(limited), saved, now })
  const counted = countedIn(accounts)
  const status = ((): Status => {
    if (accounts.every(({ out }) => out !== undefined)) return { dot: 'bg-foreground/25', words: 'No account can be used now' }
    if ('reason' in room) return room.stoppedBy === 'all' ? { ...STOPPED, words: 'Automations stopped by the limit on all accounts' } : counted.length === 0 ? UNKNOWN : STOPPED
    return isOn(limits) || singleOn || isOn(limitsOn('all', saved)) ? { dot: 'bg-success', words: 'Automations can use it' } : NO_LIMIT
  })()
  return (
    <Group name={name} logos={[Logo]} status={status}>
      <LimitRows name={name} accounts={counted} unknown={UNKNOWN.words} limits={limits} now={now} onChange={limits => onChange(list, limits)} />
      {/* Of one account alone, its agent provider's limits are its own. */}
      {(accounts.length > 1 || singleOn) && (
        <>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="focus-ring mt-2 flex cursor-pointer items-center gap-1 self-start rounded-sm text-xs text-muted-foreground hover:text-foreground">
            <ChevronRight aria-hidden className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
            Limits for a single account
          </button>
          {open && (
            <ul aria-label={`${name} accounts`} className="mt-2 flex flex-col divide-y divide-hairline border-t border-hairline">
              {single.map(({ account, limits }) => (
                <li key={account.id} className="flex flex-col gap-2 py-3 last:pb-0">
                  <h4 className="text-sm font-medium" {...(account.sharedBy !== undefined ? { title: `${account.sharedBy}, shared with the team` } : {})}>
                    {account.name}
                  </h4>
                  <LimitRows name={`${name}, ${account.name}`} accounts={countedIn([account])} unknown={account.out !== undefined ? upperFirst(account.out) : UNKNOWN.words} limits={limits} now={now} onChange={limits => onChange(account.id as Scope, limits)} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Group>
  )
}

const upperFirst = (said: string): string => said.charAt(0).toUpperCase() + said.slice(1)

function Group({ name, logos, status: { dot, words }, children }: { name: string; logos: readonly ComponentType<{ className?: string }>[]; status: Status; children: ReactNode }) {
  return (
    <section aria-label={name} className="@container rounded-lg border border-hairline bg-card px-4 py-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          {logos.map((Logo, at) => (
            <Logo key={at} className="size-4 shrink-0" />
          ))}
          {name}
        </h3>
        <p className="flex items-center gap-2 text-xs">
          <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', dot)} />
          {words}
        </p>
      </div>
      <div className="flex flex-col">{children}</div>
    </section>
  )
}
