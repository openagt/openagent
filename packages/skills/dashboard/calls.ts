import { NO_PROJECT, rpcClient, untilReached, type ModuleHost, type UiMenuEntry } from '@openagt/ui/module'

// The module's calls of its own server part (`../src/server.ts`), typed by it, in the project each
// is about, or with none in {@link NO_PROJECT}: what is installed on the computer is no project's,
// but whether a project's runs get it by default can be.
// Each throws the reason a call failed, so a polled read keeps the last answer it had.
// Update, Remove and a switch do the same done twice, so one that never reached OpenAgent (it
// restarts for an update, for a few seconds) is made again until it does (#3097): the press is then
// done once OpenAgent is back, in place of an error. Not an install, which done twice refuses the second.

export type { Installed, InstalledChoice, ListedSkill, PluginChoice, ProjectInstalledSkill, SkillChoices, SkillStanding } from '../src/server.js'

/** Settings › Skills, by its id: its address `/settings/skills`, and what the links to it open. A project's own Skills tab has the same id, opened with the project. */
export const SKILLS_SETTINGS = 'skills'

const server = (host: Pick<ModuleHost, 'call'>) => rpcClient<typeof import('../src/server.js')>(host)

/** The names of the project's own skills, as a run started now gets them. */
export const readProjectSkills = (host: ModuleHost, projectId: string) => server(host).projectSkills(projectId, {})

/** What the Skills line picks from in the project (none: a session with no project, or with `every` a profile's editor). */
export const readSkillChoices = (host: ModuleHost, projectId: string | undefined, input: { every?: boolean }) => server(host).skillChoices(projectId ?? NO_PROJECT, input)

/** The commands the message box offers in the project. */
export const menuCommands = async (host: Pick<ModuleHost, 'call'>, projectId: string): Promise<UiMenuEntry[]> =>
  (await server(host).commands(projectId, {})).map(({ name, ...said }) => ({ id: name, label: `/${name}`, text: `/${name} `, ...said }))

/** The skills installed on the computer, as every project has them, each with the projects that differ. */
export const readInstalled = (host: ModuleHost) => server(host).installedSkills(NO_PROJECT, {})

/** The skills installed on the computer, as the project has them. */
export const readProjectInstalled = (host: ModuleHost, projectId: string) => server(host).projectInstalled(projectId, {})

/** Where an installed skill's commit stands on the branch its Update follows; null where it has none, or GitHub cannot be read. */
export const readStanding = (host: ModuleHost, name: string) => server(host).skillStanding(NO_PROJECT, { name })

/** Install a skill from its address on GitHub, or its `SKILL.md` pasted; every run getting it by default (`on`), or none. */
export const sendInstall = (host: ModuleHost, ask: ({ address: string } | { text: string }) & { on: boolean }) => server(host).installSkill(NO_PROJECT, ask)

/** Update an installed skill from where it came from: whether its files changed, and the branch, tag or commit they are from. */
export const sendUpdate = (host: ModuleHost, name: string) => untilReached(() => server(host).updateSkill(NO_PROJECT, { name }))

/** Remove an installed skill. */
export const sendRemove = (host: ModuleHost, name: string) => untilReached(() => server(host).removeSkill(NO_PROJECT, { name }))

/** Switch whether runs get an installed skill by default: the project's, or with none, those of every project that has no switch of its own. */
export const sendSwitch = (host: ModuleHost, name: string, on: boolean, projectId?: string) => untilReached(() => server(host).switchSkill(projectId ?? NO_PROJECT, { name, on }))
