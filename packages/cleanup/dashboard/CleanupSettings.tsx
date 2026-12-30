import { useState } from 'react'
import { Button, Input, SavedMark, SettingsRow, SettingsRowShapes, SettingsSection, Slot, ToggleRow, formatDateTime, formatRelative, useModuleHost, usePolled, useSaved } from '@openagt/ui/module'
import { DAYS_MOST, MONTHS_MOST } from '../src/settings.js'
import { server, type CleanUp, type CleanupRead, type Periods, type Pressed } from './calls.js'

// Settings › Cleanup: what is deleted once a day to save disk space, each kind a row with its switch and after how long
// it goes, then the last clean-up and a press that cleans up now.

/** How often the state is read again: often while a clean-up is under way. */
const BUSY_MS = 1_500
const EVERY_MS = 30_000

const ABOUT = "Saves disk space: once a day, OpenAgent deletes files of sessions you haven't used for a while. A folder that a session or another program is using is left alone."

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
  const [pressed, setPressed] = useState<Partial<Periods>>({})
  const act = async (press: () => Promise<Pressed>): Promise<Pressed> => {
    setError(undefined)
    const done = await press().catch((err: unknown): Pressed => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    if (!done.ok) setError(done.error)
    await reload().catch(() => {})
    return done
  }
  const save = async (change: Partial<Periods>): Promise<Pressed> => {
    setPressed(change)
    const done = await act(() => server(host).save(change))
    setPressed({})
    return done
  }
  const { rebuildable, rebuildableDays, whole, wholeMonths } = { ...read, ...pressed }
  const locked = read.refused !== undefined
  return (
    <div className="flex flex-col gap-6">
      <ToggleRow
        label="What can be rebuilt"
        description="Deletes node_modules and build folders that git ignores. No work is lost: a session you go on with installs and builds again."
        note={<Period of="What can be rebuilt" unit="day" most={DAYS_MOST} value={rebuildableDays} disabled={locked || !rebuildable} save={days => save({ rebuildableDays: days })} />}
        checked={rebuildable}
        disabled={locked}
        onChange={next => save({ rebuildable: next })}
      />
      <ToggleRow
        label="Whole session folders"
        description="Deletes everything in a session's folder, for good: work that was not pushed is lost. The session and its messages stay in OpenAgent."
        note={<Period of="Whole session folders" unit="month" most={MONTHS_MOST} value={wholeMonths} disabled={locked || !whole} save={months => save({ wholeMonths: months })} />}
        checked={whole}
        disabled={locked}
        onChange={next => save({ whole: next })}
      />
      <SettingsRow
        label="Last clean-up"
        description={read.cleaning ? 'Cleaning up now…' : read.last === undefined ? 'None yet.' : <Last cleanUp={read.last} />}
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
    </div>
  )
}

/** After how long a kind goes, in its row: "After [14] days unused". Saved as the field is left, or on Enter. */
function Period({ of, unit, most, value, disabled, save }: { of: string; unit: 'day' | 'month'; most: number; value: number; disabled: boolean; save: (next: number) => Promise<Pressed> }) {
  const [typed, setTyped] = useState<string>()
  const { saved, confirm, reset } = useSaved()
  const shown = typed ?? String(value)
  const keep = (): void => {
    if (typed === undefined) return
    if (typed.trim() === '' || Number(typed) === value) return setTyped(undefined)
    void confirm(save(Number(typed))).then(() => setTyped(undefined))
  }
  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        keep()
      }}
      className="flex items-center gap-2"
    >
      After
      <Input
        type="number"
        min={1}
        max={most}
        value={shown}
        disabled={disabled}
        aria-label={`${of}: after how many ${unit}s unused`}
        onChange={event => {
          reset()
          setTyped(event.target.value)
        }}
        onBlur={keep}
        className="w-18 max-md:h-11"
      />
      {`${unit}${shown === '1' ? '' : 's'} unused`}
      {saved && <SavedMark />}
    </form>
  )
}

/** When the last clean-up was, and what it could not clean: "3h ago". */
function Last({ cleanUp: { at, error } }: { cleanUp: CleanUp }) {
  return (
    <>
      <time dateTime={at} title={formatDateTime(at)} className="inline-block first-letter:uppercase">
        {formatRelative(at)}
      </time>
      {error !== undefined && <span className="mt-0.5 block wrap-anywhere text-danger">{error}</span>}
    </>
  )
}
