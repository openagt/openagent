import { OPENAGENT_DIR } from '@openagt/hooks'

/** The names the package hangs off, and the environment a run is started with. */

/** The tool's own directory at the repository root, hidden from git by the tool itself. */
export const RUNNER_DIR = '.agent-runner'

/** Under the tool's directory: one lock and one stderr file per run, and its own folder where no module makes it one (`run-folders.ts`). */
export const RUNS_DIR = 'runs'

/** The dashboard's directory in a project it knows: made and hidden from git when the project is added. */
export const DASHBOARD_DIR = OPENAGENT_DIR

/** Under the tool's directory: this machine's settings for the tool, the `personal:` parts. */
export const RUNNER_CONFIG = 'config.yml'

/** The environment variable that names a running agent by its run's id: `@openagt/hooks`', which the modules that read it share. */
export { AGENT_ID_ENV } from '@openagt/hooks'

/**
 * The environment variable that names the profile a run is on, by its id (the catalog's
 * `profiles.saved`): set by whoever starts the run, for that run; unset, the run is on Default. A
 * scheduler's runs name none.
 */
export const PROFILE_ENV = 'OPENAGENT_PROFILE'

/**
 * The environment variables that change what one run gets, a session's picks beside the message
 * box: {@link PLUGINS_WITHOUT_ENV} names the enabled plugins it goes without, comma-separated, and
 * {@link PROJECT_SKILLS_ENV} says which of the project's own skills stay in its checkout: `all`
 * (unset too), `none`, or their names comma-separated; {@link INSTALLED_SKILLS_ENV} which of the
 * skills installed on the computer it gets or goes without, over each one's default: `name:on` or
 * `name:off`, comma-separated. Set by whoever starts the run; a resumed run goes on with what its
 * record kept.
 */
export const PLUGINS_WITHOUT_ENV = 'OPENAGENT_PLUGINS_WITHOUT'
export const PROJECT_SKILLS_ENV = 'OPENAGENT_PROJECT_SKILLS'
export const INSTALLED_SKILLS_ENV = 'OPENAGENT_INSTALLED_SKILLS'

/** Whether a word is a skill's name: `@openagt/hooks`', which every module that reads one shares. */
export { isSkillName } from '@openagt/hooks'
