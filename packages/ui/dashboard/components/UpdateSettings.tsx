import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { CheckCircle2, ChevronRight, CircleAlert, CircleArrowUp, LoaderCircle, RefreshCw } from 'lucide-react'
import {
  checkOpenAgentUpdate,
  onOpenAgentUpdate,
  onUpdateAutomatically,
  onUpdateList,
  setUpdateAutomatically,
  startOpenAgentUpdate,
  type OpenAgentUpdate,
  type UpdateChange,
  type UpdateList,
  type UpdateStep,
} from '../rpc/update.js'
import { usePolled } from '../lib/use-async.js'
import { reloadPage, useOutdatedPage } from '../lib/build-watch.js'
import { formatAge, formatClock, formatDateTime, formatElapsed, formatRelative } from '../lib/format-date.js'
import { useAction } from '../lib/use-action.js'
import { useNow } from '../lib/use-now.js'
import { useTeam } from '../lib/team.js'
import { openAgentMark, openAgentWords, shortId, useUpdateNotice } from '../lib/update-notice.js'
import { cn } from '../lib/utils.js'
import { Button } from './ui/button.js'
import { cardSurface } from './ui/card.js'
import { Section } from './ui/section.js'
import { SettingsRow, SettingsSection, ToggleRow } from './SettingsRows.js'
import { RowUpdateMark } from './UpdateMark.js'

// Settings › Updates (#2452), Suleiman's pick: one update status, from what OpenAgent is installed
// as. A git checkout follows GitHub main, an install from npm follows npm's releases; either way an
// update is made ready beside the one that runs, which then starts again into it. On top, a card says
// where it stands ("Update to main", linked to where the newest is read), what runs, when it was
// released and how far behind it is (#2753), and the one press that fits (Check again, Update now,
// Try again), Check again over how long ago it last looked. A look keeps the card as it stands, its
// Check again saying "Checking…", so the card does not jump each time the page opens. Under it, rows
// say where updates come from and the owner's "Update automatically"; last, the latest updates, or those coming in the one
// out. A commit of main is named by its place under main's newest (`main~3`). The page looks for an
// update as it opens. Only a tab behind what OpenAgent serves (`lib/build-watch.ts`) has a Reload
// notice, above the card.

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
  const { value: update, reload } = usePolled<OpenAgentUpdate | null | undefined>(onOpenAgentUpdate, undefined, often ? UPDATING_EVERY_MS : EVERY_MS, [])
  if (going(update?.state) !== often) setOften(!often)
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
  // A page that showed OpenAgent starting again into its update shows nothing but that: once the new one answers, it loads it.
  const outdated = useOutdatedPage()
  const [restarted, setRestarted] = useState(false)
  if (update?.state.step === 'restarting' && !restarted) setRestarted(true)
  useEffect(() => {
    if (restarted && outdated) reloadPage()
  }, [restarted, outdated])
  const look = async (): Promise<void> => {
    await looking.run(() => checkOpenAgentUpdate(), 'Checking for updates ended without a word.')
    await reload()
  }
  // Look as the page opens, so it says at once whether an update is out.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void look(), [])
  if (update === undefined) return null
  if (update === null)
    return (
      <SettingsSection description="OpenAgent runs here with no package: there is nothing to update.">
        <PageSync outdated={outdated} />
      </SettingsSection>
    )
  const ownerLogin = team.on ? team.owner.login : undefined
  const owner = !team.on || (team.person !== undefined && team.person.login.toLowerCase() === team.owner.login.toLowerCase())
  const press = async (): Promise<void> => {
    await run(() => startOpenAgentUpdate(), 'It ended without a word.')
    await reload()
  }
  const switchAuto = async (on: boolean): Promise<void> => {
    await run(() => setUpdateAutomatically(on), 'It ended without a word.')
    await reloadAuto()
  }
  const main = update.from === 'main'
  return (
    <SettingsSection>
      <PageSync outdated={outdated} />
      <StatusCard update={update} list={list} searching={looking.busy && !busy && !going(update.state)} owner={owner} pressed={busy} onCheck={() => void look()} onUpdate={() => void press()} />
      {(error ?? looking.error) && (
        <p role="alert" className="text-sm text-danger">
          {error ?? looking.error}
        </p>
      )}
      <SettingsRow label="Updates from" description={main ? 'A git checkout on this machine' : 'Installed from npm on this machine'} control={<Value>{main ? 'GitHub main' : 'npm releases'}</Value>} />
      {typeof auto === 'boolean' && (
        <ToggleRow
          label="Update automatically"
          description={
            !owner
              ? `Only @${ownerLogin ?? ''} updates OpenAgent on this machine.`
              : main
                ? 'Builds each new commit of main once it lands, then starts again into it.'
                : 'Installs each new release once it is out, then starts again into it.'
          }
          checked={auto}
          disabled={!owner || busy}
          onChange={on => void switchAuto(on)}
        />
      )}
      {list && list.changes.length > 0 && <Updates list={list} />}
    </SettingsSection>
  )
}

/** A row's value, at its right. */
function Value({ children }: { children: string }) {
  return <span className="text-sm text-muted-foreground">{children}</span>
}

/** Only in a tab behind what OpenAgent serves: it was updated under the page, which loads the new version at its next page, or now by Reload. */
function PageSync({ outdated }: { outdated: boolean }) {
  if (!outdated) return null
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

/** On Settings' Updates row, as on the rail's gear: the badge while OpenAgent starts again into an update, the dot while one is out, and after one until this entry is opened. */
export function UpdateRowMark() {
  const notice = useUpdateNotice()
  const words = openAgentWords(notice)
  if (words === undefined) return null
  return <RowUpdateMark mark={openAgentMark(notice)} words={words} title={notice.updating ? `${words}: the sessions are paused and go on by themselves` : words} />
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

/** A commit (in mono) or a release, linked to where it is read once that is known: underlined, so it reads as a link. */
function Linked({ href, mono, children }: { href: string | undefined; mono: boolean; children: string }) {
  if (href === undefined) return <span className={cn(mono && 'font-mono')}>{children}</span>
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn('underline underline-offset-2 hover:text-foreground', mono && 'font-mono')}>
      {children}
    </a>
  )
}

/** What runs, as the card says it, linked to its page: "Currently using main~3 (released 4h ago, 3 versions behind)", "Currently using 0.69.7 (released 2d ago)". */
function Runs({ running, main, behind }: { running: UpdateChange; main: boolean; behind?: number }) {
  // Each phrase kept whole on a narrow screen: the line breaks between them, never inside "1h ago".
  const age = running.at !== undefined && (
    <span className="whitespace-nowrap">
      {'released '}
      <time dateTime={running.at} title={formatDateTime(running.at)}>
        {formatRelative(running.at)}
      </time>
    </span>
  )
  const lag = behind !== undefined && behind > 0 && <span className="whitespace-nowrap">{`${behind} ${behind === 1 ? 'version' : 'versions'} behind`}</span>
  return (
    <>
      {'Currently using '}
      <Linked href={running.url} mono={main}>
        {running.name ?? shortId(running.id)}
      </Linked>
      {(age || lag) && (
        <>
          {' ('}
          {age}
          {age && lag && ', '}
          {lag}
          {')'}
        </>
      )}
    </>
  )
}

/** Where the update stands, as the card says it; `list`, what runs and the updates listed, once read; `searching`, the page is looking for one, which only a card with nothing to say yet says in its words. */
function statusOf(update: OpenAgentUpdate, list: UpdateList | null | undefined, searching: boolean, now: number): Status {
  const { state } = update
  const main = update.from === 'main'
  const busy = { icon: LoaderCircle, tone: 'text-muted-foreground', spin: true }
  const runs = list ? <Runs running={list.running} main={main} {...(state.step === 'available' ? { behind: state.behind } : {})} /> : undefined
  // What an update goes to, linked to where the newest is read: for a checkout, main's newest as of the last look; else the release.
  const target = (to: string) => (
    <Linked href={list?.newest} mono={main}>
      {main ? 'main' : to}
    </Linked>
  )
  if (state.step === 'checking' || (searching && state.step === 'idle')) return { ...busy, title: 'Checking for updates', line: runs ?? (main ? 'Looking at GitHub main…' : 'Looking at npm’s releases…') }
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
        line: runs,
        press: 'update',
        checked: state.at,
      }
    case 'building':
      return { ...busy, title: <>Updating to {target(state.to)}</>, line: `${main ? 'Building' : 'Installing'}… ${formatElapsed(now - Date.parse(state.since))}` }
    case 'restarting':
      return { ...busy, title: <>Updating to {target(state.to)}</>, line: 'Starting again: the sessions pause, and go on by themselves' }
    case 'built':
      return { icon: CheckCircle2, tone: 'text-info', title: <>{target(state.to)} is ready</>, line: 'This OpenAgent was not started by its launcher: its next start runs it', press: 'check' }
    case 'failed':
      return state.to !== undefined
        ? { icon: CircleAlert, tone: 'text-danger', title: <>The {main ? 'build' : 'install'} of {target(state.to)} failed</>, line: `${formatClock(state.at)}. OpenAgent goes on as it was`, press: 'retry' }
        : { icon: CircleAlert, tone: 'text-danger', title: 'Could not check for updates', line: state.error, press: 'check' }
  }
}

/** The press each status offers: building something is the owner's; a teammate checks again. */
const PRESS_WORDS = { check: 'Check again', update: 'Update now', retry: 'Try again' } as const

/** How long ago it looked, under Check again: "Checked just now" for the first seconds, then "Checked 20s ago", "Checked 4m ago". */
function checkedWords(at: string, now: number): string {
  return now - Date.parse(at) < JUST_NOW_MS ? 'Checked just now' : `Checked ${formatAge(at)}`
}

/** How long a look reads as just made. */
const JUST_NOW_MS = 10_000

/** Where the update stands, on a card: its icon, its words, a grey line, and the one press that fits, Check again over how long ago it looked ("Checked 20s ago") and saying "Checking…" while the page looks; a failure with the end of its log. */
function StatusCard({ update, list, searching, owner, pressed, onCheck, onUpdate }: { update: OpenAgentUpdate; list: UpdateList | null | undefined; searching: boolean; owner: boolean; pressed: boolean; onCheck: () => void; onUpdate: () => void }) {
  const step = update.state.step
  // A second at a time while it builds, and while it may say how long ago it looked.
  const now = useNow(step === 'building' || step === 'current' || step === 'available')
  const status = statusOf(update, list, searching, now)
  const Icon = status.icon
  const press = status.press === undefined ? undefined : !owner && status.press !== 'check' ? 'check' : status.press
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
          <p className="text-xs text-muted-foreground">{state.error}</p>
          {state.log !== undefined && <pre className="max-h-60 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">{state.log}</pre>}
          {state.logFile !== undefined && <p className="text-xs text-faint-foreground">{`The whole log: ${state.logFile}`}</p>}
        </div>
      )}
    </div>
  )
}

/** The latest updates up to what runs, or those coming in the one out: each its commit (`main~3`, else its hash) or version, its title and when, then where all of them are. */
function Updates({ list }: { list: UpdateList }) {
  return (
    <Section title={list.coming ? 'Coming in this update' : 'Recent updates'}>
      <ul className="divide-y divide-hairline">
        {list.changes.map(change => (
          <li key={change.id} className="flex min-w-0 items-baseline gap-3 py-3 text-sm">
            <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">{change.name ?? shortId(change.id)}</span>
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
