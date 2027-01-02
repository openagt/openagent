import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { conversationLines } from '@openagt/agent-driver'

/**
 * What Claude Code put before the agent of its MCP servers' own instructions, by server. It says them nowhere but in the
 * file it keeps the conversation in, each time that changed: the names of the servers whose instructions came, each with
 * a block (`## <server>`, then the text, cut short where the agent's is), and of those gone. `env`: what it ran with.
 */
export function serverInstructions(agentProviderSessionId: string | undefined, env: NodeJS.ProcessEnv): ReadonlyMap<string, string> {
  const said = new Map<string, string>()
  const file = agentProviderSessionId !== undefined ? conversationFile(agentProviderSessionId, env) : undefined
  if (file === undefined) return said
  for (const { attachment } of conversationLines(file, 'mcp_instructions_delta')) {
    const { type, addedNames, addedBlocks, removedNames } = (attachment ?? {}) as Record<string, unknown>
    if (type !== 'mcp_instructions_delta') continue
    for (const name of Array.isArray(removedNames) ? removedNames : []) said.delete(name)
    if (!Array.isArray(addedNames) || !Array.isArray(addedBlocks)) continue
    for (const [at, name] of addedNames.entries()) {
      const block: unknown = addedBlocks[at]
      if (typeof name === 'string' && typeof block === 'string') said.set(name, block.replace(/^## .*\n/, ''))
    }
  }
  return said
}

/** The file Claude Code keeps a conversation in: named by its id, in a folder of the one it began in. */
function conversationFile(agentProviderSessionId: string, env: NodeJS.ProcessEnv): string | undefined {
  const projects = join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'), 'projects')
  if (!existsSync(projects)) return undefined
  return readdirSync(projects)
    .map(folder => join(projects, folder, `${agentProviderSessionId}.jsonl`))
    .find(file => existsSync(file))
}
