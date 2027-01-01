import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { anyOwner } from '@openagt/team'
import { UPDATES_SETTINGS } from '../module/places.js'
import { CheckCircle2, ChevronRight, CircleAlert, CircleArrowUp, LoaderCircle } from 'lucide-react'
import {
  checkOpenAgentUpdate,
  followUpdateBranch,
  onOpenAgentUpdate,
  onUpdateAutomatically,
  onUpdateList,
  setUpdateAutomatically,
  startOpenAgentUpdate,
  type OpenAgentUpdate,
  type UpdateList,
  type UpdateStep,
} from '../rpc/update.js'
import { CodeWords, Linked } from './Logins.js'
import { usePolled } from '../lib/use-async.js'
import { reloadPage, useOutdatedPage } from '../lib/build-watch.js'
import { formatAge, formatDateTime, formatDuration, formatElapsed, formatRelative } from '../lib/format-date.js'
import { useAction } from '../lib/use-action.js'
import { useNow } from '../lib/use-now.js'
import { useTeam } from '../lib/team.js'
import { useMountedModules, useSettingsParts } from '../lib/use-modules.js'
import { useProjects } from '../lib/shell-projects.js'
import { useUpdateNotice } from '../lib/update-notice.js'
import { cn } from '../lib/utils.js'
import { Button } from './ui/button.js'
import { cardSurface } from './ui/card.js'
import { Input } from './ui/input.js'
import type { SaveOutcome } from './ui/saved.js'
import { Section } from './ui/section.js'
import { Commit } from './Commit.js'
import { SettingsRow, SettingsSection, ToggleRow } from './SettingsRows.js'
import { ModuleSlot, projectsHaving } from './ModulePageView.js'
import { useProjectLabel } from '../lib/project-labels.js'

// Settings › Updates (#2452), Suleiman's pick: one update status, from what OpenAgent is installed
// as. A git checkout follows GitHub main, an install from npm follows npm's releases; either way an
// update is made ready beside the one that runs, which then starts again into it. On top, a card says
// where it stands ("Update to 9f2e1a4 (main)", linked to where each is read), what runs, when it was
// released and how far behind it is (#2753), and the one press that fits (Check again, Update now,
// Try again), Check again over how long ago it last looked. A look keeps the card as it stands, its
// Check again saying "Checking…", so the card does not jump each time the page opens. While OpenAgent
// updates automatically, it says when it next does ("Updates automatically in 3m", #3216), and is read again then. Under it, rows
// say where updates come from and the owners' "Update automatically"; last, the latest updates, or those coming in the one
// out. A commit is named by its hash, then its place under main's newest: "e3ef5ac (main~3)" (#3182).
// The page looks for an update as it opens. Being the page about the update, it loads the new build at once when OpenAgent
// serves another one than it runs (`lib/build-watch.ts`, #2810): updated pressed here, in another
// tab or automatically. A checkout's owner may have it follow another branch of GitHub instead of
// main (#2855), such as a pull request's to try it, and main again, each an update at once. Update now and
// Try again are the owners' alone: a teammate is offered Check again in their place, and the card
// says who updates (#2859), so an update out with no way to take it does not read as a bug. Last, what
// else is kept up to date on this computer: the modules' parts (`settings.section` in `updates`, #2755), the
// coding agents' versions and their updates.

/** How often the page asks while an update goes, and while none does. */
const UPDATING_EVERY_MS = 2_000
const EVERY_MS = 60_000

/** How long after an automatic update is due the page asks: once it started. */
const DUE_AFTER_MS = 500

/** Whether an update is under way. */
function going(state: UpdateStep | undefined): boolean {
  return state?.step === 'checking' || state?.step === 'building' || state?.step === 'restarting'
}

export function UpdateSettings() {
  const { team } = useTeam()
  // Read again often while it goes, so a tab that did not press sees it too.
  const [often, setOften] = useState(false)
  const { value: update, reload } = usePolled<OpenAgentUpdate | null | undefined>(onOpenAgentUpdate, undefined, often ? UPDATING_EVERY_MS : EVERY_MS, [])
  if (going(update?.state) !== often) setOften(!often)
  // Read again as the automatic update it says is due, so the page follows it from its start.
  const due = update?.next?.at
  useEffect(() => {
    const ms = due === undefined ? 0 : Date.parse(due) - Date.now()
    if (ms <= 0) return
    const timer = setTimeout(() => void reload(), ms + DUE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [due, reload])
  const { value: auto, reload: reloadAuto } = usePolled<boolean | null | undefined>(onUpdateAutomatically, undefined, null, [])
  // The list follows what runs and the update out, read once what runs is known.
  const target = update && 'to' in update.state ? update.state.to : undefined
  const { value: list } = usePolled<UpdateList | null | undefined>(update ? onUpdateList : null, undefined, null, [update?.running, target])
  const { busy, error, run } = useAction()
  const looking = useAction()
  // Opened, the update the gear marked is seen, and its dot goes.
  const notice = useUpdateNotice()
  const { from: updatedFrom, to: updatedTo } = notice.updated ?? {}
  useEffect(() => {
    if (updatedFrom !== undefined && updatedTo !== undefined) notice.see()
  }, [updatedFrom, updatedTo, notice])
  // OpenAgent updated under the page: it loads the new build at once, where the update reads as it now stands.
  const outdated = useOutdatedPage()
  useEffect(() => {
    if (outdated) reloadPage()
  }, [outdated])
  const look = async (): Promise<void> => {
    await looking.run(() => checkOpenAgentUpdate(), 'Could not check for updates.')
    await reload()
  }
  // Look as the page opens, so it says at once whether an update is out.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void look(), [])
  if (update === undefined) return null
  if (update === null)
    return (
      <SettingsSection description="OpenAgent cannot update itself here: its package was not found on this computer.">
        <ModuleUpdates />
      </SettingsSection>
    )
  const owner = !team.on || team.owner === true
  // Why a teammate can neither update nor switch updating automatically, on the card and the switch alike.
  const ownersOnly = owner ? undefined : `Only ${anyOwner(team.owners.map(one => one.login))} can update OpenAgent on this computer.`
  const press = async (): Promise<void> => {
    await run(() => startOpenAgentUpdate(), 'Could not start the update.')
    await reload()
  }
  const switchAuto = async (on: boolean): Promise<SaveOutcome> => {
    const outcome = await run(() => setUpdateAutomatically(on), 'Could not save this setting.')
    await reloadAuto()
    return outcome
  }
  const checkout = update.from === 'checkout'
  const branch = update.branch ?? 'main'
  const failed = error ?? looking.error
  return (
    <SettingsSection>
      <StatusCard update={update} auto={auto === true} list={list} searching={looking.busy && !busy && !going(update.state)} ownersOnly={ownersOnly} pressed={busy} onCheck={() => void look()} onUpdate={() => void press()} />
      {failed && (
        <p role="alert" className="text-sm text-danger">
          <CodeWords text={failed} />
        </p>
      )}
      {checkout && owner ? (
        <FollowBranch branch={branch} updating={going(update.state)} onFollowed={reload} />
      ) : (
        <SettingsRow label="Updates from" description={checkout ? 'OpenAgent runs from a git checkout on this computer' : 'OpenAgent is installed from npm on this computer'} control={<Value>{checkout ? <BranchName branch={branch} /> : 'npm releases'}</Value>} />
      )}
      {typeof auto === 'boolean' && (
        <ToggleRow
          label="Update automatically"
          description={
            ownersOnly ??
            (checkout
              ? `Installs new commits of ${branch}, then restarts OpenAgent. Sessions keep working.`
              : 'Installs new releases, then restarts OpenAgent. Sessions keep working.')
          }
          checked={auto}
          disabled={!owner || busy}
          onChange={switchAuto}
        />
      )}
      {list && list.changes.length > 0 && <Updates list={list} />}
      <ModuleUpdates />
    </SettingsSection>
  )
}

/** What the modules keep up to date on this computer, each in its part (`settings.section` in `updates`), in their order. */
function ModuleUpdates() {
  const projects = useProjects()
  const label = useProjectLabel()
  return useSettingsParts(useMountedModules(), UPDATES_SETTINGS).map(part => (
    <ModuleSlot key={`${part.package} ${part.id}`} package={part.package} label={part.title}>
      <part.View projects={projectsHaving(part.projects, projects, label)} />
    </ModuleSlot>
  ))
}

/** A row's value, at its right. */
function Value({ children }: { children: ReactNode }) {
  return <span className="text-sm text-muted-foreground">{children}</span>
}

/** The branch of GitHub a checkout follows, as the row says it: "GitHub main", or "GitHub branch" and its name. */
function BranchName({ branch }: { branch: string }) {
  if (branch === 'main') return 'GitHub main'
  return (
    <>
      {'GitHub branch '}
      <span className="font-mono">{branch}</span>
    </>
  )
}

/**
 * Where a checkout's updates come from, as its owner picks it (#2855): main, or another branch of
 * GitHub by its name, such as a pull request's to try it. Picked, OpenAgent updates to it at once;
 * a branch followed, one press follows main again. None is picked while an update goes.
 */
function FollowBranch({ branch, updating, onFollowed }: { branch: string; updating: boolean; onFollowed: () => Promise<void> }) {
  const [picking, setPicking] = useState(false)
  const [name, setName] = useState('')
  const { busy, error, reset, run } = useAction()
  const follow = async (picked: string): Promise<void> => {
    const { ok } = await run(() => followUpdateBranch(picked), 'Could not follow this branch.')
    if (ok) {
      setPicking(false)
      setName('')
    }
    await onFollowed()
  }
  const main = branch === 'main'
  return (
    <div className="space-y-3">
      <SettingsRow
        label="Updates from"
        description={main ? 'OpenAgent runs from a git checkout on this computer' : 'OpenAgent runs from a git checkout on this computer. This branch may save data in a way that main cannot read.'}
        control={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Value>
              <BranchName branch={branch} />
            </Value>
            {!picking && (
              <Button size="sm" variant="outline" disabled={busy || updating} onClick={() => setPicking(true)}>
                {main ? 'Follow a branch' : 'Change branch'}
              </Button>
            )}
            {!main && (
              <Button size="sm" variant="outline" loading={busy && !picking} disabled={updating && !busy} onClick={busy ? undefined : () => void follow('main')}>
                Follow main
              </Button>
            )}
          </div>
        }
      />
      {picking && (
        <form
          className="flex gap-2"
          onSubmit={event => {
            event.preventDefault()
            if (name.trim()) void follow(name.trim())
          }}
        >
          <Input aria-label="Branch" placeholder="Branch, such as a pull request’s" value={name} onChange={event => setName(event.target.value)} className="flex-1 font-mono" autoFocus />
          <Button type="submit" size="sm" variant="secondary" loading={busy} disabled={!name.trim() || updating}>
            Follow
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setPicking(false)
              setName('')
              reset()
            }}
          >
            Cancel
          </Button>
        </form>
      )}
      {error !== null && (
        <p role="alert" className="text-sm text-danger">
          <CodeWords text={error} />
        </p>
      )}
    </div>
  )
}

/** How the card says where the update stands: its icon, its words, the grey line under them, its press, and when it looked, said under Check again. */
interface Status {
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  tone: string
  spin?: boolean
  title: ReactNode
  line?: ReactNode
  press?: 'check' | 'update' | 'retry'
  checked?: string
}

/** Where the update stands, as the card says it; `list`, what runs and the updates listed, once read; `searching`, the page is looking for one, which only a card with nothing to say yet says in its words. */
function statusOf(update: OpenAgentUpdate, list: UpdateList | null | undefined, searching: boolean, now: number): Status {
  const { state } = update
  const checkout = update.from === 'checkout'
  const branch = update.branch ?? 'main'
  const busy = { icon: LoaderCircle, tone: 'text-muted-foreground', spin: true }
  const runs = list ? (
    <>
      {'Currently using '}
      <Commit id={list.running.id} url={list.running.url} name={list.running.name} branchUrl={list.newest} at={list.running.at} behind={state.step === 'available' ? state.behind : 0} />
    </>
  ) : undefined
  // What an update goes to: for a checkout, its branch's newest as of the last look, a commit of those listed as coming; else the release.
  const target = (to: string) => (checkout ? <Commit id={to} url={list?.changes.find(({ id }) => id === to)?.commitUrl} name={branch} branchUrl={list?.newest} /> : <Commit id={to} url={list?.newest} />)
  if (state.step === 'checking' || (searching && state.step === 'idle')) return { ...busy, title: 'Checking for updates', line: runs ?? (checkout ? `Looking at GitHub ${branch}…` : 'Looking at npm’s releases…') }
  switch (state.step) {
    case 'idle':
      return { icon: CircleArrowUp, tone: 'text-muted-foreground', title: 'Not checked yet', line: runs, press: 'check' }
    case 'current':
      return { icon: CheckCircle2, tone: 'text-success', title: 'Up to date', line: runs, press: 'check', checked: state.at }
    case 'available':
      return {
        icon: CircleArrowUp,
        tone: 'text-info',
        title: <>Update to {target(state.to)}</>,
        line: state.diverged ? `This checkout has commits of its own, so OpenAgent does not update it: merge ${branch} into it and build it, then restart OpenAgent` : runs,
        press: state.diverged ? 'check' : 'update',
        checked: state.at,
      }
    case 'building':
      return { ...busy, title: <>Updating to {target(state.to)}</>, line: `${checkout ? 'Building' : 'Installing'}… ${formatElapsed(now - Date.parse(state.since))}` }
    case 'restarting':
      return { ...busy, title: <>Updating to {target(state.to)}</>, line: 'OpenAgent is restarting: sessions keep working meanwhile' }
    case 'built':
      return { icon: CheckCircle2, tone: 'text-info', title: <>{target(state.to)} is ready</>, line: 'Restart OpenAgent to use it', press: 'check' }
    case 'failed':
      return state.to !== undefined
        ? { icon: CircleAlert, tone: 'text-danger', title: <>The {checkout ? 'build' : 'install'} of {target(state.to)} failed</>, line: <><time aria-live="off" dateTime={state.at} title={formatDateTime(state.at)}>{formatAge(state.at)}</time>. OpenAgent stays on its current version</>, press: 'retry' }
        : { icon: CircleAlert, tone: 'text-danger', title: 'Could not check for updates', line: state.error, press: 'check' }
  }
}

/** The press each status offers: building something is an owner's; a teammate checks again. */
const PRESS_WORDS = { check: 'Check again', update: 'Update now', retry: 'Try again' } as const

/** How long ago it looked, under Check again: "Checked just now" for the first seconds, then "Checked 20s ago", "Checked 4m ago". */
function checkedWords(at: string, now: number): string {
  return now - Date.parse(at) < JUST_NOW_MS ? 'Checked just now' : `Checked ${formatAge(at)}`
}

/** How long a look reads as just made. */
const JUST_NOW_MS = 10_000

/** When OpenAgent next updates by itself, on the card: how long until then, the moment itself in its tooltip. None before the first look, while an update goes, nor once one is ready for the next start. */
function NextAutomatic({ update: { state, next }, now }: { update: OpenAgentUpdate; now: number }) {
  if (!next || going(state) || state.step === 'idle' || state.step === 'built' || (state.step === 'available' && state.diverged)) return null
  const ms = Date.parse(next.at) - now
  const time = (
    <time dateTime={next.at} title={formatDateTime(next.at)}>
      {ms > 0 ? `in ${formatDuration(ms)}` : 'now'}
    </time>
  )
  return state.step === 'available' ? <>Updates automatically {time}</> : <>Updates automatically: next check {time}</>
}

/** Where the update stands, on a card: its icon, its words, a grey line, and the one press that fits, Check again over how long ago it looked ("Checked 20s ago") and saying "Checking…" while the page looks; a failure with the end of its log. `ownersOnly`, the words set when the viewer is a teammate: Update now and Try again are held back for Check again, and the card says who updates. `auto`, OpenAgent updates automatically: the card says when it next does. */
function StatusCard({ update, auto, list, searching, ownersOnly, pressed, onCheck, onUpdate }: { update: OpenAgentUpdate; auto: boolean; list: UpdateList | null | undefined; searching: boolean; ownersOnly: string | undefined; pressed: boolean; onCheck: () => void; onUpdate: () => void }) {
  const step = update.state.step
  // A second at a time while it builds, and while it may say how long ago it looked or failed, or when it next updates.
  const now = useNow(auto || step === 'building' || step === 'current' || step === 'available' || step === 'failed')
  const status = statusOf(update, list, searching, now)
  const Icon = status.icon
  const withheld = ownersOnly !== undefined && (status.press === 'update' || status.press === 'retry')
  const press = withheld ? 'check' : status.press
  const checked = press === 'check' ? status.checked : undefined
  // The page looking for an update: Check again says so, and takes no press until it is done.
  const busy = pressed || (searching && press === 'check')
  const { state } = update
  return (
    <div className={cn(cardSurface, 'p-4')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <Icon className={cn('size-5 shrink-0', status.tone, status.spin && 'animate-spin')} aria-hidden />
        <div role="status" className="min-w-0 flex-1">
          <p className="text-sm font-medium">{status.title}</p>
          {status.line !== undefined && <p className="mt-0.5 text-xs text-faint-foreground">{status.line}</p>}
          {withheld && <p className="mt-0.5 text-xs text-faint-foreground">{ownersOnly}</p>}
          {auto && (
            // Not read out at each change, as the rest of the card is: it counts down.
            <p aria-live="off" className="mt-0.5 text-xs text-faint-foreground empty:hidden">
              <NextAutomatic update={update} now={now} />
            </p>
          )}
        </div>
        {press !== undefined && (
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Button size="sm" variant="outline" loading={busy} onClick={busy ? undefined : press === 'check' ? onCheck : onUpdate}>
              {searching && press === 'check' ? 'Checking…' : PRESS_WORDS[press]}
            </Button>
            {checked !== undefined && (
              <time dateTime={checked} title={formatDateTime(checked)} className="text-xs text-faint-foreground">
                {checkedWords(checked, now)}
              </time>
            )}
          </div>
        )}
      </div>
      {state.step === 'failed' && state.to !== undefined && (
        <div className="mt-3 space-y-1 pl-8">
          <p className="text-xs text-muted-foreground"><CodeWords text={state.error} /></p>
          {state.log !== undefined && <pre className="max-h-60 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"><Linked text={state.log} /></pre>}
          {state.logFile !== undefined && <p className="text-xs text-faint-foreground">{`The whole log: ${state.logFile}`}</p>}
        </div>
      )}
    </div>
  )
}

/** The latest updates up to what runs, or those coming in the one out: each its commit (`b81c07d (main~1)`) or version, its title and when, then where all of them are. */
function Updates({ list }: { list: UpdateList }) {
  // Room for a commit's place beside its hash; on a phone it goes under it.
  const placed = list.changes.some(change => change.name !== undefined)
  return (
    <Section title={list.coming ? 'Coming in this update' : 'Recent updates'}>
      <ul className="divide-y divide-hairline">
        {list.changes.map(change => (
          <li key={change.id} className="flex min-w-0 items-baseline gap-3 py-3 text-sm">
            <Commit id={change.id} url={change.commitUrl} name={change.name} className={cn('w-16 shrink-0 text-xs text-muted-foreground', placed && 'sm:w-32')} />
            {change.url !== undefined ? (
              <a href={change.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                {change.title ?? ''}
              </a>
            ) : (
              <span className="min-w-0 flex-1 truncate">{change.title ?? ''}</span>
            )}
            {change.at !== undefined && (
              <time dateTime={change.at} title={formatDateTime(change.at)} className="shrink-0 text-xs text-faint-foreground">
                {formatRelative(change.at)}
              </time>
            )}
          </li>
        ))}
      </ul>
      {list.all !== undefined && (
        <a href={list.all} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          All updates
          <ChevronRight className="size-3.5" aria-hidden />
        </a>
      )}
    </Section>
  )
}
