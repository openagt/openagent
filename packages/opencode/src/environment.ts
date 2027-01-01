import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PersonalSetup } from '@openagt/agent-driver'

// What OpenCode is told through its environment, the one way in that changes nothing of the
// person's own: a folder of skills beside the ones it finds, and the parts of their setup a session
// leaves out.

/** The configuration folder a session with `skills` off has in place of the person's own (`~/.config/opencode`): `$XDG_STATE_HOME/agent-driver/opencode-config`, or under `~/.local/state`. */
function emptyConfigDir(env: NodeJS.ProcessEnv): string {
  return join(env['XDG_STATE_HOME'] || join(env['HOME'] || homedir(), '.local', 'state'), 'agent-driver', 'opencode-config')
}

/**
 * The environment OpenCode runs in. Its logins and its conversations are in its data folder, which
 * stays the person's own whatever is off.
 *
 * - `skills` off: a configuration folder of its own in place of the person's, so none of their
 *   settings, MCP servers, commands and skills there are loaded. It holds an `AGENTS.md`, as
 *   OpenCode reads `~/.claude/CLAUDE.md` where there is none. `~/.claude/skills` has one switch with
 *   the project's `.claude/skills`, which are then named apart.
 * - `memory` off: OpenCode's notes on the person (its `home_memory`, an experiment).
 */
export async function opencodeEnvironment(env: NodeJS.ProcessEnv, { cwd, skillsFolder, personal }: { cwd: string; skillsFolder?: string; personal?: PersonalSetup }): Promise<NodeJS.ProcessEnv> {
  const next = { ...env }
  const skills = skillsFolder !== undefined ? [join(skillsFolder, '.agents', 'skills')] : []
  if (personal?.skills === false) {
    const dir = emptyConfigDir(env)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'AGENTS.md'), '<!-- No personal instructions: kept by OpenAgent for sessions with `skills` off. -->\n')
    next['OPENCODE_CONFIG_DIR'] = dir
    next['OPENCODE_DISABLE_CLAUDE_CODE_SKILLS'] = '1'
    skills.unshift(join(cwd, '.claude', 'skills'))
  }
  if (personal?.memory === false) next['OPENCODE_FLAGS'] = [env['OPENCODE_FLAGS'], '-home_memory'].filter(Boolean).join(',')
  if (skills.length > 0) next['OPENCODE_CONFIG_CONTENT'] = withSkills(env['OPENCODE_CONFIG_CONTENT'], skills)
  return next
}

/** The settings the environment gives OpenCode (`OPENCODE_CONFIG_CONTENT`), the person's own where they set some, with `folders` among the ones it looks for skills in. */
function withSkills(content: string | undefined, folders: readonly string[]): string {
  const own = (content ? JSON.parse(content) : {}) as { skills?: string[] }
  return JSON.stringify({ ...own, skills: [...(own.skills ?? []), ...folders] })
}
