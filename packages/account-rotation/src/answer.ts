import { runCli, type AccountPlugins } from './cli.js'

/**
 * What `account-rotation` answers to `args` for the user `env` is, run in this process with its `plugins`: its
 * result, or why it refused, in words for the person. `input` is what the command reads on standard input.
 */
export async function accountRotation(args: readonly string[], { plugins, env, input }: { plugins: AccountPlugins; env: NodeJS.ProcessEnv; input?: string }): Promise<{ ok: true; output: unknown } | { ok: false; error: string }> {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(args, { stdout: line => out.push(line), stderr: line => err.push(line), plugins, env, stdin: async () => input ?? '' })
  // A command line that cannot be read (2) says what was wrong with it first, then where the help is.
  if (code !== 0) return { ok: false, error: (code === 2 ? err.join('\n').split('\n')[0] : err.at(-1))?.trim() || `account-rotation ${args[0] ?? ''} failed` }
  return { ok: true, output: JSON.parse(out.join('\n')) as unknown }
}
