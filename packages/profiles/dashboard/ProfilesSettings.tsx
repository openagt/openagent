import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { Plus, Tag } from 'lucide-react'
import { CodeWords,
  Button,
  ConfirmDialog,
  Input,
  PanelGroup,
  PanelShape,
  Slot,
  cn,
  useAction,
  useModuleHost,
  useOpenAgentDown,
} from '@openagt/ui/module'
import { HashLink } from './HashLink.js'
import { AutoMenu, autoPickIn, useAutoLevels, ComposerControls, SetupRow, SetupRows, useRowSaves, type ControlBox } from '@openagt/sessions/parts'
import { DEFAULT_PROFILE } from '@openagt/sessions/browser'
import type { SessionOptions } from '@openagt/sessions'
import { readProfiles, removeProfile, saveProfile, useProfiles, type Profile, type ProfileChange, type ProfileOptions, type ProfileSaved } from './calls.js'

// Settings › Agent profiles (#2394): a profile is a name and a saved set of session options, made once and used
// in any project or none. Every profile stands open on the page, Default first (#3078), then
// "New agent profile" with what an agent profile is under it (#3131), then the others (#3110), each under a
// heading that is a link to it (`#default`): its name, and its session options as the message box's
// controls draw them, every module's (`composer.control`, `in: 'profile'`), so a profile can set
// whatever a module lets a session pick, and "When it finishes", the shell's own row there. Default is
// what every session starts with, and the one place that sets it (#3072); another profile has
// Default's for what it leaves as it is. A pick is saved at once, a name by its Save, and either says
// "Saved" in its row once it is stored (#3142). The profiles are kept with the person, through the store; a computer without what a profile names sessions it without that.

/** Makes a change of the profiles once the ones before it are made. */
type InTurn = <T>(change: () => Promise<T>) => Promise<T>

/** One change of the profiles after another, in the order they were asked: each is saved over what the one before it saved. */
function useInTurn(): InTurn {
  const last = useRef<Promise<unknown>>(Promise.resolve())
  return change => {
    const made = last.current.then(change)
    last.current = made.catch(() => {})
    return made
  }
}

/** The options `kept` now with what a pick changed of the ones it was made over, `shown`: what another tab or device picked meanwhile stays. */
function pickedOver(kept: ProfileOptions, shown: ProfileOptions, picked: ProfileOptions): ProfileOptions {
  const was: Record<string, unknown> = { ...shown }
  const now: Record<string, unknown> = { ...picked }
  const changed = Object.keys({ ...was, ...now }).filter(key => JSON.stringify(was[key]) !== JSON.stringify(now[key]))
  return { ...kept, ...Object.fromEntries(changed.map(key => [key, now[key]])) }
}

/** Settings › Agent profiles (his ask, 11-28: Profiles and Permissions belong in Settings). */
export function ProfilesSettings() {
  const host = useModuleHost()
  const { profiles, state, failing, reload } = useProfiles(host)
  const inTurn = useInTurn()
  const [adding, setAdding] = useState(false)
  const newProfile = useRef<HTMLButtonElement>(null)
  const newName = useRef<HTMLInputElement>(null)
  // What an agent profile is, said under "New agent profile" as its label (#3131).
  const about = useId()
  // The profile just removed: once the list is read without it, its Remove press is gone with it, and the focus goes to "New agent profile".
  const removed = useRef<string | undefined>(undefined)
  // The profile just made: once the list is read with it, the focus goes to its heading.
  const made = useRef<string | undefined>(undefined)
  const madeHeading = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (made.current !== undefined && madeHeading.current) {
      made.current = undefined
      madeHeading.current.focus()
    }
    if (removed.current === undefined || profiles?.some(profile => profile.id === removed.current)) return
    removed.current = undefined
    newProfile.current?.focus()
  }, [profiles])
  const defaults = profiles?.find(profile => profile.id === DEFAULT_PROFILE)?.options ?? {}
  const save = async (change: ProfileChange, shown?: ProfileOptions): Promise<ProfileSaved> => {
    const done = await inTurn(async () => {
      const kept = shown && (await readProfiles(host)).find(profile => profile.id === change.id)?.options
      return saveProfile(host, kept ? { ...change, options: pickedOver(kept, shown, change.options ?? {}) } : change)
    })
    if (done.ok) await reload()
    return done
  }
  const section = (profile: Profile) => (
    <ProfileSection
      key={profile.id}
      profile={profile}
      defaults={defaults}
      onSave={save}
      onRemove={async () => {
        const done = await inTurn(() => removeProfile(host, profile.id))
        if (!done.ok) throw new Error(done.error)
      }}
      onRemoved={() => {
        removed.current = profile.id
        void reload()
      }}
      {...(profile.id === made.current ? { headingRef: madeHeading } : {})}
    />
  )
  return (
    <div className="space-y-8">
      <Slot of={{ state, value: profiles, failing }} shape={<PanelShape rows={5} lines={1} />}>
        {profiles =>
          profiles && (
            <div className="space-y-8">
              {profiles.filter(profile => profile.id === DEFAULT_PROFILE).map(section)}
              <div className="space-y-2">
                <Button
                  ref={newProfile}
                  aria-describedby={about}
                  onClick={() => {
                    setAdding(true)
                    // Pressed again, it goes back to the name being typed.
                    newName.current?.focus()
                  }}
                >
                  <Plus className="size-4" aria-hidden />
                  New agent profile
                </Button>
                <p id={about} className="text-sm text-muted-foreground">
                  Create agent profiles so that you can choose between different sets of agent settings when starting a new agent session.
                </p>
              </div>
              {adding && (
                <NewProfile
                  field={newName}
                  onSave={async name => {
                    const done = await inTurn(() => saveProfile(host, { name }))
                    if (done.ok) {
                      made.current = done.id
                      await reload()
                      setAdding(false)
                    }
                    return done
                  }}
                  onCancel={() => {
                    setAdding(false)
                    newProfile.current?.focus()
                  }}
                />
              )}
              {profiles.filter(profile => profile.id !== DEFAULT_PROFILE).map(section)}
            </div>
          )
        }
      </Slot>
    </div>
  )
}

/**
 * One profile, open on the page: its heading, a link to it, with Remove at its right, over its rows:
 * its name, then its session options, the agent provider and its accounts first, drawn over Default's
 * (`defaults`) where it picks none. A pick shows at once and is saved behind it, which its row then
 * says; one that could not be saved goes back to what is saved, and why is said under the rows. Default's name stays, and
 * Default is never removed.
 */
function ProfileSection({ profile, defaults, onSave, onRemove, onRemoved, headingRef }: { profile: Profile; defaults: ProfileOptions; onSave: (change: ProfileChange, shown?: ProfileOptions) => Promise<ProfileSaved>; onRemove: () => Promise<void>; onRemoved: () => void; headingRef?: Ref<HTMLAnchorElement> }) {
  const [removing, setRemoving] = useState(false)
  // The options as last picked, until they are saved and read back.
  const [picked, setPicked] = useState<ProfileOptions | undefined>()
  const saving = useAction()
  const saves = useRowSaves()
  const busy = useOpenAgentDown()
  const isDefault = profile.id === DEFAULT_PROFILE
  const levels = useAutoLevels()
  // How far its work goes is the shell's row, no module's: it stays as it is while a control changes the rest.
  const options = picked ?? profile.options
  const { publish, ...own } = options
  const { publish: publishUnder, ...under } = defaults
  const pick = async (next: ProfileOptions) => {
    setPicked(next)
    await saves.confirm(saving.run(() => onSave({ id: profile.id, options: next }, options), 'Could not save the change.'))
    setPicked(now => (now === next ? undefined : now))
  }
  const box: ControlBox = {
    in: 'profile',
    options: own,
    defaults: isDefault ? {} : under,
    onChange: (next: SessionOptions) => void pick(publish === undefined ? next : { ...next, publish }),
    busy,
  }
  return (
    <PanelGroup
      bare
      title={
        <HashLink id={profile.id} ref={headingRef}>
          {profile.name}
        </HashLink>
      }
      {...(!isDefault && {
        action: (
          <Button size="sm" variant="secondary" className="hover:text-danger" aria-label={`Remove ${profile.name}`} onClick={() => setRemoving(true)}>
            Remove
          </Button>
        ),
      })}
    >
      <SetupRows className="bg-card" saves={saves}>
        {!isDefault && <NameRow name={profile.name} onSave={name => saves.confirm(onSave({ id: profile.id, name }))} />}
        <ComposerControls at="agent" box={box} />
        <ComposerControls at="setup" box={box} />
        <AutoMenu publish={autoPickIn(publish ?? publishUnder, levels)} levels={levels} onPublish={publish => publish !== 'folder' && void pick({ ...options, publish })} />
        <ComposerControls at="context" box={box} />
      </SetupRows>
      {saving.error !== null && (
        <p role="alert" className="mt-2 text-xs text-danger">
          <CodeWords text={saving.error} />
        </p>
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Remove ${profile.name}?`}
        body="Sessions that used it continue with the Default agent profile."
        confirmLabel="Remove"
        onConfirm={onRemove}
        onSuccess={onRemoved}
      />
    </PanelGroup>
  )
}

/** A new profile, under "New agent profile": its name first, ready to be typed. Saved, it stands among the others with all its rows. */
function NewProfile({ field, onSave, onCancel }: { field: Ref<HTMLInputElement>; onSave: (name: string) => Promise<ProfileSaved>; onCancel: () => void }) {
  return (
    <PanelGroup bare title="New agent profile">
      <SetupRows className="bg-card">
        <NameRow name="" field={field} onSave={onSave} onCancel={onCancel} />
      </SetupRows>
    </PanelGroup>
  )
}

/** The row of a profile's name: typed, and saved by Save or Enter; why it was refused stands under it. With `onCancel`, a new profile's, which has the keyboard as it opens. */
function NameRow({ name, field, onSave, onCancel }: { name: string; field?: Ref<HTMLInputElement>; onSave: (name: string) => Promise<ProfileSaved>; onCancel?: () => void }) {
  const [typed, setTyped] = useState<string | undefined>()
  const saving = useAction()
  const refusal = useId()
  const value = typed ?? name
  const changed = onCancel !== undefined || value.trim() !== name
  const save = async () => {
    const done = await saving.run(() => onSave(value))
    if (done.ok) setTyped(undefined)
  }
  return (
    <SetupRow
      icon={<Tag aria-hidden />}
      label="Name"
      {...(saving.error !== null
        ? {
            note: (
              <span id={refusal} role="alert" className="text-danger">
                <CodeWords text={saving.error} />
              </span>
            ),
          }
        : {})}
    >
      <form
        noValidate
        onSubmit={event => {
          event.preventDefault()
          if (changed && !saving.busy) void save()
        }}
        className="flex min-w-0 items-center gap-2 max-md:w-full"
      >
        <Input
          ref={field}
          aria-label="Name"
          autoFocus={onCancel !== undefined}
          value={value}
          readOnly={saving.busy}
          placeholder="Social media"
          className="w-60 max-md:h-11 max-md:w-auto max-md:flex-1"
          aria-invalid={saving.error !== null}
          {...(saving.error !== null ? { 'aria-describedby': refusal } : {})}
          onChange={event => {
            setTyped(event.target.value)
            saving.reset()
          }}
        />
        {onCancel && (
          <Button type="button" variant="secondary" className="max-md:h-11" disabled={saving.busy} onClick={onCancel}>
            Cancel
          </Button>
        )}
        {/* With nothing to save, it keeps the focus it was pressed with: a disabled press would drop it to the page. */}
        <Button type="submit" aria-disabled={!changed || undefined} loading={saving.busy} className={cn('min-w-16 max-md:h-11', !changed && 'opacity-50')}>
          {saving.busy ? 'Saving…' : 'Save'}
        </Button>
      </form>
    </SetupRow>
  )
}
