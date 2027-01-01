import { BookMarked } from 'lucide-react'
import { useModuleHost, usePolled } from '@openagt/ui/module'
import { EnvironmentRow, repoPath, type UiSessionProps } from '@openagt/sessions/parts'
import { COPIES_WORKING_MS } from './CopyRows.js'
import { server } from './calls.js'
import type { CopyRepo } from '../src/handoff.js'

// The session's copies of repos in its Activity panel's Environment (`chat.part` at `environment`), after its
// project, as Claude Code on the web lists a session's repos: each by the repository it is a copy
// of (`me/shop`), or by its name in the session's folder when it has no remote.

export function CopyRepos({ projectId, sessionId, working }: UiSessionProps) {
  const host = useModuleHost()
  // A copy is made as the session starts, and its agent may add one while it works (`add`): read while it works, and again as it stops or goes on.
  const repos = usePolled<CopyRepo[] | null>(() => server(host).repos(projectId, { sessionId }).catch(() => []), [], working ? COPIES_WORKING_MS : null, [projectId, sessionId, working], { remember: `git-branches:repos:${projectId}:${sessionId}` }).value
  return (
    <>
      {(repos ?? []).map(repo => (
        <EnvironmentRow key={repo.name} icon={BookMarked} title={`Copied repo\n${repo.address ?? repo.name}`}>
          {repo.address ? repoPath(repo.address) : repo.name}
        </EnvironmentRow>
      ))}
    </>
  )
}
