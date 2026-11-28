import { checkoutRoot } from '@openagt/git-branches'
import { inRepo } from '@openagt/hooks/command'
import type { GitRunner } from '@openagt/hooks'
import { openProjectReader, withProjectData, type ProjectReader } from './project-data.js'

// A module's command reading and writing the project's data, from wherever in the repository it
// runs, as the command conventions say (`@openagt/hooks/command`): outside a repository, the
// not-a-repo refusal.

/** The project's data opened for a command's reads, from wherever in the repository the command runs; outside one, the not-a-repo refusal. */
export async function commandReader(cwd: string, git: GitRunner): Promise<ProjectReader> {
  await inRepo(() => checkoutRoot(cwd, git))
  return openProjectReader(cwd, { git })
}

/** One write by a command, answering what `op` found; outside a repository, the not-a-repo refusal. Throws with the reason when it could not be made. */
export async function commandWrite<T>(cwd: string, op: (dir: string) => Promise<T>, git: GitRunner): Promise<T> {
  await inRepo(() => checkoutRoot(cwd, git))
  let found: T | undefined
  const written = await withProjectData(cwd, async dir => {
    found = await op(dir)
  }, { git })
  if (!written.ok) throw new Error(written.error)
  return found as T
}
