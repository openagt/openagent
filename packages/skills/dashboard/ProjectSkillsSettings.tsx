import { DiffersNote, SettingsRowShapes, SettingsSection, Slot, ToggleRow, inPlace, isUnreachable, useAction, useModuleHost, usePolled, useProjectLabel, type UiProject, type UiSettingsProps } from '@openagt/ui/module'
import { readProjectInstalled, readProjectSkills, sendSwitch, SKILLS_SETTINGS, type ProjectInstalledSkill } from './calls.js'

// A project's own Skills tab in Settings (#3062), as its Plugins tab is: the skills installed on this
// computer, a switch each, which follows Settings › Skills until it is switched here. A profile and a
// session turn each one on or off over it, as over that one.

/** Read again this often while the tab is open: another device may switch one, or install one. */
const EVERY_MS = 15_000

export function ProjectSkillsSettings({ projects }: UiSettingsProps) {
  const [project] = projects
  return project ? <ProjectSkills key={project.id} project={project} /> : null
}

function ProjectSkills({ project: { id, name } }: { project: UiProject }) {
  const host = useModuleHost()
  const label = useProjectLabel()(id, name)
  const { busy, error, run } = useAction()
  const read = usePolled<{ skills: ProjectInstalledSkill[]; own: string[] } | undefined>(
    async () => {
      const [{ skills }, own] = await Promise.all([
        readProjectInstalled(host, id),
        // A project whose own skills cannot be read has none to say, and its switches are there all the same.
        readProjectSkills(host, id).then(answer => answer.names, (error: unknown) => {
          if (isUnreachable(error)) throw error
          return []
        }),
      ])
      return { skills, own }
    },
    undefined,
    EVERY_MS,
    [id],
    { remember: `skills:in:${id}` },
  )
  const pick = (skill: string, on: boolean) =>
    void run(async () => {
      const answer = await sendSwitch(host, skill, on, id)
      await read.reload()
      return answer
    })
  const installed = (
    <a href={host.settingsHref(SKILLS_SETTINGS)} onClick={inPlace(() => host.openSettings(SKILLS_SETTINGS))} className="focus-ring rounded-sm underline underline-offset-2 hover:text-foreground">
      Settings › Skills
    </a>
  )
  return (
    <SettingsSection description={<>The skills installed on this computer that {label}’s agents get. Each follows {installed} until you switch it here; an agent profile or a session can still turn it on or off.</>}>
      <Slot of={read} shape={<SettingsRowShapes />}>
        {shown =>
          shown &&
          (shown.skills.length === 0 ? (
            <p className="text-sm text-muted-foreground">No skill is installed yet. Add one in {installed}.</p>
          ) : (
            <div className="flex flex-col gap-6">
              {shown.skills.map(skill => {
                const differs = skill.on !== skill.everywhere
                const own = shown.own.includes(skill.name)
                return (
                  <ToggleRow
                    key={skill.name}
                    label={skill.name}
                    description={skill.description}
                    {...(differs || own
                      ? {
                          note: (
                            <>
                              {differs && <DiffersNote label={skill.name} everywhere={skill.everywhere} onReset={() => pick(skill.name, skill.everywhere)} />}
                              {own && <span>{label} uses its own copy, whatever this switch says</span>}
                            </>
                          ),
                        }
                      : {})}
                    checked={skill.on}
                    disabled={busy}
                    onChange={on => pick(skill.name, on)}
                  />
                )
              })}
            </div>
          ))
        }
      </Slot>
      {error && <p className="text-xs text-danger">{error}</p>}
    </SettingsSection>
  )
}
