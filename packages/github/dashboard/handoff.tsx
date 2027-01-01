import { ExternalLink, GitMerge, GitPullRequest, GitPullRequestArrow, GitPullRequestClosed, GitPullRequestDraft, Wrench } from 'lucide-react'
import type { ModuleHost, UiActionAt, UiActionResult, UiOffer } from '@openagt/ui/module'
import { server, type Carries, type PrHandoff } from './calls.js'

// The pull request presses of an ended session's work, in the bar above its message box
// (`chat.handoff`), for the session's own checkout and for each of its copies of repos (`repo`): Open
// PR, with a draft under its arrow, the push that brings an open request the newer commits, and
// its merge, after its fix while it has a conflict or a failed check that no press asked the
// agent to fix yet. What the branch holds and the presses that keep the work on this computer or publish
// its branch are git-branches'; Open PR comes before its Publish branch, which pushes the same
// branch without a request.
//
// Opening a request puts the session's work on GitHub under the person's account, so it is a
// deliberate press, and its word says it has not happened yet. Once a request exists it is not
// offered again: the bar names it. What is offered is what it still needs (`../src/handoff.ts`),
// and under the arrow of an open one its page on GitHub and its Close, asked first.

/** The presses, by the action that offers each. */
export type PressId = 'open-pr' | 'draft-pr' | 'update-pr' | 'fix-pr' | 'merge-pr' | 'pr-page' | 'close-pr'

/** A session, or one of its copies of repos (`repo`), or one of the requests it opened before its last (`pr`, by its number), as the bar names it. */
type WorkOn = { projectId: string; sessionId: string; repo?: string; pr?: number }

/** What each press offers now, for what was read of the session's request; a press left out is not offered. */
export function prPresses(read: PrHandoff): Partial<Record<PressId, UiOffer>> {
  const pr = read.pr
  const opened = pr?.state === 'OPEN' ? openPrPresses(pr) : {}
  if (read.armed && pr) return { 'merge-pr': { noteOnly: true, note: `PR #${pr.number} merges when its checks pass.` }, ...opened }
  if (read.update) return { 'update-pr': { note: 'commits not in the PR yet', rank: 20 }, ...opened }
  // Its fix first, its merge after it under the arrow, with no words beside the fix: who merges is said in the merge's hover.
  const onIt = read.merge && pr && read.fix ? { 'fix-pr': fixPress(read.fix), ...opened } : opened
  // It conflicts: its merge is shown, greyed, and its hover says why.
  if (read.merge && pr && read.conflictsWith !== undefined) return { 'merge-pr': { disabled: true, title: `Can't merge: conflicts with ${read.conflictsWith}`, rank: 20 }, ...onIt }
  if (read.merge && pr && read.mergeOnGithub) {
    // No account here may merge: the press is GitHub's page of the request, and the bar says why.
    const { 'pr-page': _page, ...rest } = onIt
    return { 'merge-pr': { label: 'Merge on GitHub', href: pr.url, ...(read.fix ? {} : { note: read.mergeOnGithub.note }), title: read.mergeOnGithub.why, rank: 20 }, ...rest }
  }
  if (read.merge && pr) {
    const as = read.mergeAs !== undefined ? ` as @${read.mergeAs}` : ''
    return { 'merge-pr': { title: `Merges PR #${pr.number}${as} now, or once its checks pass`, ...(read.mergeAs !== undefined && !read.fix ? { note: `merges as @${read.mergeAs}` } : {}), rank: 20 }, ...onIt }
  }
  const open = read.open
  if (!open) return {}
  return {
    'open-pr': { title: `${open.pushed ? 'Opens' : 'Pushes the branch and opens'} a pull request for ${open.branch}`, rank: 30, ...(open.carries ? carriesNote(open.carries) : {}) },
    'draft-pr': { rank: 40 },
  }
}

/** The press that asks the agent to fix its request: its conflict, its failed checks, or both, as its words and its hover say. */
function fixPress(fix: NonNullable<PrHandoff['fix']>): UiOffer {
  const checks = fix.failed === 1 ? 'the failed check' : 'the failed checks'
  const what = fix.conflictsWith !== undefined && fix.failed > 0 ? `the conflict with ${fix.conflictsWith} and ${checks}` : fix.conflictsWith !== undefined ? `the conflict with ${fix.conflictsWith}` : checks
  const label = fix.conflictsWith !== undefined && fix.failed > 0 ? 'Fix PR' : fix.conflictsWith !== undefined ? 'Fix conflict' : 'Fix checks'
  return { label, title: `Asks the agent to fix ${what}`, rank: 10 }
}

/**
 * What an open request offers under the arrow, after what it still needs: its page on GitHub, and
 * its Close, in the danger colour and asked first, since its review and its checks go with it.
 */
function openPrPresses(pr: NonNullable<PrHandoff['pr']>): Partial<Record<PressId, UiOffer>> {
  const repo = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(pr.url)?.[1]
  const named = [pr.title !== '' ? `“${pr.title}”` : `PR #${pr.number}`, repo !== undefined ? ` on ${repo}` : ''].join('')
  return {
    'pr-page': { href: pr.url, rank: 60 },
    'close-pr': {
      danger: true,
      rank: 70,
      confirm: { title: `Close PR #${pr.number}?`, description: `${named} is closed without merging. Its branch stays; you can reopen it on GitHub.`, confirmLabel: 'Close PR', danger: true },
    },
  }
}

/**
 * What a request would carry beyond the session's own work, beside the press that opens it: the session
 * started from a branch of this computer, and that branch's own unlanded commits go up with it.
 * Said, never blocked: the request is still one press, and this is where a person sees before it
 * that it takes more than this session's changes.
 */
function carriesNote(carries: Carries): Pick<UiOffer, 'note' | 'title'> {
  const base = /^[0-9a-f]{40}$/.test(carries.base) ? 'the main branch' : carries.base.replace(/^origin\//, '')
  const files = `${carries.files} file${carries.files === 1 ? '' : 's'}`
  const commits = `${carries.commits} commit${carries.commits === 1 ? '' : 's'}`
  return { note: `${files} differ${carries.files === 1 ? 's' : ''} from ${base}`, title: `Compared with ${base}, this branch has ${commits} · ${files} · +${carries.insertions} −${carries.deletions}: this session's work and that of the branch it started from.` }
}

/**
 * The read of each session's request still on its way, which every press that asks meanwhile shares: the
 * bar asks each at once. Only while it is on its way: a bar asked again as the request moves (it
 * conflicts now) must not be answered by the read from before.
 */
const shared = new Map<string, Promise<PrHandoff>>()

/** What the bar offers for the session's request, or a copy's: one read shared by the presses that ask while it is on its way. */
function readPresses(host: ModuleHost, on: WorkOn): Promise<PrHandoff> {
  const key = keyOf(on)
  const known = shared.get(key)
  if (known) return known
  const read = server(host).pullRequest(on.projectId, { sessionId: on.sessionId, ...whichOf(on) })
  shared.set(key, read)
  const done = () => void (shared.get(key) === read && shared.delete(key))
  read.then(done, done)
  return read
}

/** What a press answered: the request it acted on is read anew. */
function pressed(on: WorkOn, answer: UiActionResult): UiActionResult {
  shared.delete(keyOf(on))
  return answer
}

const keyOf = (on: WorkOn) => `${on.projectId}\n${on.sessionId}\n${on.repo ?? ''}\n${on.pr ?? ''}`

/** One press: offered as {@link prPresses} says, for the session's request as it is read now. */
function press(id: PressId, action: Omit<UiActionAt<'chat.handoff'>, 'place' | 'id' | 'offer'>): UiActionAt<'chat.handoff'> {
  return { place: 'chat.handoff', id, ...action, offer: async (host, on) => prPresses(await readPresses(host, on))[id] }
}

const repoOf = (on: WorkOn) => (on.repo !== undefined ? { repo: on.repo } : {})

/** Which request a press is about: a copy's (`repo`), or an earlier one of the session's (`pr`); none for the session's own. */
const whichOf = (on: WorkOn) => ({ ...repoOf(on), ...(on.pr !== undefined ? { pr: on.pr } : {}) })

/** The bar's pull request presses. */
export const handoffActions: UiActionAt<'chat.handoff'>[] = [
  press('open-pr', { label: 'Open PR', busyLabel: 'Opening PR…', icon: GitPullRequest, run: async (host, on) => pressed(on, await server(host).openPr(on.projectId, { sessionId: on.sessionId, ...repoOf(on) })) }),
  press('draft-pr', { label: 'Create draft PR', busyLabel: 'Opening PR…', icon: GitPullRequestDraft, run: async (host, on) => pressed(on, await server(host).openPr(on.projectId, { sessionId: on.sessionId, ...repoOf(on), draft: true })) }),
  press('update-pr', { label: 'Update PR', busyLabel: 'Updating PR…', icon: GitPullRequestArrow, run: async (host, on) => pressed(on, await server(host).updatePr(on.projectId, { sessionId: on.sessionId, ...repoOf(on) })) }),
  press('fix-pr', {
    label: 'Fix PR',
    busyLabel: 'Asking…',
    icon: Wrench,
    run: async (host, on) => {
      const pr = (await readPresses(host, on)).pr
      if (!pr) return { ok: false, error: 'This session has no pull request to fix.' }
      return pressed(on, await server(host).fixPr(on.projectId, { sessionId: on.sessionId, url: pr.url }))
    },
  }),
  press('merge-pr', { label: 'Merge PR', busyLabel: 'Merging…', icon: GitMerge, run: async (host, on) => pressed(on, await server(host).mergePr(on.projectId, { sessionId: on.sessionId, ...whichOf(on) })) }),
  press('pr-page', { label: 'Open on GitHub', icon: ExternalLink }),
  press('close-pr', { label: 'Close PR', busyLabel: 'Closing PR…', icon: GitPullRequestClosed, run: async (host, on) => pressed(on, await server(host).closePr(on.projectId, { sessionId: on.sessionId, ...whichOf(on) })) }),
]
