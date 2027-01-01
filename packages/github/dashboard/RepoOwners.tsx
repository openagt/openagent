import { useState } from 'react'
import { X } from 'lucide-react'
import { CodeWords, Button, Input, NO_PROJECT, Section, SettingsItem, SettingsItems, SettingsRowShapes, SettingsSection, Slot, isUnreachable, useAction, useLoaded, useModuleHost } from '@openagt/ui/module'
import { server } from './calls.js'

// Settings › GitHub: the users and organizations on GitHub whose repositories the project picker
// lists beside the ones on this computer and OpenAgent's accounts' own (`project.repos`). They are
// kept in the person's own folder.

/** A refused read's answer: none. */
function unlessUnreached(err: unknown): null {
  if (isUnreachable(err)) throw err
  return null
}

export function RepoOwnersSettings() {
  const host = useModuleHost()
  const [read, setRead] = useState(0)
  // `undefined` is not read yet; a read that is refused is `null`, one that did not reach OpenAgent is made again until it does. A read again after a change keeps the list in place.
  const owners = useLoaded<string[] | null | undefined>(() => server(host).owners(NO_PROJECT, {}).catch(unlessUnreached), undefined, [read], 'previous')
  return (
    <Slot of={{ value: owners, state: owners === undefined ? 'unknown' : 'fresh' }} shape={<SettingsRowShapes />}>
      {owners =>
        owners ? (
          <Owners owners={owners} onChanged={() => setRead(k => k + 1)} />
        ) : (
          <p role="alert" className="text-sm text-danger">
            Could not read the users and organizations.
          </p>
        )
      }
    </Slot>
  )
}

/** The users and organizations named, with the presses that change them. */
function Owners({ owners, onChanged }: { owners: string[]; onChanged: () => void }) {
  const host = useModuleHost()
  const [owner, setOwner] = useState('')
  const { busy, error, reset, run } = useAction()
  const again = (outcome: { ok: boolean }) => {
    if (outcome.ok) onChanged()
    return outcome
  }
  const add = () =>
    void run(() => server(host).addRepoOwner(NO_PROJECT, { owner }), 'Could not add it.').then(outcome => {
      if (again(outcome).ok) setOwner('')
    })
  const remove = (name: string) => void run(() => server(host).removeRepoOwner(NO_PROJECT, { owner: name }), 'Could not remove it.').then(again)
  return (
    <SettingsSection description="The project picker always lists the repos of OpenAgent's GitHub accounts and the public repos of your own GitHub account. Add users and organizations to list their repos too.">
      <Section title="GitHub users and organizations">
        <div className="space-y-6">
          <p className="max-w-md text-xs text-faint-foreground">Lists only the repos that OpenAgent's GitHub account can read.</p>
          {owners.length > 0 && (
            <SettingsItems aria-label="GitHub users and organizations">
              {owners.map(name => (
                <SettingsItem
                  key={name}
                  title={name}
                  actions={
                    <Button variant="ghost" size="icon-sm" className="-mr-1.5" aria-label={`Remove ${name}`} disabled={busy} onClick={() => remove(name)}>
                      <X className="size-4" aria-hidden />
                    </Button>
                  }
                />
              ))}
            </SettingsItems>
          )}
          <form
            className="flex items-center gap-2"
            onSubmit={event => {
              event.preventDefault()
              if (owner.trim()) add()
            }}
          >
            <Input
              name="github-owner"
              aria-label="GitHub user or organization"
              placeholder="user or organization"
              value={owner}
              disabled={busy}
              onChange={event => {
                setOwner(event.target.value)
                reset()
              }}
              className="w-60 max-md:h-11 max-md:flex-1"
            />
            <Button type="submit" variant="secondary" disabled={!owner.trim()} loading={busy} className="max-md:h-11">
              Add
            </Button>
          </form>
        </div>
      </Section>
      {error && <p role="alert" className="text-xs text-danger"><CodeWords text={error} /></p>}
    </SettingsSection>
  )
}
