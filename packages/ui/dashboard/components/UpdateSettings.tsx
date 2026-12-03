import { useState } from 'react'
import { CheckCircle2, LoaderCircle } from 'lucide-react'
import { onCheckoutUpdate, onKeepLatest, setKeepLatest, startCheckoutUpdate, type CheckoutUpdate, type UpdateStep } from '../rpc/update.js'
import { usePolled } from '../lib/use-async.js'
import { useAction } from '../lib/use-action.js'
import { useTeam } from '../lib/team.js'
import { cn } from '../lib/utils.js'
import { Button } from './ui/button.js'
import { SettingsSection, ToggleRow } from './SettingsRows.js'

// Settings › Updates (#2452): an OpenAgent run from a git checkout says the commit it runs, and its
// owner's press updates it to origin's main, built beside the running one; the page then follows
// the build to its end, and its switch keeps the machine on origin's main by itself. An install from
// npm says its installer updates it.

/** How often the page asks while an update goes, and while none does. */
const UPDATING_EVERY_MS = 2_000
const EVERY_MS = 60_000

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
  if (update === undefined) return null
  if (update === null) return <SettingsSection description="OpenAgent is installed from npm on this machine: its installer updates it.">{null}</SettingsSection>
  const owner = !team.on || (team.person !== undefined && team.person.login.toLowerCase() === team.owner.login.toLowerCase())
  const pressed = busy || going(update.state)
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
        owner ? (
          <Button size="sm" variant="outline" aria-disabled={pressed || undefined} className={cn(pressed && 'opacity-50')} onClick={() => void (pressed || press())}>
            {pressed ? 'Updating…' : 'Update now'}
          </Button>
        ) : undefined
      }
    >
      {!owner && <p className="text-xs text-faint-foreground">{`Only @${team.on ? team.owner.login : ''} updates OpenAgent.`}</p>}
      <UpdateLine state={update.state} />
      {typeof keep === 'boolean' && (
        <ToggleRow
          label="Keep this machine on the latest main"
          description="Every few minutes, look at origin’s main and update when it moved. A commit whose build failed is not built again: the next one is."
          checked={keep}
          disabled={!owner || busy}
          onChange={on => void keepOn(on)}
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </SettingsSection>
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
