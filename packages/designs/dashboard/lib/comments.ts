import { usePolled, type ModuleHost } from '@openagt/ui/module'
import type { HandEdit, HandTarget } from '../../src/hand.js'
import type { Comment, SeenComment } from '../../src/thread.js'
import type { NewComment } from '../../src/server.js'
import { designsClient } from './client.js'

// A design's comments as a page reads them, and how one is sent: an ask goes to the session that
// made the design, which the server wakes; when that session is gone, the page starts a new one
// with it, as a person's press starts a session, and notes on the comment that it went there. An
// answer of the agent's is undone, or asked again a different way, through the same server; and
// so is an edit made in a board by hand written into the board's file.

/** What sending a comment or a reply came to: the comment as written, and where it went or why it did not. */
export type Sent = { ok: true; comment: Comment; session?: string; warning?: string } | { ok: false; error: string }

/** What resolving, editing or deleting a comment came to. */
export type Changed = { ok: true } | { ok: false; error: string }

/** How often a design's comments are read again: often, so the agent's answer shows as it comes. */
const READ_EVERY_MS = 3_000

export function useComments(host: ModuleHost, projectId: string, folder: string) {
  const client = designsClient(host)
  const { value: comments, state, reload } = usePolled<SeenComment[]>(() => client.comments(projectId, { folder }), [], READ_EVERY_MS, [projectId, folder], { remember: `designs:comments:${projectId}:${folder}` })

  /** Where a comment went once the server sent it, or the session the page starts for it. */
  const landed = async (result: Awaited<ReturnType<typeof client.comment>>): Promise<Sent> => {
    if (!result.ok) return result
    let sent: Sent = { ok: true, comment: result.comment }
    if (result.sent !== undefined) sent = { ...sent, session: result.sent }
    else if (result.unsent !== undefined) sent = { ...sent, warning: `Saved, but not sent to the agent: ${result.unsent}` }
    else if (result.start !== undefined) {
      const started = await host.startSession(projectId, result.start.prompt, { land: false, title: result.start.title })
      if (started.ok) {
        const noted = await client.started(projectId, { folder, id: result.comment.id, session: started.sessionId })
        sent = { ok: true, comment: noted.ok ? noted.comment : result.comment, session: started.sessionId }
      } else sent = { ...sent, warning: `Saved, but could not start a session for it: ${started.error}` }
    }
    await reload()
    return sent
  }

  /** A change of one thread, then the comments read again, so it shows at once. */
  const changed = async (change: Promise<{ ok: true } | { ok: false; error: string }>): Promise<Changed> => {
    const result = await change
    if (!result.ok) return result
    await reload()
    return { ok: true }
  }

  return {
    comments,
    /** The comments are this OpenAgent's answer of now, not yet unread, nor an earlier visit's. */
    read: state === 'fresh',
    reload,
    send: async (comment: Omit<NewComment, 'folder'>): Promise<Sent> => landed(await client.comment(projectId, { folder, ...comment })),
    reply: async (id: string, text: string): Promise<Sent> => landed(await client.reply(projectId, { folder, id, text })),
    /** Resolve a thread, or open it again. */
    resolve: (id: string, resolved: boolean): Promise<Changed> => changed(client.resolve(projectId, { folder, id, resolved })),
    /** Resolve every thread not resolved yet. */
    resolveAll: async (): Promise<Changed> => {
      for (const comment of comments.filter(each => each.resolved === undefined)) {
        const done = await client.resolve(projectId, { folder, id: comment.id, resolved: true })
        if (!done.ok) return done
      }
      await reload()
      return { ok: true }
    },
    /** Change a comment's words. */
    edit: (id: string, text: string): Promise<Changed> => changed(client.edit(projectId, { folder, id, text })),
    /** Delete a comment and its thread. */
    remove: (id: string): Promise<Changed> => changed(client.remove(projectId, { folder, id })),
    /** Undo the agent's answer at `reply` of a thread's replies: its change, and only it, taken out of the boards. Or take that undo back. */
    undo: (id: string, reply: number, undone: boolean): Promise<Changed> => changed(client.undo(projectId, { folder, id, reply, undone })),
    /** Ask the agent for a different try at a thread's last ask. */
    rethink: async (id: string): Promise<Sent> => landed(await client.rethink(projectId, { folder, id })),
    /** Write an edit made in a board by hand into the board's file. */
    hand: (file: string, element: HandTarget, edit: HandEdit) => client.hand(projectId, { folder, file, element, edit }),
  }
}
