import { rpcClient, type ModuleHost } from '@openagt/ui/module'

// The module's calls of its own server part (`../src/server.ts`), typed by it. Each throws the
// reason when the call answers an error, so a polled read keeps the last answer it had rather than
// showing an empty list.

const server = (host: ModuleHost) => rpcClient<typeof import('../src/server.js')>(host)

/** What is changed in the project's own folder and not committed. */
export const readProject = (host: ModuleHost, projectId: string) => server(host).project(projectId, {})

/** A session's copy of another repository, when a read is about it rather than the session's own work. */
const ofRepo = (repo: string | undefined) => (repo !== undefined ? { repo } : {})

/** What a session changed, wherever its work is now; or what its copy `repo` holds. */
export const readSession = (host: ModuleHost, projectId: string, sessionId: string, repo?: string) => server(host).session(projectId, { sessionId, ...ofRepo(repo) })

/** The session's copies of other repositories, by name. */
export const readRepos = (host: ModuleHost, projectId: string, sessionId: string) => server(host).repos(projectId, { sessionId })

/**
 * One changed file's diff: the session's (in one of its commits, when `commit` names one), or the
 * project folder's. `whole` asks for every line of the file, not only those around its changes.
 */
export const readDiff = (host: ModuleHost, projectId: string, path: string, sessionId?: string, commit?: string, whole = false, repo?: string) =>
  server(host).diff(projectId, { path, ...(sessionId !== undefined ? { sessionId, ...ofRepo(repo), ...(commit !== undefined ? { commit } : {}) } : {}), ...(whole ? { whole } : {}) })

/** The commits of a session's work, newest first. */
export const readCommits = (host: ModuleHost, projectId: string, sessionId: string, repo?: string) => server(host).commits(projectId, { sessionId, ...ofRepo(repo) })

/** What one commit of a session's work changed; null when it is not one of the session's commits. */
export const readCommit = (host: ModuleHost, projectId: string, sessionId: string, commit: string, repo?: string) => server(host).commit(projectId, { sessionId, commit, ...ofRepo(repo) })

/** What a working session has changed so far in its checkout, with line counts. */
export const readCounts = (host: ModuleHost, projectId: string, sessionId: string) => server(host).counts(projectId, { sessionId })
