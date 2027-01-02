import { projectSessions } from '@openagt/sessions'
import { act, read, type RpcHost } from '@openagt/ui/rpc'
import { AUTO_REPLY, changedAt, FOLLOW_UPS, NEW, type AutoReply, type AutoReplyChange } from './auto-reply.js'
import { owedPath, readOwed, type OwedLine } from './owed.js'

// github-auto-reply's server part (`@openagt/ui/rpc`): what a session's page reads of what its
// session owes on GitHub, and what Settings › Auto reply reads and changes. What a caller sends is checked here, whatever its type says: it comes from a page.

export type { OwedLine } from './owed.js'

/** The comments the session `sessionId` was handed and whether each is answered, in the order handed; none for an id that names no session of the project. */
export const owed = read(async (host: RpcHost, input: { sessionId: string }): Promise<OwedLine[]> => {
  if (typeof input.sessionId !== 'string' || (await projectSessions(host).sessions({ ids: [input.sessionId] })).length === 0) return []
  return readOwed(owedPath(host.root, input.sessionId))
})

/** Auto reply, as people set it on this computer. */
export const autoReply = read((host: RpcHost, _input: object): Promise<AutoReply> => host.settings.get(AUTO_REPLY))

/** Saves go one at a time: each is written beside the ones there. */
let last: Promise<unknown> = Promise.resolve()

/** Change auto reply: a box of agents' pull requests, or a project's own repo, by its address, or a box of it. */
export const saveAutoReply = act(async (host: RpcHost, change: AutoReplyChange): Promise<null> => {
  const known = 'followUp' in change ? FOLLOW_UPS.includes(change.followUp) : (await host.projects()).some(project => project.remote === change.repo) && (change.box === undefined || NEW.includes(change.box))
  if (!known || typeof change.on !== 'boolean') throw new Error('Auto reply has no such repo or box.')
  const save = async (): Promise<void> => host.settings.set(AUTO_REPLY, changedAt(new Date().toISOString(), await host.settings.get(AUTO_REPLY), change))
  await (last = last.then(save, save))
  return null
})
