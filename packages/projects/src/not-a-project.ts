import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, parse, resolve } from 'node:path'

/** Whether a git repository is in `folder` itself: a `.git` folder, or the file a worktree has. */
export async function hasRepo(folder: string): Promise<boolean> {
  return stat(join(folder, '.git')).then(
    () => true,
    () => false,
  )
}

/**
 * Why `folder` cannot be a project, when it cannot: adding a folder makes a repository of it
 * (`git init`), and a whole home folder or disk made one is never what was meant. One that is a
 * repository already (a home folder of dotfiles) can be.
 */
export async function notAProject(folder: string, home: string = homedir()): Promise<string | undefined> {
  const abs = resolve(folder)
  const top = abs === parse(abs).root
  if (abs !== resolve(home) && !top) return undefined
  if (await hasRepo(abs)) return undefined
  return top ? 'The top of the disk cannot be a project: pick a folder in it.' : 'Your home folder cannot be a project: pick a folder in it.'
}
