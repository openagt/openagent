import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { checkCliReady, inFolder, probeCli, type CliSpec, type DriverReadiness, type DriverReadyOptions, type PersonalSetup, type RunAgent } from '@openagt/agent-driver'
import { AcpDriver } from '@openagt/agent-driver-acp'
import { OPENCODE } from './acp-agent.js'
import { OPENCODE_CALLS } from './calls.js'
import { OPENCODE_LOGO } from './logo.js'

/** The oldest OpenCode a session runs on, the one it was written against: OpenCode 1, still what some installers give, speaks ACP another way. */
const OLDEST = '2.7.0'

const OPENCODE_CLI: CliSpec = {
  bin: OPENCODE.bin,
  install: 'install OpenCode and make sure `opencode` is on your PATH: https://opencode.ai/v2/docs',
  // No login is needed, as it has free models, and asking for its logins starts a server of its own.
  authArgs: ['--version'],
  loggedIn: () => undefined,
  login: 'opencode auth login',
}

/** What {@link opencodeAgent} asks of this computer, swapped in tests. */
export interface OpencodeChecks extends Pick<DriverReadyOptions, 'probe' | 'isRoot'> {
  /** The folder of skills OpenCode loads from the person's home whatever its settings. Default `~/.agents/skills`. */
  agentsSkills?: string
}

/**
 * OpenCode as a coding agent sessions are on: many providers' models behind one program. It runs on
 * the logins the person gave it (`opencode auth login`), and has no list of accounts of its own.
 */
export function opencodeAgent(checks: OpencodeChecks = {}): RunAgent {
  return {
    id: OPENCODE.id,
    label: OPENCODE.label,
    logo: OPENCODE_LOGO,
    program: { bin: OPENCODE.bin, npm: '@opencode/cli' },
    calls: OPENCODE_CALLS,
    fullWindowOnly: true,
    ready: ({ personal }) => opencodeReady(personal, checks),
    driver: ({ env, personal }) => new AcpDriver(OPENCODE, { env, personal }),
    resumeCommand: ({ id, cwd }) => inFolder(cwd, `opencode --session ${id}`),
  }
}

/** Whether a session can start here: OpenCode installed, and recent enough. A part of the person's setup it cannot leave out is a warning. */
async function opencodeReady(personal: PersonalSetup, { agentsSkills = join(homedir(), '.agents', 'skills'), ...checks }: OpencodeChecks): Promise<DriverReadiness> {
  const ready = await checkCliReady(OPENCODE_CLI, checks)
  if (ready.problems.length > 0) return ready
  const version = /\d+\.\d+\.\d+/.exec((await (checks.probe ?? probeCli)(OPENCODE.bin, ['--version'])).output)?.[0]
  if (version !== undefined && older(version, OLDEST)) ready.problems.push(`OpenCode ${version} is too old: sessions need ${OLDEST} or later. Install it: https://opencode.ai/v2/docs`)
  if (personal.skills) {
    if (!personal.connectors) ready.warnings.push('`connectors` off does nothing for OpenCode while `skills` is on: it has no switch for the MCP servers in your OpenCode settings. Turn `skills` off too to leave them out.')
  } else if ((await readdir(agentsSkills).catch(() => [])).some(name => !name.startsWith('.'))) {
    ready.warnings.push(`OpenCode loads your skills in ${agentsSkills} even with \`skills\` off: it has no switch for that folder. Move them out to keep them out of runs.`)
  }
  return ready
}

/** Whether version `a` is older than `b`, part by part. */
function older(a: string, b: string): boolean {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)]
  const at = y.findIndex((part, i) => part !== x[i])
  return at !== -1 && x[at]! < y[at]!
}
