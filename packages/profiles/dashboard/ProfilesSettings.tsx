import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { Plus, Tag } from 'lucide-react'
import {
  AutoMenu,
  Button,
  ComposerControls,
  ConfirmDialog,
  HashLink,
  Input,
  PanelGroup,
  PanelShape,
  SetupRow,
  SetupRows,
  Slot,
  autoPickIn,
  cn,
  useAction,
  useAutoLevels,
  useModuleHost,
  useOpenAgentDown,
  type ControlBox,
} from '@openagt/ui/module'
import { DEFAULT_PROFILE } from '@openagt/hooks'
import { removeProfile, saveProfile, useProfiles, type Profile, type ProfileChange, type ProfileOptions, type ProfileSaved } from './calls.js'

// Settings › Agent profiles (#2394): a profile is a name and a saved set of run options, made once and used
// in any project or none. Every profile stands open on the page, Default first (#3078), under a
// heading that is a link to it (`#default`): its name, and its run options as the message box's
// controls draw them, every module's (`composer.control`, `in: 'profile'`), so a profile can set
// whatever a module lets a run pick, and "When it finishes", the shell's own row there. A pick is
// saved at once, a name by its Save. Default is what every session starts with, and the one place
// that sets it (#3072); another profile has Default's for what it leaves as it is. The profiles are
// kept with the person, through the store; a computer without what a profile names runs it without that.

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

/** Settings › Agent profiles (his ask, 11-28: Profiles and Permissions belong in Settings). */
export function ProfilesSettings() {
  const host = useModuleHost()
  const { profiles, state, failing, reload } = useProfiles(host)
  const inTurn = useInTurn()
  const [adding, setAdding] = useState(false)
  const newProfile = useRef<HTMLButtonElement>(null)
  const newName = useRef<HTMLInputElement>(null)
  // The profile just removed: once the list is read without it, its Remove press is gone with it, and the focus goes to "New profile".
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
  const save = async (change: ProfileChange): Promise<ProfileSaved> => {
    const done = await inTurn(() => saveProfile(host, change))
    if (done.ok) await reload()
    return done
  }
  return (
    <div className="space-y-8">
      <div className="flex items-start gap-4 max-md:flex-col">
        <p className="flex-1 text-sm text-muted-foreground">An agent profile is what a session starts with: its coding agent and model, its accounts, its skills, its repos. Every session is on Default unless you pick another from the button under the message box. Another profile follows Default for what you leave as it is. A profile works in any project, or in none.</p>
        <Button
          ref={newProfile}
          disabled={!profiles}
          onClick={() => {
            setAdding(true)
            // Pressed again, it goes back to the name being typed.
            newName.current?.focus()
          }}
        >
          <Plus className="size-4" aria-hidden />
          New profile
        </Button>
      </div>
      <Slot of={{ state, value: profiles, failing }} shape={<PanelShape rows={8} lines={1} />}>
        {profiles =>
          profiles && (
            <div className="space-y-8">
              {profiles.map(profile => (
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
              ))}
            </div>
          )
        }
      </Slot>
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
    </div>
  )
}

/** The box the message box's controls are drawn for among a profile's rows: its options, over Default's (none in Default's own), but how far its work goes, which is the shell's row. */
function boxOf(options: ProfileOptions, defaults: ProfileOptions, isDefault: boolean, onChange: (options: ProfileOptions) => void, busy: boolean): ControlBox {
  const { publish, ...own } = options
  const { publish: _under, ...under } = defaults
  return { in: 'profile', options: own, defaults: isDefault ? {} : under, onChange: next => onChange({ ...(next as ProfileOptions), ...(publish !== undefined ? { publish } : {}) }), busy }
}

/**
 * One profile, open on the page: its heading, a link to it, with Remove at its right, over its rows:
 * its name, then its run options, the coding agent and its accounts first. A pick shows at once and
 * is saved behind it; one that could not be saved goes back to what is saved, and why is said under
 * the rows. Default's name stays, and Default is never removed.
 */
function ProfileSection({ profile, defaults, onSave, onRemove, onRemoved, headingRef }: { profile: Profile; defaults: ProfileOptions; onSave: (change: ProfileChange) => Promise<ProfileSaved>; onRemove: () => Promise<void>; onRemoved: () => void; headingRef?: Ref<HTMLAnchorElement> }) {
  const [removing, setRemoving] = useState(false)
  // The options as last picked, until they are saved and read back.
  const [picked, setPicked] = useState<ProfileOptions | undefined>()
  const saving = useAction()
  const busy = useOpenAgentDown()
  const levels = useAutoLevels()
  const isDefault = profile.id === DEFAULT_PROFILE
  const options = picked ?? profile.options
  const pick = async (next: ProfileOptions) => {
    setPicked(next)
    await saving.run(() => onSave({ id: profile.id, options: next }), 'Could not save the pick.')
    setPicked(now => (now === next ? undefined : now))
  }
  const box = boxOf(options, defaults, isDefault, next => void pick(next), busy)
  return (
    <PanelGroup
      bare
      title={
        <HashLink id={profile.id} ref={headingRef}>
          {profile.name}
        </HashLink>
      }
      {...(isDefault
        ? { badge: <span className="font-normal text-muted-foreground">used unless you pick another</span> }
        : {
            action: (
              <Button size="sm" variant="ghost" className="-mr-2 hover:text-danger" aria-label={`Remove ${profile.name}`} onClick={() => setRemoving(true)}>
                Remove
              </Button>
            ),
          })}
    >
      <SetupRows className="bg-card">
        {!isDefault && <NameRow name={profile.name} onSave={name => onSave({ id: profile.id, name })} />}
        <ComposerControls at="agent" box={box} />
        <ComposerControls at="setup" box={box} />
        <AutoMenu publish={autoPickIn(options.publish ?? defaults.publish, levels)} levels={levels} onPublish={publish => void pick({ ...options, publish })} />
        <ComposerControls at="context" box={box} />
      </SetupRows>
      {saving.error !== null && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {saving.error}
        </p>
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Remove ${profile.name}?`}
        body="Sessions that ran on it keep their records. Nothing is removed from any account."
        confirmLabel="Remove"
        onConfirm={onRemove}
        onSuccess={onRemoved}
      />
    </PanelGroup>
  )
}

/** A new profile, at the page's end: its name first, ready to be typed. Saved, it stands among the others with all its rows. */
function NewProfile({ field, onSave, onCancel }: { field: Ref<HTMLInputElement>; onSave: (name: string) => Promise<ProfileSaved>; onCancel: () => void }) {
  return (
    <PanelGroup bare title="New profile">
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
                {saving.error}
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
          <Button type="button" variant="ghost" className="max-md:h-11" disabled={saving.busy} onClick={onCancel}>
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
