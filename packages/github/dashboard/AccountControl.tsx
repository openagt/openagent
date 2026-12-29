import { useEffect } from 'react'
import { Github, Plus } from 'lucide-react'
import {
  MenuTick,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  NO_PROJECT,
  PackageLogo,
  useModuleHost,
  usePolled,
} from '@openagt/ui/module'
import { SetupLine, SetupLoading, SetupPress, SetupSaid, type UiComposerControlProps } from '@openagt/sessions-ui/parts'
import type { RunOptions } from '@openagt/sessions'
import { Avatar } from './Accounts.js'
import { useAddAccount } from './AddAccount.js'
import { server, useAccounts, type AccountsRead } from './calls.js'

// The GitHub account a session pushes and opens its pull request with, a line of the gear's menu
// under the message box (`composer.control` at `setup`). Loading until it is known whether the
// project is on GitHub, then drawn where it is, and
// for a session with no project, which may reach GitHub all the same: a clone, a new repository,
// the person's pull requests.
//
// In the launcher its list picks the account that session works as, over its profile's, or adds
// one; with none picked, the first OpenAgent has. With no account, the line says so, and its press
// adds one. In a session it says the account its record keeps: a run recorded before that was kept
// says it was not. In a profile's editor it is the profile's account, over Default's, or not picked.

/** The run options with github's account set, or taken out. */
function withAccount(options: RunOptions, login: string | undefined): RunOptions {
  const { github: was, ...rest } = options
  const { account: _old, ...github } = was ?? {}
  const kept = login !== undefined ? { ...github, account: login } : github
  return Object.keys(kept).length > 0 ? { ...rest, github: kept } : rest
}

/** The account of `read` that `login` names and GitHub still takes; else the one a session works as where none is picked. */
function inForce({ accounts }: AccountsRead, login: string | undefined): string | undefined {
  return (accounts.find(account => account.login === login && account.ok) ?? accounts.find(account => account.runs))?.login
}

export function AccountControl(props: UiComposerControlProps) {
  const host = useModuleHost()
  const { accounts, failing, reload } = useAccounts()
  // Whether the box's project is on GitHub: a session with no project may reach it too.
  const { value: where, failing: whereFailing } = usePolled(() => server(host).where(props.projectId ?? NO_PROJECT, {}), undefined, 60_000, [props.projectId], { remember: `github:where:${props.projectId ?? ''}` })
  // What a session starts with is its record's: only a pick is over its profile's, once that is read.
  const known = props.in === 'session' || props.defaults !== undefined
  if (where?.github !== true || accounts === undefined || !known) {
    const loading = where === undefined ? !whereFailing : where.github && (accounts !== undefined || !failing)
    return (
      <>
        <Silent say={props.say} />
        {/* Before its logo and its name are read. */}
        {loading && <SetupLoading icon={<Github aria-hidden />} label="GitHub account" />}
      </>
    )
  }
  if (props.in === 'session') return <SessionAccount accounts={accounts} account={props.options.github?.account} say={props.say} />
  return <PickedAccount {...props} accounts={accounts} onAdded={reload} />
}

/** Nothing drawn, and nothing said of it. */
function Silent({ say }: Pick<UiComposerControlProps, 'say'>) {
  useEffect(() => say(undefined), [say])
  return null
}

const LOGO = (read: AccountsRead) => <PackageLogo svg={read.logo} className="size-4" />

/** The account's picture and login, on one line wherever a row puts them: a session's said row lays out no line of its own. */
function Login({ read, login }: { read: AccountsRead; login: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Avatar src={read.accounts.find(one => one.login === login)?.avatar} login={login} />
      <span className="truncate">@{login}</span>
    </span>
  )
}

/** The line of the launcher and of a profile's editor: the account the session, or the profile's sessions, work as, picked here. */
function PickedAccount({ in: box, accounts: read, options, defaults: under, onChange, busy, say, onAdded }: UiComposerControlProps & { accounts: AccountsRead; onAdded: () => Promise<void> }) {
  const editor = box === 'profile'
  const own = options.github?.account
  const pick = (login: string | undefined) => onChange(withAccount(options, login))
  // One added from here is the one picked.
  const adding = useAddAccount(async login => (await onAdded(), pick(login)))
  const unpicked = inForce(read, under?.github?.account)
  // An account a profile names and the computer no longer has stays named: a session on the profile is refused until it is back, or another is picked.
  const account = editor ? (own ?? unpicked) : own !== undefined ? inForce(read, own) : unpicked
  const label = `${read.name} account`
  const said = account !== undefined ? `@${account}` : read.installed ? `no ${read.name} account` : `${read.tool} not installed`
  useEffect(() => say({ words: said, ...(account === undefined ? { warn: true } : {}) }), [say, said, account])
  if (account === undefined) {
    return (
      <>
        <SetupPress icon={LOGO(read)} label={label} value={read.installed ? 'Add one…' : `${read.tool} not installed`} onClick={adding.add} />
        {adding.dialog}
      </>
    )
  }
  const gone = !read.accounts.some(one => one.login === account)
  return (
    <>
      <SetupLine icon={LOGO(read)} label={label} value={<Login read={read} login={account} />} className="min-w-[14rem]" disabled={busy}>
        <DropdownMenuGroup>
          <DropdownMenuLabel {...(editor ? { title: 'Sessions push and open pull requests as this account. One this computer does not have refuses the start.' } : {})}>{`${label} for ${editor ? 'this agent profile' : 'this session'}`}</DropdownMenuLabel>
          {/* The tick at the row's end, as every menu's (his pick, 2026-11-27). */}
          {editor && (
            <DropdownMenuItem onClick={() => pick(undefined)}>
              <span className="flex-1 truncate">{unpicked !== undefined ? `Not picked: @${unpicked}` : 'Not picked'}</span>
              <MenuTick on={own === undefined} />
            </DropdownMenuItem>
          )}
          {[...read.accounts, ...(gone ? [{ login: account, ok: true }] : [])].map(one => (
            <DropdownMenuItem key={one.login} disabled={!one.ok} onClick={() => pick(one.login)}>
              <span className="flex-1 truncate">@{one.login}</span>
              <MenuTick on={one.login === account && !(editor && own === undefined)} />
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={adding.add}>
          <Plus className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
          Add account…
        </DropdownMenuItem>
      </SetupLine>
      {adding.dialog}
    </>
  )
}

/** A session's line: the account its record keeps, said and not offered. */
function SessionAccount({ accounts: read, account, say }: { accounts: AccountsRead; account: string | undefined; say: UiComposerControlProps['say'] }) {
  useEffect(() => say(account !== undefined ? { words: `@${account}` } : undefined), [say, account])
  return (
    <SetupSaid
      icon={LOGO(read)}
      label={`${read.name} account`}
      value={account !== undefined ? <Login read={read} login={account} /> : 'Not recorded'}
      tip={account !== undefined ? `This run works as @${account} on ${read.name}` : `This project is on ${read.name}`}
    />
  )
}
