import { useEffect } from 'react'
import { ExternalLink, IdCard, Settings2 } from 'lucide-react'
import { MenuTick, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuLinkItem, DropdownMenuSeparator, isPlainClick, useModuleHost } from '@openagt/ui/module'
import { SetupLine, SetupLoading, SetupSaid, useBoxMenu, usePickClass, type UiComposerControlProps } from '@openagt/sessions-ui/parts'
import { DEFAULT_PROFILE } from '@openagt/sessions/browser'
import type { RunOptions } from '@openagt/sessions'
import { PROFILES_SETTINGS, useProfiles } from './calls.js'

/**
 * The "Agent profile" line of the menu under the message box, on the band at its head
 * (`composer.control` at `head`): which profile the session is on, by name. Its options are the
 * session's where the session picks none. In the launcher it picks the profile of the session about
 * to start, Default until then, "Manage agent profiles…" opens Settings › Agent profiles, and "Edit default choices" stands after the pick; in a session
 * it says the profile the session's record names, and offers none; among a profile's rows it is not
 * drawn. Until the profiles are read it says it is loading, so the name lands whole.
 */
export function ProfileControl(props: UiComposerControlProps) {
  if (props.in === 'profile') return null
  return props.in === 'session' ? <SessionProfile {...props} /> : <PickedProfile {...props} />
}

/** Says `name` for the gear's hover while it is drawn, and nothing once it goes. */
function Said({ say, name }: Pick<UiComposerControlProps, 'say'> & { name: string | undefined }) {
  useEffect(() => say(name === undefined ? undefined : { words: `Agent profile ${name}` }), [say, name])
  return null
}

/** The run options on the profile `id`; Default's name none. */
function withProfile(options: RunOptions, id: string): RunOptions {
  const { profiles: _was, ...rest } = options
  return id === DEFAULT_PROFILE ? rest : { ...rest, profiles: { profile: id } }
}

function PickedProfile({ options, onChange, say, busy }: UiComposerControlProps) {
  const host = useModuleHost()
  const { profiles, failing } = useProfiles(host)
  const on = profiles && (profiles.find(profile => profile.id === options.profiles?.profile) ?? profiles[0])
  return (
    <>
      <Said say={say} name={on?.name} />
      {!profiles && !failing && <SetupLoading icon={<IdCard aria-hidden />} label="Agent profile" />}
      {profiles && on && (
        <SetupLine icon={<IdCard aria-hidden />} label="Agent profile" value={<span className="truncate">{on.name}</span>} trail={<EditDefaults />} disabled={busy} className="min-w-[14rem]">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Agent profile for this session</DropdownMenuLabel>
            {profiles.map(profile => (
              <DropdownMenuItem key={profile.id} onClick={() => onChange(withProfile(options, profile.id))}>
                <span className="flex-1 truncate">{profile.name}</span>
                <MenuTick on={profile.id === on.id} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuLinkItem href={host.settingsHref(PROFILES_SETTINGS)} onGo={() => host.openSettings(PROFILES_SETTINGS)}>
            <Settings2 className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
            Manage agent profiles…
          </DropdownMenuLinkItem>
        </SetupLine>
      )}
    </>
  )
}

/**
 * A session's "Agent profile" line, in the launcher's place, said and not offered: the profile the session
 * is on, as its record says, Default where it names none; the id itself for one this computer does
 * not have.
 */
function SessionProfile({ options, say }: UiComposerControlProps) {
  const host = useModuleHost()
  const { profiles, failing } = useProfiles(host)
  const id = options.profiles?.profile ?? DEFAULT_PROFILE
  const name = profiles ? (profiles.find(profile => profile.id === id)?.name ?? id) : undefined
  return (
    <>
      <Said say={say} name={name} />
      {!profiles && !failing && <SetupLoading icon={<IdCard aria-hidden />} label="Agent profile" />}
      {name !== undefined && <SetupSaid icon={<IdCard aria-hidden />} label="Agent profile" value={<span className="truncate">{name}</span>} tip={`This session is on the agent profile ${name}: its accounts, and the project skills it gets`} />}
    </>
  )
}

/**
 * "Edit default choices", right after the launcher's pick of the agent profile (Rom's pick B,
 * #3108): what is picked in the menu is for one session, and this is the way to what every session
 * starts with, Default in Settings › Agent profiles, at its heading there (#3072). In a tab of its
 * own, so the message being written and the picks made for its session stay as they are. A plain click goes to that tab, and shuts
 * the menu; a Ctrl+click (⌘ on a Mac) opens it behind the page, whose menu stays open (#3112).
 */
export function EditDefaults() {
  const host = useModuleHost()
  const menu = useBoxMenu()
  const pick = usePickClass()
  return (
    <a href={`${host.settingsHref(PROFILES_SETTINGS)}#${DEFAULT_PROFILE}`} target="_blank" rel="noreferrer" onClick={event => isPlainClick(event) && menu.close()} title="What every session starts with, in Settings › Agent profiles" className={pick}>
      <span className="whitespace-nowrap">
        Edit default choices <span className="sr-only">(opens in a new tab)</span>
      </span>
      <ExternalLink className="size-3.5 shrink-0" aria-hidden />
    </a>
  )
}
