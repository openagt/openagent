import { basename } from 'node:path'
import { errorMessage, nodeGitRunner, remoteNames, type GitRunner } from '@openagt/git'
import type { GhRunner } from './gh.js'

/**
 * Creating the project's repository on GitHub: for a project that lives on one computer only, a
 * private repository under the signed-in account, named after the project's folder, set as the
 * project's `origin` and pushed to. One step for the person, through `gh`.
 *
 * Always private: making code public is a decision this never takes. Only for a project with no
 * `origin` yet: a project that has a remote is already somewhere, and is not moved.
 */

/** What can be created, said before anything is: the account's repository the project would become. */
export type CreateOffer =
  | { ok: true; repository: string }
  | { ok: false; reason: 'has-remote' }
  | { ok: false; reason: 'not-signed-in'; detail: string }

export type CreateOutcome =
  | { ok: true; repository: string; url: string }
  | { ok: false; reason: 'has-remote' }
  | { ok: false; reason: 'not-signed-in' | 'create-failed'; detail: string }
  /** The repository is there and the project's `origin`, but the project could not be pushed to it. */
  | { ok: false; reason: 'not-pushed'; repository: string; detail: string }

/** Whether the repository at `cwd` has an `origin` remote. */
async function hasOrigin(cwd: string, git: GitRunner): Promise<boolean> {
  return (await remoteNames(cwd, git)).includes('origin')
}

/** The repository the project would become: `<the signed-in account>/<the project folder's name>`. */
export async function offerRepository(cwd: string, deps: { gh: GhRunner; git?: GitRunner }): Promise<CreateOffer> {
  const git = deps.git ?? nodeGitRunner()
  if (await hasOrigin(cwd, git)) return { ok: false, reason: 'has-remote' }
  let login: string
  try {
    login = (await deps.gh(['api', 'user', '--jq', '.login'], cwd)).trim()
  } catch (err) {
    return { ok: false, reason: 'not-signed-in', detail: errorMessage(err) }
  }
  if (!login) return { ok: false, reason: 'not-signed-in', detail: 'gh named no account' }
  // As GitHub writes a name: a folder called "my shop" is `my-shop` there.
  return { ok: true, repository: `${login}/${basename(cwd).replace(/[^\w.-]+/g, '-')}` }
}

/** Create the private repository, set it as `origin`, and push the branch the project's folder is on. */
export async function createRepository(cwd: string, deps: { gh: GhRunner; git?: GitRunner }): Promise<CreateOutcome> {
  const offer = await offerRepository(cwd, deps)
  if (!offer.ok) return offer
  try {
    await deps.gh(['repo', 'create', offer.repository, '--private', '--source', '.', '--remote', 'origin', '--push'], cwd)
  } catch (err) {
    // gh creates it, sets it as `origin`, then pushes: with an `origin` there, only the push failed.
    if (await hasOrigin(cwd, deps.git ?? nodeGitRunner())) return { ok: false, reason: 'not-pushed', repository: offer.repository, detail: errorMessage(err) }
    return { ok: false, reason: 'create-failed', detail: errorMessage(err) }
  }
  return { ok: true, repository: offer.repository, url: `https://github.com/${offer.repository}` }
}
