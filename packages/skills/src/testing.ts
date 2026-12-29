import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { nodeGitRunner } from '@openagt/git-branches'
import type { GitRunner } from '@openagt/git'

// `@openagt/skills/testing`: for a test, a repository of skills git serves as GitHub would, each address of
// `https://github.com/me/…` fetched from a bare repository on this computer instead.

const run = promisify(execFile)
export const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd })).stdout

/** A repository of skills on `main` and `feature/x`, pushed to a bare repository that serves what a partial fetch asks. */
export async function skillsRepo(base: string, files: Record<string, string>): Promise<{ work: string; bare: string }> {
  const work = join(base, 'work')
  const bare = join(base, 'skills.git')
  await mkdir(work, { recursive: true })
  await git(base, 'init', '-q', '--bare', '-b', 'main', bare)
  for (const setting of ['uploadpack.allowFilter', 'uploadpack.allowAnySHA1InWant']) await git(bare, 'config', setting, 'true')
  await git(work, 'init', '-q', '-b', 'main')
  await commitFiles(work, files)
  await git(work, 'remote', 'add', 'origin', bare)
  await git(work, 'push', '-q', 'origin', 'main', 'main:feature/x')
  return { work, bare }
}

export async function commitFiles(work: string, files: Record<string, string>): Promise<string> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(work, path)), { recursive: true })
    await writeFile(join(work, path), text)
  }
  await git(work, 'add', '-A')
  await git(work, 'commit', '-q', '-m', 'skills')
  return (await git(work, 'rev-parse', 'HEAD')).trim()
}

/** Git that reaches `https://github.com/me/<name>` at the bare repository of that name in `base`. */
export function servedAs(base: string, ...names: string[]): GitRunner {
  const plain = nodeGitRunner({ GIT_TERMINAL_PROMPT: '0' })
  const urls = names.flatMap(name => ['-c', `url.${pathToFileURL(join(base, `${name}.git`)).href}.insteadOf=https://github.com/me/${name}`])
  return (args, cwd) => plain([...urls, ...args], cwd)
}
