import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react'
import { Ellipsis, Loader2, Plus } from 'lucide-react'
import {
  AutoMenu,
  Button,
  ComposerControls,
  ConfirmDialog,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  Panel,
  PanelRow,
  PanelShape,
  SetupRows,
  Slot,
  autoPickIn,
  autoSaid,
  holdEntry,
  useAutoLevels,
  useControlsSaid,
  useIsMobile,
  useModuleHost,
  type ControlBox,
  type ModuleHost,
  type UiSettingsProps,
} from '@openagt/ui/module'
import { DEFAULT_PROFILE, type RunOptions } from '@openagt/hooks'
import { PROFILES_SETTINGS, removeProfile, saveProfile, useProfiles, type Profile, type ProfileOptions } from './calls.js'

// Settings › Agent profiles (#2394): a profile is a name and a saved set of run options, made once and used
// in any project or none. One row per profile, Default first, each edited in a dialog over the
// page: its name, and its run options as the message box's controls draw them, every module's
// (`composer.control`, `in: 'profile'`), so a profile can set whatever a module lets a run pick, and
// "When it finishes", the shell's own row there. Default is what every session starts with, and the
// one place that sets it (#3072); another profile has Default's for what it leaves as it is. The
// profiles are kept with the person, through the store; a
// computer without what a profile names runs it without that.

/** Settings › Agent profiles (his ask, 11-28: Profiles and Permissions belong in Settings). `item`: the profile whose editor is open, by its id, as "Edit default choice" opens Default's. */
export function ProfilesSettings({ item }: UiSettingsProps) {
  const host = useModuleHost()
  const { profiles, state, failing, reload } = useProfiles(host)
  const [adding, setAdding] = useState(false)
  const newProfile = useRef<HTMLButtonElement>(null)
  // The profile just removed: once the list is read without it, its Remove press is gone with its card, and the focus goes to "New profile".
  const removed = useRef<string | undefined>(undefined)
  // The profile just made: once the list is read with it, the focus goes to its row's Edit (on a phone its menu).
  const made = useRef<string | undefined>(undefined)
  const madeEdit = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (made.current !== undefined && madeEdit.current) {
      made.current = undefined
      madeEdit.current.focus()
    }
    if (removed.current === undefined || profiles?.some(profile => profile.id === removed.current)) return
    removed.current = undefined
    newProfile.current?.focus()
  }, [profiles])
  const defaults = profiles?.find(profile => profile.id === DEFAULT_PROFILE)?.options ?? {}
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-4 max-md:flex-col">
        <p className="flex-1 text-sm text-muted-foreground">An agent profile is what a session starts with: its coding agent and model, its accounts, its skills, its repos. Every session is on Default unless you pick another from the button under the message box. A profile works in any project, or in none.</p>
        <Button ref={newProfile} disabled={!profiles || adding} onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden />
          New profile
        </Button>
      </div>
      <Slot of={{ state, value: profiles, failing }} shape={<PanelShape />}>
        {profiles =>
          profiles && (
            <Panel aria-label="Agent profiles">
              {profiles.map(profile => (
                <ProfileRow key={profile.id} host={host} profile={profile} defaults={defaults} addressed={profile.id === item} onChanged={reload} onRemoved={() => void (removed.current = profile.id)} {...(profile.id === made.current ? { editRef: madeEdit } : {})} />
              ))}
            </Panel>
          )
        }
      </Slot>
      {/* Over the page, so it opens at the press even while the list's shape still holds. */}
      {adding && profiles && <ProfileEditor host={host} defaults={defaults} onDone={async saved => (setAdding(false), saved ? ((made.current = saved), reload()) : undefined)} />}
    </div>
  )
}

/** The box the message box's controls are drawn for in a profile's editor: its options, over Default's (none in Default's own), but how far its work goes, which is the shell's row. */
function boxOf(options: ProfileOptions, defaults: ProfileOptions, isDefault: boolean, onChange: (options: RunOptions) => void, busy: boolean): ControlBox {
  const { publish: _publish, ...own } = options
  const { publish: _under, ...under } = defaults
  return { in: 'profile', options: own, defaults: isDefault ? {} : under, onChange, busy }
}

/**
 * What the message box's controls say of a profile's options in its editor, each in a few words:
 * the controls are drawn for it unseen, in a menu that never opens, and what they say is handed on.
 */
function OptionsSaid({ box, onSaid }: { box: ControlBox; onSaid: (key: string, said: { words: string } | undefined) => void }) {
  return (
    <DropdownMenu open={false}>
      <DropdownMenuContent keepMounted>
        <ComposerControls at="setup" box={box} onSaid={onSaid} />
        <ComposerControls at="agent" box={box} onSaid={onSaid} />
        <ComposerControls at="context" box={box} onSaid={onSaid} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * One profile, a row of the page's panel: its name (Default says it is used unless another is
 * picked), under it what its runs get, as the message box's controls say it. Edit and Remove stand
 * at its right; on a phone the row's one press is a menu of them. `addressed`: the page's address
 * names it, so its editor is open. `onRemoved` is told before the list is read again without it.
 */
function ProfileRow({ host, profile, defaults, addressed, onChanged, onRemoved, editRef }: { host: ModuleHost; profile: Profile; defaults: ProfileOptions; addressed: boolean; onChanged: () => Promise<void>; onRemoved: () => void; editRef?: Ref<HTMLButtonElement> }) {
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const phone = useIsMobile()
  const isDefault = profile.id === DEFAULT_PROFILE
  const { said, onSaid } = useControlsSaid(JSON.stringify([profile.options, defaults]))
  const levels = useAutoLevels()
  const facts = [...Object.values(said).map(one => one.words), autoSaid(autoPickIn(profile.options.publish ?? defaults.publish, levels), levels)]
  // Closed, the address names it no more, so a reload does not open it again.
  const closed = () => {
    setEditing(false)
    if (addressed) host.openSettings(PROFILES_SETTINGS)
  }
  return (
    <>
      <OptionsSaid box={boxOf(profile.options, defaults, isDefault, () => {}, true)} onSaid={onSaid} />
      <PanelRow
        title={
          <>
            {profile.name}
            {isDefault && <span className="font-normal text-muted-foreground"> used unless you pick another</span>}
          </>
        }
        {...(facts.length > 0 ? { titleHint: facts.join(' · '), meta: facts } : {})}
        actions={
          phone ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button ref={editRef} variant="ghost" size="icon-sm" aria-label={`More for ${profile.name}`} className="-mr-1.5" />}>
                <Ellipsis className="size-4" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setEditing(true)}>Edit</DropdownMenuItem>
                {!isDefault && <DropdownMenuItem onClick={() => setRemoving(true)}>Remove</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <>
              <Button ref={editRef} size="sm" variant="secondary" aria-label={`Edit ${profile.name}`} onClick={() => setEditing(true)}>
                Edit
              </Button>
              {/* Unpainted at the row's end: pulled out by its own padding, its word ends on the inset. */}
              {!isDefault && (
                <Button size="sm" variant="ghost" className="-mr-2 hover:text-danger" aria-label={`Remove ${profile.name}`} onClick={() => setRemoving(true)}>
                  Remove
                </Button>
              )}
            </>
          )
        }
      />
      {!isDefault && (
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={`Remove ${profile.name}?`}
          body="Sessions that ran on it keep their records. Nothing is removed from any account."
          confirmLabel="Remove"
          onConfirm={async () => {
            const done = await removeProfile(host, profile.id)
            if (!done.ok) throw new Error(done.error)
          }}
          onSuccess={() => {
            onRemoved()
            void onChanged()
          }}
        />
      )}
      {(editing || addressed) && <ProfileEditor host={host} profile={profile} defaults={defaults} onDone={async saved => (closed(), saved ? onChanged() : undefined)} />}
    </>
  )
}

/** What the editor holds: the profile as it stands, or a new one. */
interface Draft {
  id?: string
  name: string
  options: ProfileOptions
}

/**
 * A profile edited, or a new one, in a dialog over the page: its name, then its run options, the
 * rows of the menu under the message box. Save, or Enter in the name, writes it, and Cancel,
 * Esc, the ✕, Back or a reload ask first once something is changed. A click beside it closes
 * nothing: much is typed here.
 */
function ProfileEditor({ host, profile, defaults, onDone }: { host: ModuleHost; profile?: Profile; defaults: ProfileOptions; onDone: (savedId: string | undefined) => Promise<void> | void }) {
  // What is being typed is the editor's own from its first frame: the page reading the profiles again changes nothing in it.
  const [draft, setDraft] = useState<Draft>(() => ({ ...(profile ? { id: profile.id } : {}), name: profile?.name ?? '', options: profile?.options ?? {} }))
  const opened = useRef(draft).current
  const changed = draft.name !== opened.name || JSON.stringify(draft.options) !== JSON.stringify(opened.options)
  // Leaving what is changed asks first, and the step asked about waits here.
  const [leaving, setLeaving] = useState<(() => void) | undefined>()
  const release = useRef(() => {})
  useEffect(() => {
    if (!changed) return
    release.current = holdEntry(step => setLeaving(() => step))
    return release.current
  }, [changed])
  const close = () => (changed ? setLeaving(() => () => void onDone(undefined)) : void onDone(undefined))
  const nameField = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const formId = useId()
  const [nameMissing, setNameMissing] = useState(false)
  // The refusal said is the name's: the field is marked, and says it.
  const [nameRefused, setNameRefused] = useState(false)
  const isDefault = profile?.id === DEFAULT_PROFILE
  // How far the work goes is no module's: it stays as it is while a control changes the rest.
  const pick = (options: RunOptions) => setDraft(d => ({ ...d, options: { ...(options as ProfileOptions), ...(d.options.publish !== undefined ? { publish: d.options.publish } : {}) } }))
  const box = boxOf(draft.options, defaults, isDefault, pick, busy)
  const levels = useAutoLevels()
  const save = async () => {
    setBusy(true)
    setError(undefined)
    setNameRefused(false)
    try {
      const done = await saveProfile(host, { ...(draft.id !== undefined ? { id: draft.id } : {}), name: draft.name, options: draft.options })
      if (!done.ok) {
        setError(done.error)
        setNameRefused(done.field === 'name')
      } else {
        release.current()
        await onDone(done.id)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (draft.name.trim()) return void save()
    setNameMissing(true)
    nameField.current?.focus()
  }
  return (
    <Dialog
      open
      wide
      keepOnOutsidePress
      initialFocus={nameField}
      onOpenChange={open => {
        if (!open && !busy) close()
      }}
      title={profile ? `Editing ${profile.name}` : 'New profile'}
      footer={
        <div className="space-y-2">
          {error !== undefined && (
            <p id="profile-refused" role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form={formId} loading={busy}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
          <ConfirmDialog
            open={leaving !== undefined}
            onOpenChange={open => !open && setLeaving(undefined)}
            title={profile ? `Discard your changes to ${profile.name}?` : 'Discard the new profile?'}
            body="What you typed and picked here is not saved."
            confirmLabel="Discard"
            onSuccess={() => {
              release.current()
              leaving?.()
            }}
          />
        </div>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-6 pb-1">
        {/* The default's name is the title's and stays: no field for it, the reason under the title. */}
        {isDefault ? (
          <p className="text-sm text-muted-foreground">What every session starts with, unless you pick something else for it, or another profile.</p>
        ) : (
          <div className="space-y-1.5 md:max-w-sm">
            <Label htmlFor="profile-name">Name</Label>
            <Input
              id="profile-name"
              ref={nameField}
              value={draft.name}
              readOnly={busy}
              placeholder="Social media"
              // On a phone a finger's 44, as the foot's presses.
              className="max-md:h-11"
              aria-invalid={nameMissing || nameRefused}
              {...(nameMissing ? { 'aria-describedby': 'profile-name-missing' } : nameRefused ? { 'aria-describedby': 'profile-refused' } : {})}
              onChange={event => {
                setNameMissing(false)
                setNameRefused(false)
                setDraft(d => ({ ...d, name: event.target.value }))
              }}
            />
            {nameMissing && (
              <p id="profile-name-missing" className="text-xs text-danger">
                Give the profile a name.
              </p>
            )}
          </div>
        )}
        {/* Its run options as a form's rows (his pick A of three, 2026-11-26): the coding agent and its accounts, then the gear's lines, each its pick at the right. */}
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Its sessions</p>
          {!isDefault && <p className="text-sm text-muted-foreground">What you leave as it is follows Default.</p>}
          <SetupRows>
            <ComposerControls at="agent" box={box} />
            <ComposerControls at="setup" box={box} />
            <AutoMenu publish={autoPickIn(draft.options.publish ?? defaults.publish, levels)} levels={levels} onPublish={publish => setDraft(d => ({ ...d, options: { ...d.options, publish } }))} />
            <ComposerControls at="context" box={box} />
          </SetupRows>
        </div>
      </form>
    </Dialog>
  )
}
