import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { configFile } from './private-files.js'

// What the `SKILL.md` of each skill an agent was given said, as the agent's program had it, so a
// session's page shows it after the file changed or went with its checkout (#3053). Kept once on
// this computer, under its content's hash, and only named in a session's log: the skills of one
// session are hundreds of kilobytes, the same ones in every session. One folder of the user's,
// `$XDG_CONFIG_HOME/openagent-skill-files` or `~/.openagent-skill-files`, beside the images'
// (`images.ts`) and readable by that user only.

const NAME = /^[0-9a-f]{64}\.md$/

/** The folder the `SKILL.md` files are kept in, for the user `env` is. */
export function skillFilesDir(env: NodeJS.ProcessEnv = process.env): string {
  return configFile('openagent-skill-files', env)
}

/** Keep `text`, what a `SKILL.md` says, and answer the name it is kept under: the same name for the same text, kept once. */
export async function keepSkillFile(text: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const name = `${createHash('sha256').update(text).digest('hex')}.md`
  const dir = skillFilesDir(env)
  const file = join(dir, name)
  const kept = await stat(file).then(found => found.isFile(), () => false)
  if (kept) return name
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
  // Written whole to a file of its own, then moved into place: a reader never sees half of it, and two skills that say the same are kept at once.
  const next = `${file}.${randomUUID()}.new`
  await writeFile(next, text, { mode: 0o600 })
  await rename(next, file)
  return name
}

/** What the `SKILL.md` kept under `name` says; none for one not on this computer, or a name the store gives none: a path, least of all. */
export async function readSkillFile(name: string, env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  if (!NAME.test(name)) return undefined
  return readFile(join(skillFilesDir(env), name), 'utf8').catch(() => undefined)
}
