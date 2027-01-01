// A fixture project as the E2E stories and the demo stand it up (see README.md): a real git repo
// with an `origin`, with the tickets plugin (and more for the demo) switched on once it
// is added (`FIXTURE_PLUGINS`). Its sessions are the scripted host's (`fake-sessions.ts`), so a Start goes
// the whole production way offline.
import { mkdir, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { dataScopeAt, dataDir, writeFileWhole, type Folders } from '@openagt/local-data'
import { QUEUE_FILE, TICKETS_DIR } from '@openagt/tickets'

/** The folder of a project's data its designs are in (`@openagt/designs`). */
const DESIGNS_DIR = 'designs/'

/**
 * The plugins a fixture project has on, switched on as a person does in Settings › Plugins once the
 * project is added: what gives it their packages in the dashboard, their pages and cards.
 */
export const FIXTURE_PLUGINS = ['tickets'] as const

const exec = promisify(execFile)

/**
 * The variables that sign a program in as somebody, or name them: what an OpenAgent run hands its
 * agent (`OPENAGENT_*`, `AGENT_ID`, its coding agent's folder, its GitHub token, the git settings
 * that put its account's name on commits), and the logins a person's shell may set.
 */
const SOMEBODYS = /^(OPENAGENT_|AGENT_ID$|CLAUDE|ANTHROPIC_|CODEX_|OPENAI_|GH_|GITHUB_TOKEN$|GIT_CONFIG_|GIT_AUTHOR_|GIT_COMMITTER_)/

/** `env` with no login and no name of whoever runs the demo, an agent or a person: the demo shows none of theirs, and no commit in it is theirs. */
export function nobodysEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !SOMEBODYS.test(name)))
}

/** Run `git <args>` in `cwd` as the repository's own user, failing loudly on error (a broken fixture is a test bug). */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, env: nobodysEnv() })
  return stdout
}

/** Who a fixture's commits are by, and where its `origin` stands, when not the stories' own. */
export interface FixtureOptions {
  /** The repository's git user: its seed commit is theirs, and every commit made in the folder after. */
  user?: { name: string; email: string }
  /**
   * The bare repository that stands in for `origin`. Inside the project's folder by default, where
   * a story's clean-up takes it with the project; a project a person looks at has it elsewhere, or
   * its files (`HEAD`, `config`, `hooks/…`) are listed among the project's own.
   */
  origin?: string
  /** The folders the dashboard that shows the project keeps its data in, when it runs in an environment of its own. */
  folders?: Folders
}

/**
 * Make `cwd` (an empty directory) a fixture repo holding `files`: committed on `main`, except the
 * tickets, the queue and the designs, which go in the project's data, where the product reads them.
 */
export async function makeFixtureRepo(cwd: string, files: Record<string, string> = {}, options: FixtureOptions = {}): Promise<void> {
  const user = options.user ?? { name: 'e2e', email: 'e2e@test' }
  await git(cwd, 'init', '-q', '-b', 'main')
  await git(cwd, 'config', 'user.email', user.email)
  await git(cwd, 'config', 'user.name', user.name)
  const seeded = Object.keys(files).length ? files : { 'README.md': '# story fixture\n' }
  // The tickets, the queue and the designs live in the project's data, never in the working
  // tree: a story that seeds them names the same paths, and they land where the product reads.
  const inData = Object.entries(seeded).filter(([file]) => file.startsWith(`${TICKETS_DIR}/`) || file === QUEUE_FILE || file.startsWith(DESIGNS_DIR))
  for (const [file, text] of Object.entries(seeded)) {
    if (inData.some(([f]) => f === file)) continue
    await mkdir(dirname(join(cwd, file)), { recursive: true })
    await writeFile(join(cwd, file), text)
  }
  await git(cwd, 'add', '-A')
  await git(cwd, 'commit', '-q', '-m', 'seed')
  // A bare repo standing in for `origin`, because a real project has one: an agent's branch
  // starts from its default branch, and whether a session's work reached it is what a story reads.
  const origin = options.origin ?? join(cwd, 'origin.git')
  await mkdir(dirname(origin), { recursive: true })
  await git(cwd, 'init', '-q', '--bare', origin)
  await git(cwd, 'remote', 'add', 'origin', origin)
  for (const [file, text] of inData) await writeFileWhole(join(await dataDir(await dataScopeAt(cwd), options.folders ? { folders: options.folders } : {}), file), text)
}

/** A session's process as the scripted host spawns it (`fake-sessions.ts`): a stand-in for agent-runner's, with a scripted agent. */
export const FAKE_SESSION = fileURLToPath(new URL('./fake-session-bin.js', import.meta.url))
