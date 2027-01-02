import { useEffect, useState, type ReactNode } from 'react'
import { CircleAlert, MoreHorizontal } from 'lucide-react'
import { SettingsRow, SettingsSection } from './SettingsRows.js'
import { Switch } from './ui/switch.js'
import { Input } from './ui/input.js'
import { Button } from './ui/button.js'
import { ConfirmDialog } from './ui/confirm-dialog.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js'
import { Avatar } from './PersonMenu.js'
import { SignInSteps } from './TeamSignIn.js'
import { formatAge } from '../lib/format-date.js'
import { CodeWords } from './Logins.js'
import { teamCall, useTeam, type TeamMember, type TeamPerson, type TeammateAccount } from '../lib/team.js'

// Settings › Team (his pick 2A, 11-27): Team mode, which shares this computer with a team. Off, as
// on every laptop, nobody signs in. Turning it on is signing in with GitHub: whoever does is the first
// owner, who alone turns it off. An owner adds people by their GitHub username, removes them, and
// makes a teammate an owner too, or a member again (#2929); the first owner stays one. A member sees
// the list, without its presses. Someone removed takes the accounts they added with them, after a
// question that lists them (#3467).

const SWITCH_WORDS = 'Each person you add signs in with GitHub and can run agents on this computer. Nobody gets in without signing in.'

export function TeamSettings() {
  const { team, reload } = useTeam()
  const [turningOn, setTurningOn] = useState(false)
  const [turningOff, setTurningOff] = useState(false)
  if (!team.on)
    return (
      <SettingsSection>
        <SettingsRow
          label="Share this computer with your teammates"
          description={SWITCH_WORDS}
          labelFor="team-mode"
          control={<Switch id="team-mode" checked={turningOn} onCheckedChange={setTurningOn} />}
        />
        {turningOn && (
          <div className="max-w-sm">
            <SignInSteps
              turnOn
              start="start"
              onDone={() => location.reload()}
              onCancel={() => setTurningOn(false)}
              title="Sign in with GitHub first"
              words="You become the owner: you choose who joins, and only you can turn this off."
            />
          </div>
        )}
      </SettingsSection>
    )
  const isOwner = team.owner === true
  const isFirst = team.first === true
  const first = team.owners[0]!
  return (
    <SettingsSection>
      <SettingsRow
        label="Share this computer with your teammates"
        description={isFirst ? SWITCH_WORDS : `Only @${first.login} can turn this off.`}
        labelFor="team-mode"
        dimmed={!isFirst}
        control={<Switch id="team-mode" checked disabled={!isFirst} onCheckedChange={on => !on && setTurningOff(true)} />}
      />
      <ConfirmDialog
        open={turningOff}
        onOpenChange={setTurningOff}
        title="Turn Team mode off?"
        body="Anyone who can open OpenAgent’s address then gets in without signing in. The people you added are kept for when you turn it on again."
        confirmLabel="Turn off"
        onConfirm={async () => {
          const answer = await teamCall<{ ok: true }>('/off')
          if ('error' in answer) throw new Error(answer.error)
        }}
        onSuccess={() => location.reload()}
      />
      <Members first={first} members={team.members ?? []} isOwner={isOwner} onChanged={reload} />
      {isOwner && <AddTeammate onAdded={reload} />}
      {isFirst && <p className="text-xs text-faint-foreground">If you get locked out, delete ~/.openagent-team.json on this computer. This turns Team mode off and removes everyone.</p>}
    </SettingsSection>
  )
}

/** When a teammate last signed in. The first owner of before, since Team mode was turned off and on again by another, has signed in, but at no time kept. */
function signedInWords({ signedIn, person }: TeamMember): string {
  if (signedIn) return `signed in ${formatAge(signedIn)}`
  return person ? 'not signed in' : 'invited, never signed in'
}

function Members({ first, members, isOwner, onChanged }: { first: TeamPerson; members: TeamMember[]; isOwner: boolean; onChanged: () => Promise<void> }) {
  const [error, setError] = useState<string | undefined>()
  const [removing, setRemoving] = useState<string>()
  const setRole = async (login: string, owner: boolean) => {
    const answer = await teamCall<{ ok: true }>('/members/role', { login, owner })
    setError('error' in answer ? answer.error : undefined)
    await onChanged()
  }
  return (
    <div className="space-y-2">
      <ul aria-label="Teammates" className="divide-y divide-hairline rounded-lg border border-hairline bg-card px-4">
        <MemberRow person={first} login={first.login} detail="owner" />
        {members.map(member => (
          <MemberRow
            key={member.login}
            {...(member.person ? { person: member.person } : {})}
            login={member.login}
            detail={`${member.owner ? 'owner' : 'member'} · ${signedInWords(member)}`}
            {...(isOwner
              ? {
                  menu: (
                    <>
                      <DropdownMenuItem onClick={() => void setRole(member.login, !member.owner)}>{member.owner ? 'Make member' : 'Make owner'}</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setRemoving(member.login)}>Remove from the team</DropdownMenuItem>
                    </>
                  ),
                }
              : {})}
          />
        ))}
      </ul>
      {error !== undefined && (
        <p role="alert" className="flex items-center gap-2 text-sm text-danger">
          <CircleAlert className="size-4 shrink-0" aria-hidden />
          <CodeWords text={error} />
        </p>
      )}
      {removing !== undefined && <RemoveTeammate login={removing} onRemoved={onChanged} onClose={() => setRemoving(undefined)} />}
    </div>
  )
}

/** The question before someone is removed: what it ends, and the accounts that go with them. They go only once these are read. */
function RemoveTeammate({ login, onRemoved, onClose }: { login: string; onRemoved: () => Promise<void>; onClose: () => void }) {
  const [read, setRead] = useState<{ accounts: TeammateAccount[] } | { error: string }>()
  useEffect(() => {
    let gone = false
    void teamCall<{ accounts: TeammateAccount[] }>('/members/accounts', { login }).then(answer => !gone && setRead(answer))
    return () => void (gone = true)
  }, [login])
  const accounts = read && 'accounts' in read ? read.accounts : undefined
  return (
    <ConfirmDialog
      open
      onOpenChange={open => !open && onClose()}
      title={`Remove @${login} from the team?`}
      body="They are signed out of OpenAgent at once, on every browser."
      extra={
        read === undefined ? (
          <p className="text-sm text-muted-foreground">Looking for accounts they added…</p>
        ) : 'error' in read ? (
          <p role="alert" className="text-sm text-danger">
            <CodeWords text={`Could not read which accounts they added: ${read.error}`} />
          </p>
        ) : read.accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">They added no accounts to this computer.</p>
        ) : (
          <div className="space-y-2 text-sm">
            <p>The accounts they added are deleted from this computer:</p>
            <ul aria-label="Accounts to delete" className="divide-y divide-hairline rounded-lg border border-hairline px-3">
              {read.accounts.map(({ service, name, shared }) => (
                <li key={`${service} ${name}`} className="flex items-baseline gap-2 py-2">
                  <span className="min-w-0 truncate font-medium">{name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{service}</span>
                  {shared && <span className="ml-auto shrink-0 text-xs text-warning">shared with the team</span>}
                </li>
              ))}
            </ul>
          </div>
        )
      }
      confirmLabel={accounts && accounts.length > 0 ? 'Remove and delete accounts' : 'Remove'}
      confirmBusyLabel="Removing…"
      confirmDisabled={accounts === undefined}
      onConfirm={async () => {
        const answer = await teamCall<{ ok: true }>('/members/remove', { login })
        // Off the team also where an account could not be deleted, which the dialog then says.
        await onRemoved()
        if (!('error' in answer)) return
        setRead(await teamCall<{ accounts: TeammateAccount[] }>('/members/accounts', { login }))
        throw new Error(answer.error)
      }}
    />
  )
}

function MemberRow({ person, login, detail, menu }: { person?: TeamPerson; login: string; detail: string; /** What its menu offers; none: no menu. */ menu?: ReactNode }) {
  const name = person?.name ?? login
  return (
    <li className="flex items-center gap-3 py-3">
      <Avatar person={{ name, ...(person?.avatar ? { avatar: person.avatar } : {}) }} size="size-6 text-xs" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="truncate text-xs text-muted-foreground">
          @{login} · {detail}
        </p>
      </div>
      {menu && (
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`More for @${login}`} className="focus-ring flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent">
            <MoreHorizontal className="size-4" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  )
}

function AddTeammate({ onAdded }: { onAdded: () => Promise<void> }) {
  const [login, setLogin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const add = async () => {
    setBusy(true)
    const answer = await teamCall<{ ok: true }>('/members/add', { login })
    setBusy(false)
    if ('error' in answer) return setError(answer.error)
    setError(undefined)
    setLogin('')
    await onAdded()
  }
  return (
    <form
      className="space-y-2"
      onSubmit={event => {
        event.preventDefault()
        if (login.trim()) void add()
      }}
    >
      <div className="flex gap-2">
        <Input aria-label="GitHub username" placeholder="GitHub username" value={login} onChange={event => setLogin(event.target.value)} className="flex-1" />
        <Button type="submit" variant="secondary" loading={busy} disabled={!login.trim()}>
          Add teammate
        </Button>
      </div>
      {error !== undefined && (
        <p role="alert" className="flex items-center gap-2 text-sm text-danger">
          <CircleAlert className="size-4 shrink-0" aria-hidden />
          <CodeWords text={error} />
        </p>
      )}
    </form>
  )
}
