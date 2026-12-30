import { useState } from 'react'
import { Button, Input, NO_PROJECT, SettingsRow, SettingsRowShapes, SettingsSection, Slot, ToggleRow, formatBytes, formatDateTime, inPlace, useModuleHost, usePolled, useSaved } from '@openagt/ui/module'
import { REBUILDABLE_DAYS, WHOLE_MONTHS_LEAST, WHOLE_MONTHS_MOST } from '../src/settings.js'
import { server, type CleanedSession, type CleanupRead, type Pressed, type ShownCleanUp } from './calls.js'

// Settings › Cleanup: what is deleted once a day to free disk space, each with its switch, after how long whole session
// folders go, a press that cleans up now, and the last clean-ups with the sessions they deleted something of.

/** How often the state is read again: often while a clean-up is under way. */
const BUSY_MS = 1_500
const EVERY_MS = 30_000

const ABOUT = `Once a day, OpenAgent deletes what old sessions left on this computer. It leaves a folder alone while a session or another program uses it.`

export function CleanupSettings() {
  const host = useModuleHost()
  const [busy, setBusy] = useState(false)
  const state = usePolled<CleanupRead | null>(
    () =>
      server(host)
        .state({})
        .then(read => (setBusy(read.cleaning), read)),
    null,
    busy ? BUSY_MS : EVERY_MS,
    [busy],
    { remember: 'cleanup:state' },
  )
  return (
    <SettingsSection description={ABOUT}>
      <Slot of={state} shape={<SettingsRowShapes rows={3} />}>
        {() => state.value && <Entry read={state.value} reload={state.reload} onStarted={() => setBusy(true)} />}
      </Slot>
    </SettingsSection>
  )
}

function Entry({ read, reload, onStarted }: { read: CleanupRead; reload: () => Promise<unknown>; onStarted: () => void }) {
  const host = useModuleHost()
  const [error, setError] = useState<string>()
  // What was just switched, until a read made after it brings it back.
  const [pressed, setPressed] = useState<Partial<Pick<CleanupRead, 'rebuildable' | 'whole'>>>({})
  const act = async (press: () => Promise<Pressed>): Promise<Pressed> => {
    setError(undefined)
    const done = await press().catch((err: unknown): Pressed => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    if (!done.ok) setError(done.error)
    await reload().catch(() => {})
    return done
  }
  const toggle = async (change: { rebuildable: boolean } | { whole: boolean }): Promise<Pressed> => {
    setPressed(change)
    const done = await act(() => server(host).save(change))
    setPressed({})
    return done
  }
  const { rebuildable, whole } = { ...read, ...pressed }
  const locked = read.refused !== undefined
  return (
    <div className="flex flex-col gap-6">
      <ToggleRow
        label="What can be rebuilt"
        description={`Deletes node_modules and build folders that git ignores, once a session was not used for ${REBUILDABLE_DAYS} days. No work is lost: a session you go on with installs and builds again.`}
        checked={rebuildable}
        disabled={locked}
        onChange={next => toggle({ rebuildable: next })}
      />
      <ToggleRow
        label="Whole session folders"
        description="Deletes everything in a session's folder, for good: work that was not pushed is lost. The session and its messages stay in OpenAgent."
        checked={whole}
        disabled={locked}
        onChange={next => toggle({ whole: next })}
      />
      <WholeMonths months={read.wholeMonths} on={whole} locked={locked} save={wholeMonths => act(() => server(host).save({ wholeMonths }))} />
      <SettingsRow
        label="Last clean-up"
        description={read.cleaning ? 'Cleaning up now…' : read.looked === undefined ? 'None yet.' : `${formatDateTime(read.looked)}${read.cleanUps[0]?.at === read.looked ? '' : ': nothing to delete'}`}
        control={
          <Button
            variant="outline"
            loading={read.cleaning}
            disabled={locked || (!rebuildable && !whole)}
            onClick={() => {
              onStarted()
              void act(() => server(host).start({}))
            }}
          >
            Clean up now
          </Button>
        }
      />
      {(error ?? read.refused) !== undefined && (
        <p role={error !== undefined ? 'alert' : 'note'} className={error !== undefined ? 'text-xs text-danger' : 'text-xs text-muted-foreground'}>
          {error ?? read.refused}
        </p>
      )}
      {read.cleanUps.length > 0 && (
        <ul aria-label="Clean-ups" className="flex flex-col gap-3 text-sm">
          {read.cleanUps.map(cleanUp => (
            <CleanUpItem key={cleanUp.at} cleanUp={cleanUp} />
          ))}
        </ul>
      )}
    </div>
  )
}

/** After how many months whole session folders go: saved as the field is left, or on Enter. */
function WholeMonths({ months, on, locked, save }: { months: number; on: boolean; locked: boolean; save: (months: number) => Promise<Pressed> }) {
  const [typed, setTyped] = useState<string>()
  const { saved, confirm, reset } = useSaved()
  const keep = (): void => {
    const next = Number(typed)
    if (typed === undefined) return
    if (typed.trim() === '' || next === months) return setTyped(undefined)
    void confirm(save(next)).then(() => setTyped(undefined))
  }
  return (
    <SettingsRow
      label="Delete whole folders after"
      labelFor="cleanup-whole-months"
      description="Once a session was not used for this long."
      dimmed={!on}
      saved={saved}
      control={
        <form
          onSubmit={event => {
            event.preventDefault()
            keep()
          }}
          className="flex items-center gap-2 text-sm"
        >
          <Input
            id="cleanup-whole-months"
            type="number"
            min={WHOLE_MONTHS_LEAST}
            max={WHOLE_MONTHS_MOST}
            value={typed ?? String(months)}
            disabled={locked || !on}
            onChange={event => {
              reset()
              setTyped(event.target.value)
            }}
            onBlur={keep}
            className="w-24 text-right"
          />
          {(typed ?? String(months)) === '1' ? 'month' : 'months'}
        </form>
      }
    />
  )
}

const plural = (count: number): string => `${count} session${count === 1 ? '' : 's'}`

/** One clean-up: when, how much it deleted, of how many sessions; pressed, which ones. */
function CleanUpItem({ cleanUp: { at, count, bytes, sessions, failed = [] } }: { cleanUp: ShownCleanUp }) {
  const [open, setOpen] = useState(false)
  const said = [...(count > 0 ? [`deleted ${formatBytes(bytes)} from ${plural(count)}`] : []), ...(failed.length > 0 ? [`could not clean ${plural(failed.length)}`] : [])].join(', ')
  const line = `${formatDateTime(at)}: ${said}`
  if (sessions === undefined) return <li>{line}</li>
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="text-left underline-offset-2 hover:underline">
        {line}
      </button>
      {open && (
        <ul className="mt-2 flex flex-col gap-1 pl-4 text-muted-foreground">
          {[...sessions].sort((a, b) => b.bytes - a.bytes).map(session => (
            <li key={session.id} className="flex justify-between gap-4">
              <SessionName session={session} />
              <span className="shrink-0">
                {session.what === 'whole' ? 'whole folder, ' : ''}
                {formatBytes(session.bytes)}
              </span>
            </li>
          ))}
          {failed.map(({ id, error }) => (
            <li key={id} className="text-danger">
              {id}: {error}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/** A session by its name, which opens its page; its folder's name alone where OpenAgent has no record of it. */
function SessionName({ session: { id, projectId = NO_PROJECT, name } }: { session: CleanedSession }) {
  const host = useModuleHost()
  if (name === undefined) return <span className="min-w-0 truncate">{id}</span>
  return (
    <a href={host.agentHref(projectId, id)} onClick={inPlace(() => host.openAgent(projectId, id))} className="min-w-0 truncate underline-offset-2 hover:underline">
      {name}
    </a>
  )
}
