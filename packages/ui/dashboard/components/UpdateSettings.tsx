import { useEffect, useState } from 'react'
import { CheckCircle2, CircleArrowUp, LoaderCircle, RefreshCw } from 'lucide-react'
import { checkCheckoutUpdate, onCheckoutUpdate, onKeepLatest, setKeepLatest, startCheckoutUpdate, type CheckoutUpdate, type UpdateStep } from '../rpc/update.js'
import { usePolled } from '../lib/use-async.js'
import { reloadPage, useOutdatedPage } from '../lib/build-watch.js'
import { useAction } from '../lib/use-action.js'
import { useTeam } from '../lib/team.js'
import { noticeWords, useUpdateNotice } from '../lib/update-notice.js'
import { cn } from '../lib/utils.js'
import { Button } from './ui/button.js'
import { SettingsSection, ToggleRow } from './SettingsRows.js'
import { UpdateMark, WhatChanged } from './UpdateMark.js'

// Settings › Updates (#2452): an OpenAgent run from a git checkout says the commit it runs, and its
// owner's press updates it to origin's main, built beside the running one; the page then follows
// the build to its end, and its switch keeps the machine on origin's main by itself. An install from
// npm says its installer updates it. The page looks at origin's main as it opens, and offers the
// update only once a newer main is out: up to date, it says so and offers to look again.
// First, whether this page runs the build OpenAgent serves (#2637, `lib/build-watch.ts`). Opened, it
// sees the update the rail's gear marked (`lib/update-notice.ts`), which it says with what changed.

/** How often the page asks while an update goes, and while none does. */
const UPDATING_EVERY_MS = 2_000
const EVERY_MS = 60_000

/** Whether pressing builds something: a newer main is out, or the build of one failed and may be tried again. */
function offered(state: UpdateStep): boolean {
  return state.step === 'available' || (state.step === 'failed' && state.commit !== undefined)
}

/** Whether an update is under way. */
function going(state: UpdateStep | undefined): boolean {
  return state?.step === 'checking' || state?.step === 'building' || state?.step === 'restarting'
}

export function UpdateSettings() {
  const { team } = useTeam()
  // Read again often while it goes, so a tab that did not press sees it too.
  const [often, setOften] = useState(false)
  const { value: update, reload } = usePolled<CheckoutUpdate | null | undefined>(onCheckoutUpdate, undefined, often ? UPDATING_EVERY_MS : EVERY_MS, [])
  if (going(update?.state) !== often) setOften(!often)
  const { value: keep, reload: reloadKeep } = usePolled<boolean | null | undefined>(onKeepLatest, undefined, null, [])
  const { busy, error, run } = useAction()
  const looking = useAction()
  // The update the gear marked, said here while the page is open; and seen, so the mark goes.
  const notice = useUpdateNotice()
  const [seenUpdate, setSeenUpdate] = useState<{ from: string; to: string } | undefined>(undefined)
  const { from: updatedFrom, to: updatedTo } = notice.updated ?? {}
  useEffect(() => {
    if (updatedFrom === undefined || updatedTo === undefined) return
    setSeenUpdate({ from: updatedFrom, to: updatedTo })
    notice.see()
  }, [updatedFrom, updatedTo, notice])
  // A page that showed OpenAgent starting again into its update shows nothing but that: once the new build answers, it loads it.
  const outdated = useOutdatedPage()
  const [restarted, setRestarted] = useState(false)
  if (update?.state.step === 'restarting' && !restarted) setRestarted(true)
  useEffect(() => {
    if (restarted && outdated) reloadPage()
  }, [restarted, outdated])
  const look = async (): Promise<void> => {
    await looking.run(() => checkCheckoutUpdate(), 'Looking at origin’s main ended without a word.')
    await reload()
  }
  // Look as the page opens, so it says at once whether a newer main is out.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void look(), [])
  if (update === undefined) return null
  if (update === null)
    return (
      <SettingsSection description="OpenAgent is installed from npm on this machine: its installer updates it.">
        <PageSync outdated={outdated} />
      </SettingsSection>
    )
  const owner = !team.on || (team.person !== undefined && team.person.login.toLowerCase() === team.owner.login.toLowerCase())
  const pressed = busy || going(update.state)
  const searching = looking.busy && !pressed
  const press = async (): Promise<void> => {
    await run(() => startCheckoutUpdate(), 'It ended without a word.')
    await reload()
  }
  const keepOn = async (on: boolean): Promise<void> => {
    await run(() => setKeepLatest(on), 'It ended without a word.')
    await reloadKeep()
  }
  return (
    <SettingsSection
      description={
        <>
          OpenAgent runs from a git checkout on this machine, at <code className="font-mono">{update.commit.slice(0, 9)}</code>. An update builds origin’s main beside it, then starts OpenAgent again into it: the
          sessions working pause and go on by themselves.
        </>
      }
      action={
        searching ? undefined : owner && (pressed || offered(update.state)) ? (
          <Button size="sm" variant="outline" aria-disabled={pressed || undefined} className={cn(pressed && 'opacity-50')} onClick={() => void (pressed || press())}>
            {pressed ? 'Updating…' : 'Update now'}
          </Button>
        ) : !offered(update.state) && !pressed ? (
          <Button size="sm" variant="outline" onClick={() => void look()}>
            Check again
          </Button>
        ) : undefined
      }
    >
      <PageSync outdated={outdated} />
      {seenUpdate && (
        <div className="flex flex-col gap-1">
          <Done words={`OpenAgent was updated from ${seenUpdate.from.slice(0, 9)} to ${seenUpdate.to.slice(0, 9)}.`} />
          <div className="pl-6">
            <WhatChanged from={seenUpdate.from} to={seenUpdate.to} />
          </div>
        </div>
      )}
      {!owner && <p className="text-xs text-faint-foreground">{`Only @${team.on ? team.owner.login : ''} updates OpenAgent.`}</p>}
      {searching ? <Going words="Looking for a newer main on origin…" /> : <UpdateLine state={update.state} />}
      {typeof keep === 'boolean' && (
        <ToggleRow
          label="Keep this machine on the latest main"
          description="Every few minutes, look at origin’s main and update when it moved. A commit whose build failed is not built again: the next one is."
          checked={keep}
          disabled={!owner || busy}
          onChange={on => void keepOn(on)}
        />
      )}
      {(error ?? looking.error) && (
        <p role="alert" className="text-sm text-danger">
          {error ?? looking.error}
        </p>
      )}
    </SettingsSection>
  )
}

/** Whether this page runs the build OpenAgent serves; one OpenAgent was updated under loads the new build at its next page, or now by Reload. */
function PageSync({ outdated }: { outdated: boolean }) {
  if (!outdated) return <Done words="This page runs the version OpenAgent serves." />
  return (
    <p role="status" className="flex items-center gap-2 text-sm">
      <RefreshCw className="size-4 shrink-0 text-info" aria-hidden />
      <span>OpenAgent was updated under this page: the next page you open loads the new version.</span>
      <Button variant="link" size="sm" onClick={reloadPage}>
        Reload
      </Button>
    </p>
  )
}

/** On Settings' Updates row, as on the rail's gear: the badge while OpenAgent starts again into an update, the dot after until this entry is opened. */
export function UpdateRowMark() {
  const notice = useUpdateNotice()
  const words = noticeWords(notice)
  if (words === undefined) return null
  return (
    <span className="ml-auto flex shrink-0 items-center" title={notice.updating ? `${words}: the sessions are paused and go on by themselves` : words}>
      <UpdateMark notice={notice} className="ring-0" />
      <span className="sr-only">{`: ${words}`}</span>
    </span>
  )
}

/** Where the update stands, in a line; the failure with the end of its build's log. */
function UpdateLine({ state }: { state: UpdateStep }) {
  switch (state.step) {
    case 'idle':
      return null
    case 'checking':
      return <Going words="Fetching origin’s main…" />
    case 'building':
      return <Going words={`Installing and building ${state.commit.slice(0, 9)}… The running OpenAgent is not touched meanwhile.`} />
    case 'restarting':
      return <Going words={`Starting again into ${state.commit.slice(0, 9)}. This page reloads once it is back.`} />
    case 'built':
      return <Done words={`Built ${state.commit.slice(0, 9)}. This OpenAgent was not started by its launcher: start it again to run the build.`} />
    case 'current':
      return <Done words={`Up to date with origin’s main, as of ${new Date(state.at).toLocaleTimeString()}.`} />
    case 'available':
      return (
        <p role="status" className="flex items-center gap-2 text-sm">
          <CircleArrowUp className="size-4 shrink-0 text-info" aria-hidden />
          {`A newer main is out: ${state.commit.slice(0, 9)}, ${state.behind === 1 ? '1 commit' : `${state.behind} commits`} past what runs.`}
        </p>
      )
    case 'failed':
      return (
        <div role="alert" className="space-y-1 text-sm">
          <p className="text-danger">{`${state.error} OpenAgent goes on as it was.`}</p>
          {state.log !== undefined && <pre className="max-h-60 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">{state.log}</pre>}
          {state.logFile !== undefined && <p className="text-xs text-faint-foreground">{`The whole log: ${state.logFile}`}</p>}
        </div>
      )
  }
}

function Going({ words }: { words: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm">
      <LoaderCircle className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
      {words}
    </p>
  )
}

function Done({ words }: { words: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm">
      <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
      {words}
    </p>
  )
}
