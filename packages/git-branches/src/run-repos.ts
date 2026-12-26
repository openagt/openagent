import { watch } from 'node:fs'
import { join } from 'node:path'
import { sessionsHome, type GitRunner, type RunRepos } from '@openagt/hooks'
import { agentBranchName } from './branch-names.js'
import { nodeGitRunner } from './git.js'
import { addSessionRepos, foundCopies, moreRepos, sessionRepos } from './session-folder.js'
import { sessionFolder } from './sessions.js'

/** The repos a session has beside its project (`run.repos`), each a copy in its folder (`session-folder.ts`): given with a message, or brought in by its agent (`add.ts`). */
export function runRepos(git: GitRunner = nodeGitRunner()): RunRepos {
  return {
    named: (folders, run) => (run ? moreRepos(sessionsHome(), run.id, run.repos, folders, git) : sessionRepos(folders, git)),

    async add(run, folders) {
      const { repos, made, path } = await addSessionRepos(sessionsHome(), run.id, run.repos, folders, git)
      return { repos, ...(made.length > 0 ? { told: copiesLine(path, agentBranchName(run.id), made) } : {}) }
    },

    found: run => foundCopies(sessionsHome(), run.id, run.repos, git),

    folderOf: (id, name) => join(sessionFolder(sessionsHome(), id), name),

    watch(id, changed) {
      // A copy appears in the folder whole, under its own name (`openSessionFolder`): a dot-name is one being made, or no copy.
      const watcher = (() => {
        try {
          return watch(sessionFolder(sessionsHome(), id), (_event, name) => {
            if (typeof name === 'string' && !name.startsWith('.')) changed()
          })
        } catch {
          // No folder yet: a run in a project has one only once it has copies.
          return undefined
        }
      })()
      watcher?.on('error', () => watcher.close())
      return () => watcher?.close()
    },
  }
}

/** The line a session's agent is handed about the copies of repos just made for it, in its folder. */
export function copiesLine(folder: string, branch: string, made: readonly { name: string; from: string }[]): string {
  const copies = made.map(repo => `${join(folder, repo.name)} (copied from ${repo.from})`).join(', ')
  return `Context: this session has its own ${made.length === 1 ? 'copy of a repo' : 'copies of repos'}, on the branch ${branch}: ${copies}. Read and change ${made.length === 1 ? 'it' : 'them'} there, not in the folder${made.length === 1 ? '' : 's'} copied from.`
}
