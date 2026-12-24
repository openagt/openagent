import { useEffect } from 'react'
import { ExternalLink, IdCard, Settings2, SlidersHorizontal } from 'lucide-react'
import { MENU_ITEM_CLASS, MenuTick, ProjectMark, cn, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuLinkItem, DropdownMenuSeparator, SetupLine, SetupSaid, useBoxMenu, useModuleHost, type UiComposerControlProps } from '@openagt/ui/module'
import { DEFAULT_PROFILE, type RunOptions } from '@openagt/hooks'
import { PROFILES_SETTINGS, useProfiles } from './calls.js'

/**
 * The "Profile" line of the menu under the message box, the first of its session's setup
 * (`composer.control` at `setup`): which profile the session is on, by name. Its options are the
 * session's where the session picks none. In the launcher it picks the profile of the session about
 * to start, Default until then, and "Manage profiles…" opens Settings › Agent profiles; in a session
 * it says the profile the session's record names, and offers none; among a profile's rows it is not
 * drawn. Drawn once the profiles are read, so the name lands whole.
 */
export function ProfileControl(props: UiComposerControlProps) {
  if (props.in === 'profile') return null
  return props.in === 'session' ? <SessionProfile {...props} /> : <PickedProfile {...props} />
}

/** Says `name` for the gear's hover while it is drawn, and nothing once it goes. */
function Said({ say, name }: Pick<UiComposerControlProps, 'say'> & { name: string | undefined }) {
  useEffect(() => say(name === undefined ? undefined : { words: `Profile ${name}` }), [say, name])
  return null
}

/** The run options on the profile `id`; Default's name none. */
function withProfile(options: RunOptions, id: string): RunOptions {
  const { profiles: _was, ...rest } = options
  return id === DEFAULT_PROFILE ? rest : { ...rest, profiles: { profile: id } }
}

function PickedProfile({ options, onChange, say, busy }: UiComposerControlProps) {
  const host = useModuleHost()
  const { profiles } = useProfiles(host)
  const on = profiles && (profiles.find(profile => profile.id === options.profiles?.profile) ?? profiles[0])
  return (
    <>
      <Said say={say} name={on?.name} />
      {profiles && on && (
        <SetupLine icon={<IdCard aria-hidden />} label="Profile" value={<span className="truncate">{on.name}</span>} disabled={busy} className="min-w-[14rem]">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Profile for this session</DropdownMenuLabel>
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
            Manage profiles…
          </DropdownMenuLinkItem>
        </SetupLine>
      )}
    </>
  )
}

/**
 * A session's "Profile" line, in the launcher's place, said and not offered: the profile the session
 * is on, as its record says, Default where it names none; the id itself for one this computer does
 * not have.
 */
function SessionProfile({ options, say }: UiComposerControlProps) {
  const host = useModuleHost()
  const { profiles } = useProfiles(host)
  const id = options.profiles?.profile ?? DEFAULT_PROFILE
  const name = profiles ? (profiles.find(profile => profile.id === id)?.name ?? id) : undefined
  return (
    <>
      <Said say={say} name={name} />
      {name !== undefined && <SetupSaid icon={<IdCard aria-hidden />} label="Profile" value={<span className="truncate">{name}</span>} tip={`This session is on the profile ${name}: its accounts, and the project skills it gets`} />}
    </>
  )
}

/**
 * "Edit default choices", under the picks of the launcher's menu (`composer.control` at `foot`, #3072): what
 * is picked in the menu is for one session, and this is the way to what every session starts with,
 * Default in Settings › Agent profiles, at its heading there. In a tab of its own, so the message
 * being written and the picks made for its session stay as they are. A row drawn as the ones at the
 * foot of the projects beside it ("Add a project…"): a mark, then its words (#3107).
 */
export function EditDefaults() {
  const host = useModuleHost()
  const menu = useBoxMenu()
  return (
    <a
      href={`${host.settingsHref(PROFILES_SETTINGS)}#${DEFAULT_PROFILE}`}
      target="_blank"
      rel="noreferrer"
      onClick={menu.close}
      title="What every session starts with, in Settings › Agent profiles"
      className={cn(MENU_ITEM_CLASS, 'focus-ring m-1.5 gap-3 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground')}
    >
      <ProjectMark className="size-[1.375rem]">
        <SlidersHorizontal className="size-3.5" aria-hidden />
      </ProjectMark>
      <span>
        Edit default choices <span className="sr-only">(opens in a new tab)</span>
      </span>
      <ExternalLink className="ml-auto size-3.5 shrink-0 opacity-60" aria-hidden />
    </a>
  )
}
