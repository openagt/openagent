import { OPENAGENT_DIR } from '@openagt/plugins'

/** The names the package hangs off, and the environment a session is started with. */

/** The tool's own directory at the repository root, hidden from git by the tool itself. */
export const RUNNER_DIR = '.agent-runner'

/** Under the tool's directory: one lock and one stderr file per session. */
export const SESSIONS_DIR = 'runs'

/** The dashboard's directory in a project it knows: made and hidden from git when the project is added. */
export const DASHBOARD_DIR = OPENAGENT_DIR

/** Under the tool's directory: this computer's settings for the tool, the `personal:` parts. */
export const RUNNER_CONFIG = 'config.yml'

/**
 * The environment variable that names the profile a session is on, by its id (the `PROFILES`
 * setting): set by whoever starts the session, for that session; unset, the session is on Default. A
 * scheduler's sessions name none.
 */
export const PROFILE_ENV = 'OPENAGENT_PROFILE'

/**
 * The environment variables that change what one session gets, a session's picks beside the message
 * box: {@link PLUGINS_WITHOUT_ENV} names the enabled plugins it goes without, comma-separated, and
 * {@link PROJECT_SKILLS_ENV} says which of the project's own skills stay in its checkout: `all`
 * (unset too), `none`, or their names comma-separated; {@link INSTALLED_SKILLS_ENV} which of the
 * skills installed on the computer it gets or goes without, over each one's default: `name:on` or
 * `name:off`, comma-separated. Set by whoever starts the session; a resumed session goes on with what its
 * record kept.
 */
export const PLUGINS_WITHOUT_ENV = 'OPENAGENT_PLUGINS_WITHOUT'
export const PROJECT_SKILLS_ENV = 'OPENAGENT_PROJECT_SKILLS'
export const INSTALLED_SKILLS_ENV = 'OPENAGENT_INSTALLED_SKILLS'
