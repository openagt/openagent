import { agentLockKey, noteOnRun, sayToRun, startedElsewhere, type SteerResult } from '../dashboard/run-inbox.js'
export type { SteerResult }
import { openInApp, type OpenTarget, type OpenResult } from '../dashboard/open-in-app.js'
import { contextPreferences, contextRun, contextStartAgent, resolveProjectPath, resolveAgentPath, runHostOf } from './context.js'
import { runRefAt } from '../distribution-hooks.js'
import { errorMessage } from '../error-message.js'
import { isRunId } from '../store/index.js'
import { withAgentLock } from '../agent-locks.js'
import { isRunOptions } from '../daemon-runtime.js'
import type { RunOptions } from '@openagt/hooks'
import type {
  DeleteAgentResult,
  StartAgentOptions,
  StartAgentResult,
} from '../dashboard/types.js'
import type { Preferences } from '../registry.js'
import { isPublishPick, pickedAct, takesBranch, type PublishPick } from '../publish-levels.js'
import { callerPerson } from '../team/caller.js'
import { worksInFolder } from '@openagt/hooks'
import { byField } from '@openagt/agent-driver'

// The write side behind the dashboard (#405, #1774). The daemon runs no agent, so every write here
// reaches a run through its host (`run.host`, #2394), this computer's unless another host has the
// run: Start, what a person says to a run in their own words, and Stop. Their answer to its
// question is ask's (its server part).

/**
 * Stop a live agent (the Stop button), through its host: on this computer, the run's process asks
 * its agent to end the turn where it is, as Esc does in Claude Code; a message continues it. A run
 * still starting is stopped once its card names its process. A run that has nothing to stop here
 * is answered why. Who pressed it, on a machine shared by a team, goes in the run's log: a
 * signal to its process says nothing of who sent it. Each Stop sent is said in the server's log too.
 */
export async function sendStop(projectId: string, agentId?: string): Promise<SteerResult> {
  const cwd = await resolveProjectPath(projectId)
  if (!cwd || !agentId || !isRunId(agentId)) return { ok: false, error: 'unknown session' }
  try {
    const run = await runRefAt(projectId, cwd, agentId)
    const by = callerPerson()
    await (await runHostOf(run)).stop(run, byField(by))
    console.log(`[openagent] stop: session ${agentId}, pressed in the dashboard${by !== undefined ? ` by @${by.login}` : ''}`)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errorMessage(err) }
  }
}

/**
 * Say something to a run (#714, #1774): the person's own words, the next prompt of the same
 * conversation. A run that is working reads them at its next step, as Claude Code's chat does,
 * or, sent `later`, when its turn ends; an ended run is resumed with them. A message may be images
 * or files alone; one with no words either is dropped. `publish`, when the person changed the session's "Auto" pick, is how far the run takes
 * its work from these words on, `nothing` for no level: the run reads it from the inbox line, or
 * its host resumes it with it. `options` are what the session box's controls changed for these
 * words on (a repo to copy into the session's folder, say): its host takes them with the message.
 * `id` names the message for {@link withdrawMessage} and for the run's word that it landed. On a
 * machine shared by a team, the line says who sent it, and the run's log who changed its pick.
 */
export async function sendMessage(projectId: string, text: string, agentId?: string, publish?: PublishPick | null, sent?: { id?: string; later?: boolean; images?: string[]; files?: string[]; options?: RunOptions }): Promise<SteerResult> {
  const message = text.trim()
  // The run's host takes the images and the files by their names, or refuses them.
  const images = sent?.images ?? []
  const files = sent?.files ?? []
  if (message === '' && images.length + files.length === 0) return { ok: true }
  // A call that names how it is sent and no level passes the level as nothing.
  const level = publish ?? undefined
  // Where a session works is its Start's: none moves into the project's folder, nor out of it.
  if (level !== undefined && (!isPublishPick(level) || level === 'folder')) return { ok: false, error: 'unknown publish level' }
  const options = sent?.options
  // The session's options whole, as its box holds them: a level a session was started with (`publish`) goes too.
  if (options !== undefined && !isRunOptions(options)) return { ok: false, error: 'Options are one slice per module.' }
  const id = typeof sent?.id === 'string' && sent.id !== '' ? sent.id : undefined
  const later = sent?.later === true
  const cwd = await resolveProjectPath(projectId)
  if (!cwd || !agentId || !isRunId(agentId)) return { ok: false, error: 'unknown session' }
  const elsewhere = await startedElsewhere(projectId, agentId)
  if (elsewhere) return elsewhere
  // Every level, Commit on, is for a run's own branch: one that works in the project's folder has only the person's.
  if (takesBranch(level) && worksInFolder((await contextRun(projectId, agentId))?.options)) return { ok: false, error: 'This session works in the project’s folder: “When it finishes” beyond it takes a session on a branch of its own.' }
  // Who sent it goes with it, and who changed the session's "When it finishes" with it goes in its log.
  const by = callerPerson()
  if (level !== undefined) await noteOnRun(projectId, cwd, agentId, { act: pickedAct(level), ...byField(by) })
  return sayToRun(projectId, cwd, agentId, { kind: 'message', text: message, ...(level !== undefined ? { publish: level } : {}), ...(id !== undefined ? { id } : {}), ...(later ? { later: true as const } : {}), ...(images.length > 0 ? { images } : {}), ...(files.length > 0 ? { files } : {}), ...(options !== undefined ? { options } : {}), ...byField(by) })
}

/**
 * Take back a message sent to a working run that the agent has not read yet (Cancel and edit):
 * the person edits it instead. One the agent already read stays read.
 */
export async function withdrawMessage(projectId: string, agentId: string, id: string): Promise<SteerResult> {
  if (typeof id !== 'string' || id === '') return { ok: false, error: 'unknown message' }
  const cwd = await resolveProjectPath(projectId)
  if (!cwd || !isRunId(agentId)) return { ok: false, error: 'unknown session' }
  return sayToRun(projectId, cwd, agentId, { kind: 'cancel', id })
}

/**
 * With `messageId`, send that queued message at the agent's next step. With no id, hurry messages
 * already handed over by letting the agent's current work continue in the background.
 */
export async function sendNow(projectId: string, agentId: string, messageId?: string): Promise<SteerResult> {
  if (messageId !== undefined && (typeof messageId !== 'string' || messageId === '')) return { ok: false, error: 'unknown message' }
  const cwd = await resolveProjectPath(projectId)
  if (!cwd || !isRunId(agentId)) return { ok: false, error: 'unknown session' }
  return sayToRun(projectId, cwd, agentId, { kind: 'now', ...(messageId !== undefined ? { id: messageId } : {}) })
}

/**
 * Stop one task of a working run (its ■): a command its agent left in the background, or a
 * subagent, by the id its driver said it by. The agent is told, and goes on.
 */
export async function stopTask(projectId: string, agentId: string, task: string): Promise<SteerResult> {
  if (typeof task !== 'string' || task === '') return { ok: false, error: 'unknown task' }
  const cwd = await resolveProjectPath(projectId)
  if (!cwd || !isRunId(agentId)) return { ok: false, error: 'unknown session' }
  return sayToRun(projectId, cwd, agentId, { kind: 'stop-task', task })
}

/**
 * The body of the worktree-removing write (#1032): resolve the project and refuse when it has no
 * local path, then remove under the run's lock.
 */
async function withWorktreeRemoval<T>(projectId: string, agentId: string, remove: (cwd: string) => Promise<T>): Promise<T | { ok: false; error: string }> {
  const cwd = await resolveProjectPath(projectId)
  if (!cwd) return { ok: false, error: 'this project has no local path on this server' }
  // Under the run's lock: a second Delete of the same run, pressed while the first is at work,
  // finds what the first left and acts on that.
  return withAgentLock(agentLockKey(cwd, agentId), () => remove(cwd))
}

/**
 * Delete a session (#1032): remove it from the dashboard, records and all — the sibling of
 * git-branches' Remove worktree, and the one destructive-of-history action, so its surface confirms
 * first. What goes and what stays (its checkout and its record go, its branch and their commits
 * stay) is its host's (`RunHost.delete`); this adds only the agent lock around it.
 */
export async function sendDeleteAgent(projectId: string, agentId: string): Promise<DeleteAgentResult> {
  return withWorktreeRemoval(projectId, agentId, async cwd => {
    try {
      const run = await runRefAt(projectId, cwd, agentId)
      const host = await runHostOf(run)
      if (!host.delete) return { ok: false, error: `A session on ${host.label} is not deleted from here.` }
      await host.delete(run)
      // Its pin goes with it, whoever pinned it; one that could not be written is no reason to say the session is still there.
      await contextPreferences().unpinDeleted(agentId).catch(() => {})
      return { ok: true }
    } catch (err) {
      return { ok: false, error: errorMessage(err) }
    }
  })
}

/**
 * Start a run in the project (#405, #1774): the project's own `start` hook line, reached through
 * the daemon's wired `startAgent`. Answers the id of the run the hook began, or why there is none: a project without the
 * line cannot start a run from here.
 */
export async function sendStart(projectId: string, prompt: string, options: StartAgentOptions = {}): Promise<StartAgentResult> {
  // Throws on an unwired context (D3): there is one host and it wires everything, so "not
  // enabled on this server" stopped being a state a request can find.
  const startAgent = contextStartAgent()
  const text = prompt.trim()
  if (text === '' && (options.images ?? []).length + (options.files ?? []).length === 0) return { ok: false, error: 'a prompt, an image or a file is required' }
  return startAgent(text, options, projectId)
}

/**
 * Open a project in the OS file manager or an editor (#490). Localhost-only: the daemon
 * spawns a local command against the project's own registered path. A project with no folder
 * here returns an error rather than spawning anything.
 *
 * With a `agentId` it opens that session's own checkout instead (#798) — the whole point of
 * opening it is to look at what the agent is doing, which is not in the project's tree.
 */
export async function sendOpenInApp(projectId: string, target: OpenTarget, agentId?: string): Promise<OpenResult> {
  const cwd = agentId ? await resolveAgentPath(projectId, agentId) : await resolveProjectPath(projectId)
  if (!cwd) return { ok: false, error: 'this project has no local path on this server' }
  // #727: honour the stored editor preference; absent falls back to $OPENAGENT_EDITOR, then `code`.
  const editor =
    target === 'editor' ? (await contextPreferences().read().catch((): Preferences => ({}))).editor : undefined
  return openInApp(cwd, target, undefined, editor)
}
