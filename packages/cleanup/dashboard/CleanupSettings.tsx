import { Loader2 } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { CodeWords, Button, Checkbox, Code, Input, SavedMark, SettingsRow, SettingsRowShapes, SettingsSection, Slot, cn, formatBytes, formatDateTime, formatRelative, useModuleHost, usePolled, useSaved } from '@openagt/ui/module'
import { DAYS_MOST, MONTHS_MOST, withLinked } from '../src/settings.js'
import { server, type CleanUp, type CleanupRead, type Disk, type Periods, type Pressed } from './calls.js'

// Settings › Cleanup: how full the disk is, then what is deleted once a day to save disk space, a box for each kind
// with after how long it goes, then a press that cleans up now, with when the last cleanup was.

/** How often the state is read again: often while a cleanup is under way, or what OpenAgent uses is being measured. */
const BUSY_MS = 1_500
const EVERY_MS = 30_000

const ABOUT = "Save disk space: delete files of old sessions that haven't been used for a while."

export function CleanupSettings() {
  const host = useModuleHost()
  const [busy, setBusy] = useState(false)
  const state = usePolled<CleanupRead | null>(
    () =>
      server(host)
        .state({})
        .then(read => (setBusy(read.cleaning || read.measuring), read)),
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
  /** Why the last "Clean up" did not begin. */
  const [error, setError] = useState<string>()
  // What was just changed, until a read made after it brings it back.
  const [pressed, setPressed] = useState<Partial<Periods>>({})
  const act = async (press: () => Promise<Pressed>): Promise<Pressed> => {
    const done = await press().catch((err: unknown): Pressed => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    await reload().catch(() => {})
    return done
  }
  const save = async (change: Partial<Periods>): Promise<Pressed> => {
    setPressed(withLinked(change))
    const done = await act(() => server(host).save(change))
    setPressed({})
    return done
  }
  const periods: Periods = { ...read, ...pressed }
  const locked = read.refused !== undefined
  const said = error ?? read.refused
  return (
    <div className="flex flex-col gap-6">
      {read.disks.map(disk => (
        <DiskUsage key={disk.path} disk={disk} named={read.disks.length > 1} measuring={read.measuring} />
      ))}
      <AutomaticCleanup periods={periods} locked={locked} save={save} />
      <SettingsRow
        label="Clean up now"
        description={read.cleaning ? 'Cleaning up now…' : <>Uses the delete options above. {read.last === undefined ? 'No cleanup yet.' : <Last cleanUp={read.last} />}</>}
        control={
          <Button
            variant="outline"
            loading={read.cleaning}
            disabled={locked || !(periods.rebuildable || periods.whole || periods.entire)}
            onClick={() => {
              onStarted()
              setError(undefined)
              void act(() => server(host).start({})).then(done => !done.ok && setError(done.error))
            }}
          >
            Clean up
          </Button>
        }
      />
      {said !== undefined && (
        <p role={error !== undefined ? 'alert' : 'note'} className={error !== undefined ? 'text-xs text-danger' : 'text-xs text-muted-foreground'}>
          <CodeWords text={said} />
        </p>
      )}
    </div>
  )
}

interface PeriodOf {
  unit: 'day' | 'month'
  most: number
  value: number
}

/** What is deleted by itself: a box for each kind, ticked while it is, each after its own period. */
function AutomaticCleanup({ periods, locked, save }: { periods: Periods; locked: boolean; save: (change: Partial<Periods>) => Promise<Pressed> }) {
  const { rebuildable, rebuildableDays, whole, wholeMonths, entire, entireMonths } = periods
  return (
    <SettingsRow
      stacked
      label="Automatic cleanup"
      control={
        <div role="group" aria-label="Automatic cleanup" className="grid gap-4">
          <Kind
            label="Session folder, only build folders"
            description={
              <>
                Delete build folders (e.g. <Code>node_modules/</Code>, <Code>build/</Code>, <Code>dist/</Code>) that Git ignores. No work is lost: a session can be resumed (it will re-install and re-build).
              </>
            }
            on={rebuildable}
            period={{ unit: 'day', most: DAYS_MOST, value: rebuildableDays }}
            locked={locked}
            onTick={next => save({ rebuildable: next })}
            onPeriod={next => save({ rebuildableDays: next })}
          />
          <Kind
            label="Session folder"
            description="Delete everything in a session's folder forever: work that was not pushed is lost. The session and its messages stay in OpenAgent."
            on={whole}
            period={{ unit: 'month', most: MONTHS_MOST, value: wholeMonths }}
            locked={locked}
            onTick={next => save({ whole: next })}
            onPeriod={next => save({ wholeMonths: next })}
          />
          <Kind
            label="Entire session"
            description="Delete a session forever, including its logs. We generally recommend against this: deleting logs saves little disk space, while it breaks links to the session URL."
            on={entire}
            period={{ unit: 'month', most: MONTHS_MOST, value: entireMonths }}
            locked={locked}
            onTick={next => save({ entire: next })}
            onPeriod={next => save({ entireMonths: next })}
          />
        </div>
      }
    />
  )
}

/** One kind of what is deleted: its box, what it deletes, and after how long, greyed while it is not ticked; under them, why a change of it was not saved. */
function Kind({ label, description, on, period, locked, onTick, onPeriod }: { label: string; description: ReactNode; on: boolean; period: PeriodOf; locked: boolean; onTick: (next: boolean) => Promise<Pressed>; onPeriod: (next: number) => Promise<Pressed> }) {
  const id = useId()
  const { saved, confirm } = useSaved()
  const [error, setError] = useState<string>()
  const said = async (save: Promise<Pressed>): Promise<Pressed> => {
    setError(undefined)
    const done = await save
    if (!done.ok) setError(done.error)
    return done
  }
  return (
    <div>
      {/* The box is named by its label alone, and described by what it deletes. */}
      <label className="flex items-start gap-2 has-[[data-disabled]]:opacity-50">
        <Checkbox checked={on} disabled={locked} onCheckedChange={next => void confirm(said(onTick(next === true)))} aria-label={label} aria-describedby={id} className="mt-0.5" />
        <span className="min-w-0 max-w-md">
          <span className="flex items-center gap-2 text-sm font-medium">
            {label}
            {saved && <SavedMark />}
          </span>
          <span id={id} className="mt-0.5 block text-xs text-faint-foreground">
            {description}
          </span>
        </span>
      </label>
      <div className="mt-1 pl-6 text-xs leading-5 text-muted-foreground">
        <Period of={label} {...period} disabled={locked || !on} save={next => said(onPeriod(next))} />
      </div>
      {error !== undefined && (
        <p role="alert" className="mt-1 pl-6 text-xs text-danger">
          <CodeWords text={error} />
        </p>
      )}
    </div>
  )
}

/** After how long something goes, under it: "After [14] days unused". Saved as the field is left, or on Enter. */
function Period({ of, unit, most, value, disabled, save }: PeriodOf & { of: string; disabled: boolean; save: (next: number) => Promise<Pressed> }) {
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
      // Greyed as one line while it does not apply, the field with its words.
      className={cn('flex items-center gap-2', disabled && 'opacity-50')}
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
        className="w-18 disabled:opacity-100 max-md:h-11"
      />
      {`${unit}${shown === '1' ? '' : 's'} unused`}
      {saved && <SavedMark />}
    </form>
  )
}

/** How full a disk is: a bar of the whole disk, split into what OpenAgent uses, what everything else does and what is free, each with its size under it. Named by its folder where there are several. */
function DiskUsage({ disk: { path, totalBytes, freeBytes, openagentBytes }, named, measuring }: { disk: Disk; named: boolean; measuring: boolean }) {
  const usedBytes = totalBytes - freeBytes
  const parts = [
    ...(openagentBytes === undefined
      ? [{ name: 'Used', bytes: usedBytes, fill: 'bg-foreground/50' }]
      : [
          { name: 'OpenAgent', bytes: openagentBytes, fill: 'bg-primary' },
          { name: 'Everything else', bytes: Math.max(usedBytes - openagentBytes, 0), fill: 'bg-foreground/50' },
        ]),
    { name: 'Free', bytes: freeBytes, fill: 'bg-foreground/10' },
  ]
  return (
    <SettingsRow
      stacked
      label="Disk usage"
      description={`${named ? `${path}: ` : ''}${formatBytes(usedBytes)} of ${formatBytes(totalBytes)} used`}
      control={
        <div className="space-y-2">
          {/* What is small still shows, as a dot. */}
          <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full">
            {parts.map(({ name, bytes, fill }) => (
              <div key={name} title={`${name}: ${formatBytes(bytes)}`} className={cn('basis-0', bytes > 0 && 'min-w-1', fill)} style={{ flexGrow: bytes / totalBytes }} />
            ))}
          </div>
          <ul aria-label="Disk usage" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {parts.map(({ name, bytes, fill }) => (
              <li key={name} className="flex items-center gap-1.5">
                <span aria-hidden className={cn('size-2 shrink-0 rounded-full', fill)} />
                {name} <span className="text-foreground">{formatBytes(bytes)}</span>
              </li>
            ))}
            {openagentBytes === undefined && measuring && (
              <li className="flex items-center gap-1.5">
                <Loader2 className="size-3 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
                Measuring what OpenAgent uses…
              </li>
            )}
          </ul>
        </div>
      }
    />
  )
}

/** When the last cleanup was, and what it could not clean: "Last cleanup: 3h ago". */
function Last({ cleanUp: { at, error } }: { cleanUp: CleanUp }) {
  return (
    <>
      Last cleanup:{' '}
      <time dateTime={at} title={formatDateTime(at)}>
        {formatRelative(at)}
      </time>
      {error !== undefined && <span role="alert" className="mt-0.5 block wrap-anywhere text-danger"><CodeWords text={error} /></span>}
    </>
  )
}
