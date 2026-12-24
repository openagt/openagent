import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { CircleAlert, TriangleAlert } from 'lucide-react'
import type { Attention, RunOptions } from '@openagt/hooks'
import type { ProjectSummary, PublishPick } from '../../src/index.js'
import { onStartCheck } from '../rpc/projects.js'
import { useWorksIn } from '../lib/use-works-in.js'
import { usePreferences } from '../lib/preferences.js'
import { useLauncherPicks } from '../lib/launcher-picks.js'
import { useSessionDefaults } from '../lib/session-defaults.js'
import { hostTarget, useRunHosts, useSelectedHost } from '../lib/run-hosts.js'
import type { StartPicks } from '../lib/started-from.js'
import { useStartAgent } from '../lib/use-start-agent.js'
import { useProjectLauncher } from '../lib/use-project-launcher.js'
import { useLoaded } from '../lib/use-async.js'

import { promptWithContext } from '../lib/use-context-set.js'
import { keepDraft, keepDraftAttachments, stashPendingDraft } from '../lib/draft-handoff.js'
import { splitAttachments } from '../lib/attachments.js'
import { AutoMenu, autoPickIn, autoSaid, levelsWithFolder, useAutoLevels } from './AutoMenu.js'
import { Button } from './ui/button.js'
import { Composer, type ComposerHandle } from './Composer.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { shortcut } from '../lib/shortcut.js'
import { useIsMobile } from '../lib/use-mobile.js'
import { InlineMarkdown } from './Markdown.js'
import { cn } from '../lib/utils.js'
import { useAttention } from '../lib/use-attention.js'
import { RunSetupSteps, attentionKey } from './Attention.js'



// Start a run in the selected project (#405): a free-text box, where `/` lists the project's
// commands, and Start (posted over `sendStart`), which the daemon hands to the computer's run host
// (#2394). The editor + control row are the shared Composer (#721); this form owns the submit.
// What would stop the run (a coding agent not installed or logged out) is said before the Start,
// from the check of the host the run goes to: this computer's, or the one picked in "Runs on". What
// a press fixes is a step, as a module's item about the run says it in the check's place (connecting
// GitHub, connecting the agent), numbered in one card with its press (his pick A, 2026-12-18), not
// a red error; what no press fixes, a line of its own. All of it is said
// above the box, over the page, where the Start's own line is: the box does not move when it
// comes or goes. On the Overview it is said under the box's row, in the page's flow, so it hides
// none of the cards under it; and a step the "Set up OpenAgent" card above shows is said there alone.
// The Context picker (#439/#314) gives the run files to look at: the picked files ride the prompt as
// one `Context:` line at its end.
// Under the box, one button opens one menu (BoxMenu.tsx): where the session works (the projects
// module's list), the coding agent, its model and effort, and the session's setup, every pick the
// modules' (`composer.control`), which go with the Start in its run options, and "Runs on", where
// the Start goes. The form adds its own row to the setup, "When it finishes": what the agent does
// by itself then (the Auto level): Off, or the project's own folder in its place where the session
// can work there (#2963), then the levels the modules offer (`composer.auto`), then Open PR and
// Merge on green where the project has a git host. The level goes with the Start; Off and the folder
// send none. Every level from Commit on takes a branch of its own.
// Every pick is the session's alone (#3072). Where it picks nothing the menu shows what its profile
// starts a session with, which is also what the daemon starts it with: the project's folder where
// it is offered and the profile says no level, else Commit, which pushes nothing, where it says none.
// With no project (`SESSIONS_ID`), the run starts in a folder of its own on this computer: the row
// says "No project", and nothing about a repository is offered, no branch. It has no file Context:
// it has no files of a project's to point at.
export function StartAgentForm({
  projectId,
  projectName,
  onAgentStarted,
  files,
  context,
  addContext,
  removeContext,
  toggleContext,
  onPickProject,
  onOverview = false,
}: {
  projectId: string
  /** The box is the Overview's: as wide as the page's cards, whose edges it stands on, where the launcher's is a session's message box's. */
  onOverview?: boolean
  /** Another project, or no project, was picked for the session: the launcher opens its "New agent session" page, the Overview shows that project's. */
  onPickProject: (projectId: string) => void
  /** The project's name, for the row above the box; absent until the projects are read. */
  projectName?: string | null | undefined
  /** `runsOn` names the host a run on one beside this computer goes to, for the "runs on <host>" marker. */
  onAgentStarted?: ((intent: string, agentId: string, runsOn?: string, picks?: StartPicks) => void) | undefined
  /** The project's files for the `#` picker (#504), owned by the shell. */
  files: string[]
  /** The Context set, shared with the Files pane's tree (#492), owned by the shell. */
  context: Set<string>
  /** Add a path to the Context (from an `@`/`#` mention). */
  addContext: (path: string) => void
  /** Drop a path from the Context when its `@`/`#` chip leaves the editor (#948). */
  removeContext: (path: string) => void
  /** Toggle a path in the Context (a project's checkbox, a file's cross). */
  toggleContext: (path: string) => void
}) {
  const [note, setNote] = useState<string | null>(null)
  const { busy, error, reset, start } = useStartAgent()
  const composerRef = useRef<ComposerHandle>(null)
  const phone = useIsMobile()
  // A refused start gives the prompt the focus once the box is on again, however Start was pressed:
  // the prompt is fixed and sent again from the keyboard.
  const [refused, setRefused] = useState(false)
  useEffect(() => {
    if (!refused || busy) return
    setRefused(false)
    composerRef.current?.focus()
  }, [refused, busy])
  const preferences = usePreferences()
  const launcher = useProjectLauncher(projectId)
  const noProject = projectId === SESSIONS_ID
  // What was picked for this session alone, and what its profile starts it with where nothing was.
  const [{ options, publish }, setPicks] = useLauncherPicks(projectId)
  const setOptions = useCallback((next: RunOptions) => setPicks({ options: next }), [setPicks])
  const defaults = useSessionDefaults(options.profiles?.profile)
  // What the box holds, so another project picked takes the prompt along to its page.
  const typed = useRef('')
  const pickProject = (id: string) => {
    if (id === projectId) return
    if (typed.current.trim()) stashPendingDraft(typed.current)
    onPickProject(id)
  }

  // A host the project's modules bring, picked in "Run on" (a CI runner): the start names
  // it by its id, and the daemon starts the run there.
  const host = hostTarget(useRunHosts(noProject ? null : projectId), useSelectedHost())
  // What would stop a run these picks start on this computer, as the modules say it (`app.attention`):
  // said above the box, each with its fix. A host beside this computer says what stops a run there itself, in its check.
  // Asked again at once when one of their presses ran (an account added), not at the next poll.
  const [fixed, setFixed] = useState(0)
  // Where the run would work, as the daemon will decide it: read again as a pick changes it. Not known yet (`undefined`), nothing
  // is asked about the run: what stops one on a branch of its own (no account to publish as) may not stop this one.
  // The level that decides it: picked for this session, else its profile's.
  const chosen = publish ?? defaults?.publish
  const worksIn = useWorksIn(noProject || host ? null : projectId, options, chosen)
  const place = worksIn?.place
  // The project's own folder is the first pick of "When it finishes" where the session can have it: a project's, on this
  // computer, with nothing picked that takes a branch of its own (`why`). While that is read, as it is most often.
  const folderOffered = !noProject && !host && worksIn !== null && worksIn?.why === undefined
  const asked: RunOptions = place === 'folder' ? { ...options, 'git-branches': { ...options['git-branches'], worksIn: place } } : options
  const placed = worksIn !== undefined
  const attention = useAttention(projectId, host || !placed ? undefined : asked, fixed)
  // A project with no remote can publish nothing: its picks stop at the commit.
  const remote = launcher?.remote ?? true
  // The project as a place is given it, once the launcher is read: whether it has a remote is what a
  // module tells its levels by. With no project the level is for the session's copies of repos,
  // whatever host each is on: every level is offered.
  const autoProject = !noProject && launcher ? { id: projectId, name: projectName ?? projectId, ...(remote ? { remote: launcher.address ?? 'origin' } : {}) } : undefined
  const moduleLevels = useAutoLevels(projectId, autoProject)
  const levels = folderOffered ? levelsWithFolder(moduleLevels) : moduleLevels
  const publishPick = autoPickIn(chosen, levels, place)
  // This session's alone: a level from Commit on takes a branch of its own, the folder none (`works-in.ts`).
  const pickPublish = (pick: PublishPick) => setPicks({ publish: pick })

  // Asked again at each change of the picks, and once what the modules said would stop the run is
  // fixed: the host's own check says what is still in the way. Not as the modules' word first comes
  // in, which only found what stops it: the check was asked twice on every load. Nor before what the
  // session starts with is read, for the same reason: another default is another run to check.
  const runItems = (attention ?? []).filter(item => item.scope === 'run').length
  // The check's lines a module's item about the run says in its own words, with its press: said once, as the item ("Connect GitHub").
  const answered = new Set((attention ?? []).flatMap(item => (item.kind === 'setup' && item.scope === 'run' && item.problem !== undefined ? [item.problem] : [])))
  const fixes = useTimesFewer(runItems)
  const readiness = useLoaded(defaults && (host || placed) ? () => (host ? onStartCheck(projectId, options, host.id) : onStartCheck(projectId, asked)) : null, null, [projectId, JSON.stringify(asked), JSON.stringify(defaults), placed, fixes, host?.id])
  // What the menu button's hover says of the form's own row with the menu shut; the modules' rows say theirs.
  const setupSaid = autoSaid(publishPick, levels)

  // While the start is asked for, the form says nothing of it: the run's page, a moment later, says
  // what goes on in its log's last row ("Starting Claude Code").
  const submit = async (text: string, { attachments }: { attachments: string[] }) => {
    setNote(null)
    const result = await start(projectId, promptWithContext(text, noProject ? [] : [...context]), {
      ...splitAttachments(attachments),
      ...(Object.keys(options).length > 0 ? { options } : {}),
      // Picked for this session, else the daemon takes its profile's.
      ...(publish !== undefined ? { publish } : {}),
      ...(host ? { host: host.id } : {}),
    })
    if (result) {
      // Show the run in the Runs rail immediately (#405): its tool writes the run's card a beat
      // later, so seed an optimistic row with the typed prompt until the real one takes over.
      // A run on a host carries the host's label, so the view can mark where it executes.
      // What this page says goes with it, for the run's page until the run's record says it.
      // The box keeps the words until the move has taken its picture of them; its draft goes with the page.
      void carryBox(() => {
        keepDraft(`launcher:${projectId}`, '')
        keepDraftAttachments(`launcher:${projectId}`, [])
        onAgentStarted?.(text, result.agentId, host?.label, {
          ...(Object.keys(asked).length > 0 ? { options: asked } : {}),
          publish: publishPick,
          ...(attachments.length > 0 ? { attachments } : {}),
        }) // select the run we just started (#761)
      }).finally(() => composerRef.current?.clear())
      setPicks(null)
    } else setRefused(true)
  }

  // A pick changed after a refused start (where it works, the coding agent, the host, the level): the refusal was of the
  // picks before, and is dropped, as an edit of the text drops it (#948).
  const picked = JSON.stringify([asked, place ?? null, publishPick, host?.id ?? null])
  const refusedWith = useRef<string | null>(null)
  useEffect(() => {
    if (!error) refusedWith.current = null
    else if (refusedWith.current === null) refusedWith.current = picked
    else if (refusedWith.current !== picked) reset()
  }, [picked, error, reset])

  const loaded = (label: string, replaced: boolean) => {
    reset()
    setNote(replaced ? `${label} loaded over your draft — undo (${shortcut('Z')}) brings the draft back` : `${label} loaded — review or edit, then Start`)
  }

  return (
    // The width and the padding of an agent's message box (`AgentComposer.tsx`): the box is in the
    // same place on both pages. On the Overview it is the page's column, as its cards are.
    <form onSubmit={e => e.preventDefault()} className={cn('@container w-full', !onOverview && 'mx-auto max-w-3xl px-4 pt-2 pb-4')}>
      <Composer
        // A box of its own per project, so the prompt carried over from the picker lands in it (below).
        key={projectId}
        ref={composerRef}
        draftKey={`launcher:${projectId}`}
        // The page is the prompt, so typing goes there at once; not on a phone, where the keyboard would rise over the page.
        autoFocus={!phone}
        files={files}
        addContext={addContext}
        removeContext={removeContext}
        controlBox={{ in: 'launcher', projectId, options, defaults: defaults?.options, onChange: setOptions, worksIn: place, busy, pickProject: id => pickProject(id ?? SESSIONS_ID) }}
        // The form's row of the menu's "This session", after the modules': what becomes of the work.
        setup={{
          said: setupSaid,
          lines: (
            <>
              <AutoMenu publish={publishPick} levels={levels} onPublish={pickPublish} note={worksIn?.why} />
            </>
          ),
        }}
        // The files picked for the message (a `#`, the Files pane), as chips in the box.
        {...(noProject ? {} : { attached: [...context], onDetach: toggleContext })}
        onSubmit={submit}
        onPromptChange={value => {
          typed.current = value
          if (!value.trim() && note) setNote(null)
          // Editing after a failed start: the red error described the old attempt, drop it (#948).
          if (error) reset()
        }}
        onLoaded={loaded}
        busy={busy}
        submitLabel="Start agent"
        submitBusyLabel="Starting…"
        // Feedback right where the action is (#948): above the box, over the page, so the box never moves.
        // On the Overview under the box's row: the page's own line is right above the box.
        notesUnder={onOverview}
        notes={
          <>
            {/* A start that hit what the check says says nothing the boxes below do not. */}
            {error && !readiness?.problems.length && <Refusal {...said(error)} />}
            {/* What the host's check says its agent's own fix is for, a module's item about the run says, with its press. */}
            {readiness?.problems
              .filter(problem => !(problem === readiness.fix?.problem && runItems > 0) && !answered.has(problem))
              .map(problem => (
                <Refusal key={problem} {...said(problem)} />
              ))}
            {onOverview && !preferences.onboardingDismissed ? (
              <OverviewSetupSteps items={attention ?? []} projectId={projectId} onFixed={() => setFixed(n => n + 1)} />
            ) : (
              <RunSetupSteps items={attention ?? []} projectId={projectId} onFixed={() => setFixed(n => n + 1)} />
            )}
            {/* Two sessions in one folder edit the same files, as two of the person's own would: said, never decided for them. */}
            {place === 'folder' && worksIn?.others !== undefined && (
              <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-[color-mix(in_oklab,var(--color-warning)_8%,var(--color-background))] px-3 py-2 text-sm text-foreground">
                <span className="flex min-w-0 flex-1 basis-64 items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                  {worksIn.others === 1 ? 'Another session is working in the project’s folder.' : `${worksIn.others} other sessions are working in the project’s folder.`}
                </span>
                <Button type="button" size="sm" variant="outline" className="max-md:h-11" disabled={busy} onClick={() => pickPublish('commit')}>
                  Commit on its own branch
                </Button>
              </div>
            )}
            {readiness?.warnings.map(warning => (
              <p key={warning} role="alert" className="flex items-start gap-2 rounded-lg bg-[color-mix(in_oklab,var(--color-warning)_8%,var(--color-background))] px-3 py-2 text-sm text-foreground">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                {/* One flex item: the sentence's code marks flow in it as words do. */}
                <span className="min-w-0">
                  <InlineMarkdown text={warning} />
                </span>
              </p>
            ))}
            {note && !error && <p role="status" className="px-2 text-xs text-muted-foreground">{note}</p>}
          </>
        }
      />
    </form>
  )
}

/**
 * The items about the run to start, on the Overview while its "Set up OpenAgent" card is there: a
 * step the card shows (one of its items about this computer) is said there, with its press, so the
 * item about the run that says it again ("Connect GitHub", by its `step`) is left out.
 */
function OverviewSetupSteps({ items, ...line }: { items: readonly Attention[]; projectId: string; onFixed: () => void }) {
  const card = useAttention(null)
  const steps = new Set((card ?? []).flatMap(item => (item.kind === 'setup' && item.scope === 'computer' ? [attentionKey(item)] : [])))
  // Until the card has read its steps, as it draws none, one that may be among them waits too, rather than come and go.
  const shown = items.filter(item => item.step === undefined || (card !== null && !steps.has(attentionKey({ ...item, id: item.step }))))
  return <RunSetupSteps items={shown} {...line} />
}

/**
 * Starting a run carries the box from this page to its place on the run's page in one movement: the
 * browser's own view transition, the box named the same on both (`composer`, Composer and
 * tailwind.css), and the words in it the same as the run's first message (`words`). Under reduced
 * motion, or where the browser has none, the page just changes. Settles once the move is over.
 */
function carryBox(update: () => void): Promise<void> {
  if (typeof document.startViewTransition !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update()
    return Promise.resolve()
  }
  const root = document.documentElement
  root.classList.add('carrying-box')
  return document.startViewTransition(() => flushSync(update)).finished.finally(() => root.classList.remove('carrying-box'))
}

/**
 * Why no run starts, or would not, above the message box: what is wrong in one line, then smaller
 * what to do about it, and the press that does it. The tint and the mark say it is wrong; the words are the
 * text's own colour, which reads on the tint. Opaque, since it lies over the page.
 */
function Refusal({ title, detail, actions }: { title: ReactNode; detail?: ReactNode | undefined; actions?: ReactNode | undefined }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg bg-[color-mix(in_oklab,var(--color-danger)_8%,var(--color-background))] px-3 py-2 text-foreground">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="text-sm font-medium">{title}</p>
        {detail !== undefined && (
          <>
            {' '}
            <p className="mt-0.5 text-xs">{detail}</p>
          </>
        )}
        {/* Its presses are a finger's 44 on a phone, as every press there is. */}
        {actions !== undefined && <div className="mt-2 flex flex-wrap items-center gap-2 text-foreground max-md:[&_button]:h-11">{actions}</div>}
      </div>
    </div>
  )
}

/**
 * A line said whole, as a title and what follows it: split after its first sentence, when that
 * sentence is short enough to read as one. A daemon's words come as one line, with
 * the names and commands in it in backticks: drawn as code, as the chat draws them.
 */
function said(line: string): { title: ReactNode; detail?: ReactNode } {
  const end = line.search(/\.\s+(?=[A-Z`@])/)
  if (end <= 0 || end > 140) return { title: <InlineMarkdown text={line} /> }
  return { title: <InlineMarkdown text={line.slice(0, end + 1)} />, detail: <InlineMarkdown text={line.slice(end + 1).trim()} /> }
}

/** How many times `count` went down since the form was drawn: what stopped the run fixed, not more of it found. */
function useTimesFewer(count: number): number {
  const seen = useRef({ count, fewer: 0 })
  if (count < seen.current.count) seen.current.fewer++
  seen.current.count = count
  return seen.current.fewer
}
