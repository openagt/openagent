import { projectSessions } from '@openagt/sessions'
import { act, read, type RpcHost } from '@openagt/ui/rpc'
import { AUTO_REPLY, changedAt, OTHER_REPOS, TRIGGERS, type AutoReplies, type AutoReplyChange } from './auto-reply.js'
import { owedPath, readOwed, type OwedLine } from './owed.js'

// github-auto-reply's server part (`@openagt/ui/rpc`): what a session's page reads of what its
// session owes on GitHub, and what Settings › Auto reply reads and changes. What a caller sends is checked here, whatever its type says: it comes from a page.

export type { OwedLine } from './owed.js'

/** The comments the session `sessionId` was handed and whether each is answered, in the order handed; none for an id that names no session of the project. */
export const owed = read(async (host: RpcHost, input: { sessionId: string }): Promise<OwedLine[]> => {
  if (typeof input.sessionId !== 'string' || (await projectSessions(host).sessions({ ids: [input.sessionId] })).length === 0) return []
  return readOwed(owedPath(host.root, input.sessionId))
})

/** Auto reply in each repo, as people set it on this computer. */
export const autoReplies = read((host: RpcHost, _input: object): Promise<AutoReplies> => host.settings.get(AUTO_REPLY))

/** Saves go one at a time: each is written beside the ones there. */
let last: Promise<unknown> = Promise.resolve()

/** Change auto reply in `repo`, a project's own, by its address, or {@link OTHER_REPOS}. */
export const saveAutoReply = act(async (host: RpcHost, { repo, trigger, on }: AutoReplyChange & { repo: string }): Promise<null> => {
  const known = repo === OTHER_REPOS ? trigger === undefined : (await host.projects()).some(project => project.remote === repo) && (trigger === undefined || TRIGGERS.includes(trigger))
  if (!known || typeof on !== 'boolean') throw new Error('Auto reply has no such repo or box.')
  const save = async (): Promise<void> => {
    const saved = await host.settings.get(AUTO_REPLY)
    await host.settings.set(AUTO_REPLY, { ...saved, [repo]: changedAt(new Date().toISOString(), saved[repo] ?? {}, { ...(trigger !== undefined ? { trigger } : {}), on }) })
  }
  await (last = last.then(save, save))
  return null
})
