import { useRef, useState } from 'react'
import { Button, FocusHome, Input, useModuleHost } from '@openagt/ui/module'
import type { UiAccountProps } from '@openagt/sessions/parts'
import { change, useAddAccount } from './adding.js'
import { agentOf } from './agents.js'

// What can be done with an account in its open row on the card (`accounts.account`): naming it anew, and the
// presses that sign an added one in again, share it with the team, or remove it.

/** What the card's sharing says: the coding agents' services forbid it (#2930). Rate limits are theirs to read, not ours to say. */
export const SHARING_WARNING = "⚠️ Anthropic's and OpenAI's terms forbid sharing an account with anyone else."

/** The field that names the account anew: its name as shown, saved by the press beside it. A teammate's account is theirs to name. */
export function RenameAccount({ list, account, busy, onChanged }: UiAccountProps) {
  const host = useModuleHost()
  const [name, setName] = useState(account.shown)
  const [saving, setSaving] = useState(false)
  if (account.mine === false) return null
  const said = name.trim()
  const rename = (): void => {
    setSaving(true)
    void change(host, ['rename', list, account.name, said])
      .then(answer => onChanged(answer.ok ? undefined : answer.error))
      .finally(() => setSaving(false))
  }
  return (
    <form
      className="flex items-center gap-2 pt-1"
      onSubmit={event => {
        event.preventDefault()
        if (said !== '' && said !== account.shown) rename()
      }}
    >
      <Input name="account-name" aria-label="Account name" value={name} onChange={event => setName(event.target.value)} className="h-8 min-w-0 max-w-56 grow text-sm" />
      <Button type="submit" size="sm" variant="secondary" disabled={busy || saving || said === '' || said === account.shown}>
        Rename
      </Button>
    </form>
  )
}

/** The presses of an account's open row: Sign in again for an added one signed out, Share with the team for the person's own on a team, Remove for an added one, which asks first. */
export function AccountPresses({ list, account, busy, onChanged }: UiAccountProps) {
  const host = useModuleHost()
  const agent = agentOf(list)
  const [asking, setAsking] = useState(false)
  const [running, setRunning] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const signIn = useRef<HTMLButtonElement>(null)
  const again = useAddAccount({ adopt: false, onEnded: () => onChanged() })
  if (!agent) return null
  const held = busy || running
  const run = (args: string[]): void => {
    setRunning(true)
    void change(host, args)
      .then(answer => onChanged(answer.ok ? undefined : answer.error))
      .finally(() => {
        setRunning(false)
        setAsking(false)
      })
  }
  const shown = account.shown
  return (
    // The question takes the place of the press that asked it, and back: the keyboard goes to its Cancel, then among the presses.
    <FocusHome landing={cancel} className="contents">
      {asking ? (
        <div className="w-full space-y-1.5 pl-2">
          <p className="text-xs text-muted-foreground">{agent.remove}</p>
          <div role="group" aria-label={`Remove ${shown}'s account`} className="-ml-2 flex items-center gap-1">
            <Button size="sm" variant="destructive" disabled={held} onClick={() => run(['remove', list, account.name])}>
              Remove
            </Button>
            <Button ref={cancel} size="sm" variant="ghost" disabled={held} onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          {account.signedOut && (
            <Button ref={signIn} variant="secondary" size="sm" disabled={held} aria-label={`Sign in to ${shown} again`} onClick={event => again.open(agent.id, event.currentTarget, account.name)}>
              Sign in again
            </Button>
          )}
          {/* On a machine shared by a team, its owner lets everyone's runs use it, or stops; what the services' terms say of that beside it. */}
          {account.of !== undefined && account.mine && (
            <>
              <Button variant="ghost" size="sm" disabled={held} aria-label={account.shared ? `Stop sharing ${shown}` : `Share ${shown} with the team`} onClick={() => run(['share', list, account.name, account.shared ? 'off' : 'on'])}>
                {account.shared ? 'Stop sharing' : 'Share with the team'}
              </Button>
              <p className="basis-full pl-2 text-xs text-warning">{SHARING_WARNING}</p>
            </>
          )}
          {!account.own && account.mine !== false && (
            <Button variant="ghost" size="sm" className="hover:text-danger" disabled={held} aria-label={`Remove ${shown}'s account`} onClick={() => setAsking(true)}>
              Remove
            </Button>
          )}
        </>
      )}
      {again.dialog(signIn)}
    </FocusHome>
  )
}
