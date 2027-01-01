import { Archive, GitBranchPlus, GitCommitHorizontal, GitMerge, Undo2, Upload } from 'lucide-react'
import type { ModuleHost, UiActionAt, UiActionResult, UiOffer } from '@openagt/ui/module'
import type { Handoff } from '../src/handoff.js'
import { forgetHandoff, mainBranchName, readHandoff, server, type Pressed, type WorkOn } from './calls.js'

// The next steps of an ended session's work, in the bar above its message box (`chat.handoff`): for
// the session's own checkout, and for each of its copies of repos (`repo`). Each action says, through
// its offer, whether it is offered now and how, from what the branch holds (`../src/handoff.ts`).
//
// Uncommitted work comes before every other step: a push would be refused while the checkout is
// unclean, and a merge would leave the newest work behind. The work is named, and the agent is
// asked to commit it: it knows what it changed and writes the message, and nothing is committed on
// its behalf. A branch with no remote reaches the project's own folder by a merge on this computer,
// and a copy of a repo with no remote goes back to the folder it was copied from. A branch with a
// remote is published, by a push: what goes further, a pull request, is the git host's module's,
// whose press comes first where it has one, this one then under its arrow. A session that changed
// nothing offers nothing: silence says it. A reason is said only where something was left behind
// the person may act on.
//
// Commits never published wait on the person ("Needs push") until they go somewhere, or the
// person discards them (`set-aside`): the work then waits on nobody, and stays as it is, its
// branch, its commits and its steps, should they want it after all. A commit made since is new
// work, and waits again.

/** The steps, by the action that offers each. */
export type StepId = 'commit' | 'discard' | 'merge' | 'only-add' | 'push' | 'set-aside'

/** What each step offers now, for what the branch holds; a step left out is not offered. */
export function nextSteps(handoff: Handoff | null, repo?: string): Partial<Record<StepId, UiOffer>> {
  if (!handoff) return {}
  // Merged into the project's main branch on this computer: the work is in, and its branch went with it.
  if (handoff.landed) return { merge: { noteOnly: true, note: 'Merged into the main branch.' } }
  const paths = handoff.pendingFiles ?? []
  // The project's own folder: the person's changes are there too, so none is said to be the session's, and nothing is offered to discard.
  if (handoff.inFolder) return paths.length > 0 ? { commit: { note: `${paths.length} ${paths.length === 1 ? 'file' : 'files'} changed in the project's folder.`, title: paths.join('\n'), rank: 10 } } : {}
  if (paths.length > 0) {
    return {
      commit: { note: `${namePending(paths)} left uncommitted.`, title: paths.join('\n'), rank: 10 },
      discard: {
        danger: true,
        rank: 90,
        confirm: {
          title: 'Discard the uncommitted changes?',
          description: `${namePending(paths)} ${paths.length === 1 ? 'is' : 'are'} reset to the last commit, and new files are deleted. This cannot be undone.`,
          confirmLabel: 'Discard',
          danger: true,
        },
      },
    }
  }
  // A branch the session's own tool deleted because it held nothing is no loss, so it too is silent.
  if (!handoff.exists) return handoff.unchanged ? {} : { push: { noteOnly: true, note: 'The branch no longer exists: nothing to publish.' } }
  // Commits that undo each other: there is work, and none of it is left to take. Said, so the missing press does not read as a fault.
  if (handoff.empty) return handoff.commits.length > 0 ? { push: { noteOnly: true, note: `Nothing to ${handoff.hasRemote ? 'publish' : 'merge'}: the commits cancel out.` } } : {}
  const main = mainBranchName(handoff.base)
  // The main branch already has the work: there is no step left, with a remote or without one.
  // A copy with no remote is merged into the folder it was copied from: the row names the repo, the hover the folder.
  if (handoff.merged) {
    const folder = handoff.copiedFrom?.path
    return { merge: folder !== undefined ? { noteOnly: true, note: 'Merged into the original folder.', title: `Merged into the main branch of ${folder}` } : { noteOnly: true, note: `Merged into ${main}.` } }
  }
  if (!handoff.hasRemote) {
    if (repo === undefined) return { merge: { note: `Not merged into ${main} yet.`, rank: 20 } }
    // A copy names the folder it was copied from; a repository the agent cloned into the session on its own names none, and its work stays there.
    const from = handoff.copiedFrom
    if (!from) return { merge: { noteOnly: true, note: 'No remote: the work stays in this copy.' } }
    // "Merge" brings the branch to that folder and merges it into the folder's main branch; "Only add the branch" is for a folder busy on another branch.
    return {
      merge: { note: from.hasBranch ? `In the original folder, not merged into ${main} yet.` : `Not merged into ${main} yet.`, title: `Merges ${handoff.branch} into ${main} in ${from.path}`, rank: 20 },
      ...(from.hasBranch ? {} : { 'only-add': { rank: 70 } }),
    }
  }
  // Published: where the handoff ends here. A pull request is the git host's module's step.
  if (handoff.pushed) return {}
  const push = { title: `Pushes the branch ${handoff.branch}`, rank: 60 }
  if (handoff.setAside) return { push, 'set-aside': { noteOnly: true, note: 'Discarded. The branch is kept.' } }
  return { push, 'set-aside': { title: 'Removes it from Waiting on human. The branch and its commits stay, so you can still publish them.', rank: 80 } }
}

/**
 * The uncommitted paths, worded for a one-line bar: the first couple named, the rest counted. The
 * full list is one hover away.
 */
function namePending(paths: readonly string[]): string {
  const shown = paths.slice(0, 2).join(', ')
  const rest = paths.length - Math.min(paths.length, 2)
  return rest > 0 ? `${shown} and ${rest} more` : shown
}

/** What a press answered, as the place takes it: the branch it acted on is read anew. */
function pressed(on: WorkOn, answer: Pressed): UiActionResult {
  forgetHandoff(on)
  return answer
}

/** One step's action: offered as {@link nextSteps} says, for the session's branch as it is read now. */
function step(id: StepId, action: Omit<UiActionAt<'chat.handoff'>, 'place' | 'id' | 'offer'>): UiActionAt<'chat.handoff'> {
  return {
    place: 'chat.handoff',
    id,
    ...action,
    // An earlier pull request's row offers that request's steps alone: the branch's are its last row's.
    offer: async (host: ModuleHost, on) => (on.pr !== undefined ? undefined : nextSteps(await readHandoff(host, on), on.repo)[id]),
  }
}

/** The bar's steps, the first offered being its press and the others under its arrow. */
export const handoffActions: UiActionAt<'chat.handoff'>[] = [
  step('commit', { label: 'Commit', busyLabel: 'Asking…', icon: GitCommitHorizontal, run: async (host, on) => pressed(on, await server(host).commit(on.projectId, { sessionId: on.sessionId })) }),
  step('merge', {
    label: 'Merge',
    busyLabel: 'Merging…',
    icon: GitMerge,
    run: async (host, on) =>
      pressed(on, on.repo === undefined ? await server(host).merge(on.projectId, { sessionId: on.sessionId }) : await server(host).bring(on.projectId, { sessionId: on.sessionId, repo: on.repo, merge: true })),
  }),
  step('only-add', { label: 'Only add the branch', busyLabel: 'Adding…', icon: GitBranchPlus, run: async (host, on) => pressed(on, await server(host).bring(on.projectId, { sessionId: on.sessionId, repo: on.repo ?? '' })) }),
  step('push', { label: 'Publish branch', busyLabel: 'Publishing…', icon: Upload, run: async (host, on) => pressed(on, await server(host).push(on.projectId, { sessionId: on.sessionId, ...(on.repo !== undefined ? { repo: on.repo } : {}) })) }),
  step('set-aside', { label: 'Discard', busyLabel: 'Discarding…', icon: Archive, run: async (host, on) => pressed(on, await server(host).setAside(on.projectId, { sessionId: on.sessionId, ...(on.repo !== undefined ? { repo: on.repo } : {}) })) }),
  step('discard', { label: 'Discard changes', busyLabel: 'Discarding…', icon: Undo2, run: async (host, on) => pressed(on, await server(host).discard(on.projectId, { sessionId: on.sessionId, ...(on.repo !== undefined ? { repo: on.repo } : {}) })) }),
]
