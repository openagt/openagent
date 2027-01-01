import { Fragment, useEffect } from 'react'
import { Check, GraduationCap, Settings2 } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  PLUGINS_SETTINGS,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  pluginsAgain,
  useModuleHost,
  usePolled,
  type ModuleHost,
} from '@openagt/ui/module'
import { SetupChip, SetupLine, SetupLoading, SetupRow, type UiComposerControlProps } from '@openagt/sessions/parts'
import { inWords } from './in-words.js'
import type { SessionOptions } from '@openagt/sessions'
import type { SkillsOptions } from '@openagt/sessions'
import { readSkillChoices, SKILLS_SETTINGS, type SkillChoices } from './calls.js'

// The "Skills" row of the menu under the message box (`composer.control` at `setup`), after the
// profile's: what a session gets. In the launcher each plugin is a chip of its own, one press on or off, and the list's press beside them counts the other skills on ("+3 more"). The plugins on in the project that give its sessions something, each
// ticked, tickable off: the session goes without it, so it gets none of its skills nor its steps; then
// the skills installed on the computer, each ticked as it is on, tickable on and off (#2847); then
// the project's own skills, all, none or each; all as the profile in force has them until a pick
// here, an installed skill the profile names none of as its project has it. Then the project's
// plugins and the skills in Settings. The picks are the session's options (`plugins.without`,
// `skills.installed`, `skills.project`), which its record keeps, so a resume applies them again. In
// the launcher they are the next session's alone: the session after starts from its profile's again. In a
// session they are said as its record keeps them, the skills by name (Rom, #2853: "`9` isn't
// helpful"); in a profile's editor they are the profile's own.
// A session with no project, and a profile, which is for any project, name no skill of a project.

/** Which of the project's own skills a session gets: every one when absent. */
type ProjectPick = NonNullable<SessionOptions['skills']>['project']

/** Which of the installed skills a session gets or goes without, by name, over each one's default. */
type InstalledPick = SkillsOptions['installed']

/** What a session's picks are, over what they start from. */
interface Picks {
  without: readonly string[]
  project: ProjectPick | undefined
  installed: InstalledPick
}

/** What holds where nothing is picked: a session's profile's, Default's in a profile's editor. */
type Under = Partial<Picks>

/** The skills a session gets of its modules': those of the modules with no switch, then those of each plugin it does not go without. */
export function sessionSkills(choices: Pick<SkillChoices, 'always' | 'plugins'>, without: readonly string[]): string[] {
  return [...choices.always, ...choices.plugins.filter(plugin => !without.includes(plugin.name)).flatMap(plugin => plugin.skills)]
}

/** The project's skills a session gets, among the ones it holds. */
function projectKept(held: readonly string[], project: ProjectPick | undefined): string[] {
  return project === undefined || project === 'all' ? [...held] : project === 'none' ? [] : held.filter(name => project.includes(name))
}

/** The installed skills a session gets: each its pick names on, each it does not name that is on by default. */
export function installedKept(installed: SkillChoices['installed'], pick: InstalledPick): string[] {
  return installed.filter(skill => pick?.[skill.name] ?? skill.on).map(skill => skill.name)
}

/** The skills a session gets, by name: its modules', the installed ones, then the project's; a project skill of the same name takes the place of a module's or an installed one's, so the session has it once. */
function skillNames(choices: SkillChoices, picks: Picks): string[] {
  return [...new Set([...sessionSkills(choices, picks.without), ...installedKept(choices.installed, picks.installed), ...projectKept(choices.project, picks.project)])]
}

/** What a profile says of the project's own skills, in a few words. */
function projectSaid(project: ProjectPick | undefined): string {
  return project === undefined || project === 'all' ? 'every project skill' : project === 'none' ? 'no project skill' : `the project skills ${inWords(project)}`
}

/** What a session's picks say, in a few words for a hover: the plugins it goes without, the installed skills it gets, and which project skills. */
export function skillPicksSaid(picks: Picks, choices: Pick<SkillChoices, 'plugins' | 'installed'>): string {
  const installed = installedKept(choices.installed, picks.installed)
  // Said only where skills are installed: a computer with none has nothing to say of them.
  const installedSaid = installed.length > 0 ? `, the installed ${installed.length === 1 ? 'skill' : 'skills'} ${inWords(installed)}` : choices.installed.length > 0 ? ', no installed skill' : ''
  return `the skills of every enabled plugin${picks.without.length > 0 ? ` except ${inWords(labelsOf(picks.without, choices.plugins))}` : ''}${installedSaid}, and ${projectSaid(picks.project)}`
}

/** The plugins named as a person reads them; one that is not among `plugins` (off there now) by its module's name. */
function labelsOf(names: readonly string[], plugins: SkillChoices['plugins']): string[] {
  return names.map(name => plugins.find(plugin => plugin.name === name)?.label ?? name)
}

/** How often the choices are read again, besides at once when a plugin is switched in Settings. */
const CHOICES_MS = 30_000

/** What the line picks from, kept for the next visit once read from the session’s source. */
function useSkillChoices(host: ModuleHost, projectId: string | undefined, every: boolean): { read: SkillChoices | undefined; failing: boolean } {
  const key = `skill-choices-v3:${projectId ?? ''}:${every}`
  const { value, failing } = usePolled<SkillChoices | undefined>(() => readSkillChoices(host, projectId, every ? { every } : {}), undefined, CHOICES_MS, [key], { remember: key, stored: true }, pluginsAgain)
  return { read: value, failing }
}

/** The Skills line, in whichever box it is drawn. */
export function SkillsControl(props: UiComposerControlProps) {
  const host = useModuleHost()
  const editor = props.in === 'profile'
  const { read, failing } = useSkillChoices(host, editor ? undefined : props.projectId, editor)
  // Over its profile's in the launcher and in a session, over Default's in a profile's editor: loading until those are read.
  const choices = props.defaults && read
  const under: Under = { ...(props.defaults?.plugins?.without !== undefined ? { without: props.defaults.plugins.without } : {}), project: props.defaults?.skills?.project, installed: props.defaults?.skills?.installed }
  const picks: Picks = { without: props.options.plugins?.without ?? under.without ?? [], project: props.options.skills?.project ?? under.project, installed: props.options.skills?.installed ?? under.installed }
  // A session with no project got none of a project's.
  const got: Picks = props.in === 'session' && props.projectId === undefined ? { ...picks, project: 'none' } : picks
  const names = choices ? skillNames(choices, got) : undefined
  const words = names === undefined ? undefined : editor ? profileWords(picks, choices?.plugins ?? []) : `${names.length} skill${names.length === 1 ? '' : 's'}`
  const { say } = props
  useEffect(() => say(words === undefined ? undefined : { words }), [say, words])
  if (!choices || names === undefined) return !read && failing ? null : <SetupLoading icon={<GraduationCap aria-hidden />} label="Skills" />
  if (props.in === 'session') return <SessionSkills names={names} tip={`This session got ${skillPicksSaid(got, choices)}`} />
  return <SkillsMenu {...props} choices={choices} picks={picks} under={under} />
}

/** How many of a session's skills its row names in view: past it, the first ones, the rest behind "+N more" (Rom's rule for the menu's rows, #2797). */
export const SKILLS_IN_VIEW = 10

/**
 * A session's Skills row: the skills it got, by name, said and not offered, as `SetupSaid` says a
 * row; its hover, or the keyboard's stop on it, says where they come from. Past
 * {@link SKILLS_IN_VIEW}, the rest open from "+N more".
 */
function SessionSkills({ names, tip }: { names: readonly string[]; tip: string }) {
  const shown = names.slice(0, SKILLS_IN_VIEW)
  const rest = names.slice(SKILLS_IN_VIEW)
  // Its label by the first line of names, which wrap between names, never inside one.
  return (
    <SetupRow icon={<GraduationCap aria-hidden />} label="Skills" className="items-baseline">
      <Tooltip>
        <TooltipTrigger render={<span tabIndex={0} className="focus-ring min-w-0 rounded-sm text-sm" />}>
          {shown.length === 0
            ? 'None'
            : shown.map((name, i) => (
                <Fragment key={name}>
                  {i > 0 && ' '}
                  <span className="whitespace-nowrap">{i < shown.length - 1 ? `${name},` : name}</span>
                </Fragment>
              ))}
          <span className="sr-only">{`. ${tip}`}</span>
        </TooltipTrigger>
        <TooltipContent className="max-w-[22rem]">{tip}</TooltipContent>
      </Tooltip>
      {rest.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger type="button" aria-label={`${rest.length} more skills`} className="focus-ring inline-flex h-6 items-center rounded-full border border-border px-3 text-xs text-muted-foreground transition-colors hover:text-foreground data-[popup-open]:text-foreground max-md:h-9">
            {`+${rest.length} more`}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {rest.map(name => (
              <DropdownMenuItem key={name}>
                <span className="truncate">{name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </SetupRow>
  )
}

/** What a profile's picks say on its row and in its editor: the installed skills it turns on or off by name, the rest following their defaults. */
function profileWords(picks: Picks, plugins: SkillChoices['plugins']): string {
  const project = projectSaid(picks.project)
  const installed = Object.entries(picks.installed ?? {}).map(([name, on]) => `${name} ${on ? 'on' : 'off'}`)
  return [...(picks.without.length > 0 ? [`Without ${inWords(labelsOf(picks.without, plugins))}`] : []), ...(installed.length > 0 ? [`Installed ${installed.join(', ')}`] : []), `${project.charAt(0).toUpperCase()}${project.slice(1)}`].join(' · ')
}

/**
 * The line's list: the plugins, the installed skills, the project's skills, then the plugins in
 * Settings and Settings › Skills. A pick is written whole where it says something the session would not
 * get otherwise: what it starts from (the profile's) is no pick.
 */
function SkillsMenu({ in: where, projectId, options, onChange, busy, choices, picks, under }: UiComposerControlProps & { choices: SkillChoices; picks: Picks; under: Under }) {
  const host = useModuleHost()
  const editor = where === 'profile'
  const held = choices.project
  const kept = projectKept(held, picks.project)
  const withPlugins = (without: string[]): SessionOptions => {
    const { plugins: _was, ...rest } = options
    return without.length === 0 && under.without === undefined ? rest : { ...rest, plugins: { ...options.plugins, without } }
  }
  // The skills slice with `field` set, or left out where it says nothing the session would not get otherwise.
  const withSkills = <K extends keyof SkillsOptions>(field: K, value: SkillsOptions[K] | undefined): SessionOptions => {
    const { skills: was, ...rest } = options
    const { [field]: _field, ...others } = was ?? {}
    const skills: SkillsOptions = value === undefined ? others : { ...others, [field]: value }
    return Object.keys(skills).length > 0 ? { ...rest, skills } : rest
  }
  const withProject = (project: ProjectPick | undefined): SessionOptions => {
    // Every one is what a session gets unless its profile names its own.
    const all = project === undefined || project === 'all'
    return withSkills('project', all && (under.project === undefined || under.project === 'all') ? undefined : all ? 'all' : project)
  }
  const installedOn = (name: string, pick: InstalledPick): boolean => pick?.[name] ?? choices.installed.find(skill => skill.name === name)?.on ?? false
  const keptInstalled = installedKept(choices.installed, picks.installed)
  // Written whole, every installed skill named, over the profile's: a pick that gives each what the profile does says nothing.
  const toggleInstalled = (name: string) => {
    const next = Object.fromEntries(choices.installed.map(skill => [skill.name, skill.name === name ? !installedOn(name, picks.installed) : installedOn(skill.name, picks.installed)]))
    const same = choices.installed.every(skill => next[skill.name] === installedOn(skill.name, under.installed))
    // In a profile's editor, only what differs from each one's default is the profile's own, where Default picks none.
    const own = editor && under.installed === undefined ? Object.fromEntries(Object.entries(next).filter(([skill, on]) => on !== installedOn(skill, undefined))) : next
    onChange(withSkills('installed', same || Object.keys(own).length === 0 ? undefined : own))
  }
  const togglePlugin = (name: string) => onChange(withPlugins(picks.without.includes(name) ? picks.without.filter(one => one !== name) : [...picks.without, name]))
  const toggleProject = (name: string) => {
    const next = kept.includes(name) ? kept.filter(one => one !== name) : held.filter(one => one === name || kept.includes(one))
    onChange(withProject(next.length === held.length ? 'all' : next.length === 0 ? 'none' : next))
  }
  const allPicked = picks.project === undefined || picks.project === 'all'
  // In the launcher's menu every plugin in view, a chip each; the list holds them too, with the project's skills.
  const chips =
    where === 'launcher'
      ? choices.plugins.map(plugin => (
          <SetupChip key={plugin.name} on={!picks.without.includes(plugin.name)} disabled={busy} onClick={() => togglePlugin(plugin.name)}>
            {plugin.label}
          </SetupChip>
        ))
      : undefined
  // Its press counts what the chips beside it do not show, as a session's row counts the rest of its names; in a profile's editor it says what the profile picked.
  const beside = sessionSkills(choices, picks.without)
  const more = skillNames(choices, picks).filter(name => !beside.includes(name)).length
  return (
    <SetupLine icon={<GraduationCap aria-hidden />} label="Skills" lead={chips} value={editor ? <span className="truncate">{profileWords(picks, choices.plugins)}</span> : more > 0 ? `+${more} more` : 'More'} disabled={busy} className="min-w-[16rem]">
      <DropdownMenuGroup>
        <DropdownMenuLabel>{editor ? 'Plugins for this agent profile' : 'Plugins for this session'}</DropdownMenuLabel>
        {choices.plugins.length === 0 ? (
          <DropdownMenuItem disabled>
            <span className="text-muted-foreground">None on</span>
          </DropdownMenuItem>
        ) : (
          choices.plugins.map(plugin => (
            <DropdownMenuCheckboxItem key={plugin.name} checked={!picks.without.includes(plugin.name)} onCheckedChange={() => togglePlugin(plugin.name)}>
              <span className="truncate">{plugin.label}</span>
            </DropdownMenuCheckboxItem>
          ))
        )}
      </DropdownMenuGroup>
      {choices.installed.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Installed skills</DropdownMenuLabel>
            {choices.installed.map(skill => (
              <DropdownMenuCheckboxItem key={skill.name} checked={keptInstalled.includes(skill.name)} onCheckedChange={() => toggleInstalled(skill.name)}>
                <span className="truncate">{skill.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuGroup>
        </>
      )}
      {(projectId !== undefined || editor) && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Project skills</DropdownMenuLabel>
            {!editor && held.length === 0 ? (
              <DropdownMenuItem disabled>
                <span className="text-muted-foreground">None yet</span>
              </DropdownMenuItem>
            ) : (
              <>
                <DropdownMenuRadioGroup value={allPicked ? 'all' : picks.project === 'none' ? 'none' : null} onValueChange={(pick: 'all' | 'none') => onChange(withProject(pick))}>
                  {/* Marked at the right, in the one column every skill's tick stands in. */}
                  <DropdownMenuRadioItem value="all" closeOnClick={false}>
                    All
                    <span className="ml-auto flex size-4 shrink-0 items-center justify-center">{allPicked && <Check className="size-4" aria-hidden />}</span>
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="none" closeOnClick={false}>
                    None
                    <span className="ml-auto flex size-4 shrink-0 items-center justify-center">{picks.project === 'none' && <Check className="size-4" aria-hidden />}</span>
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                {/* A profile is for any project: the skills it names, by name, where a project has them. */}
                {editor
                  ? Array.isArray(picks.project) && (
                      <DropdownMenuItem disabled>
                        <span className="truncate text-muted-foreground">{`Only ${inWords(picks.project)}`}</span>
                      </DropdownMenuItem>
                    )
                  : held.map(name => (
                      <DropdownMenuCheckboxItem key={name} checked={kept.includes(name)} onCheckedChange={() => toggleProject(name)}>
                        <span className="truncate">{name}</span>
                      </DropdownMenuCheckboxItem>
                    ))}
              </>
            )}
          </DropdownMenuGroup>
        </>
      )}
      {!editor && (
        <>
          <DropdownMenuSeparator />
          {projectId !== undefined && (
            <DropdownMenuLinkItem href={host.settingsHref(PLUGINS_SETTINGS, projectId)} onGo={() => host.openSettings(PLUGINS_SETTINGS, projectId)}>
              <Settings2 className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
              Plugins in Settings…
            </DropdownMenuLinkItem>
          )}
          <DropdownMenuLinkItem href={host.settingsHref(SKILLS_SETTINGS)} onGo={() => host.openSettings(SKILLS_SETTINGS)}>
            <GraduationCap className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
            Install or see skills…
          </DropdownMenuLinkItem>
        </>
      )}
    </SetupLine>
  )
}
