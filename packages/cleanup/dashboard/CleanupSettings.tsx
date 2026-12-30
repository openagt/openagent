import { useId, useState, type ReactNode } from 'react'
import { Button, Code, Input, RadioGroup, RadioGroupItem, SavedMark, SettingsRow, SettingsRowShapes, SettingsSection, Slot, cn, formatBytes, formatDateTime, formatRelative, useModuleHost, usePolled, useSaved } from '@openagt/ui/module'
import { DAYS_MOST, MONTHS_MOST, reaches, type Level } from '../src/settings.js'
import { server, type CleanUp, type CleanupRead, type Disk, type Picked, type Pressed } from './calls.js'

// Settings › Cleanup: how full the disk is, then how much is deleted once a day to save disk space, a pick among levels,
// each with after how long it goes, then a press that cleans up now, with when the last cleanup was.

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
  const [error, setError] = useState<string>()
  // What was just changed, until a read made after it brings it back.
  const [pressed, setPressed] = useState<Partial<Picked>>({})
  const act = async (press: () => Promise<Pressed>): Promise<Pressed> => {
    setError(undefined)
    const done = await press().catch((err: unknown): Pressed => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    if (!done.ok) setError(done.error)
    await reload().catch(() => {})
    return done
  }
  const save = async (change: Partial<Picked>): Promise<Pressed> => {
    setPressed(change)
    const done = await act(() => server(host).save(change))
    setPressed({})
    return done
  }
  const picked: Picked = { ...read, ...pressed }
  const locked = read.refused !== undefined
  return (
    <div className="flex flex-col gap-6">
      {read.disks.map(disk => (
        <DiskUsage key={disk.path} disk={disk} named={read.disks.length > 1} measuring={read.measuring} />
      ))}
      <AutomaticCleanup picked={picked} locked={locked} save={save} />
      <SettingsRow
        label="Clean up now"
        description={read.cleaning ? 'Cleaning up now…' : <>Uses the delete parameters above. {read.last === undefined ? 'No cleanup yet.' : <Last cleanUp={read.last} />}</>}
        control={
          <Button
            variant="outline"
            loading={read.cleaning}
            disabled={locked || picked.level === 'nothing'}
            onClick={() => {
              onStarted()
              void act(() => server(host).start({}))
            }}
          >
            Clean up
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

interface PeriodOf {
  unit: 'day' | 'month'
  most: number
  value: number
}

/** How much is deleted: one pick, each option all of the ones above it too, so each of those keeps its period, to be set while it is reached. */
function AutomaticCleanup({ picked, locked, save }: { picked: Picked; locked: boolean; save: (change: Partial<Picked>) => Promise<Pressed> }) {
  const id = useId()
  const { saved, confirm } = useSaved()
  const { level, rebuildableDays, wholeMonths, entireMonths } = picked
  const options: { level: Level; label: string; description?: ReactNode; period?: PeriodOf; keep?: (next: number) => Promise<Pressed> }[] = [
    { level: 'nothing', label: 'Disable' },
    {
      level: 'rebuildable',
      label: 'Session folder, only build folders',
      description: (
        <>
          Delete build folders (e.g. <Code>node_modules/</Code>, <Code>build/</Code>, <Code>dist/</Code>) that Git ignores. No work is lost: a session can be resumed (it will re-install and re-build).
        </>
      ),
      period: { unit: 'day', most: DAYS_MOST, value: rebuildableDays },
      keep: next => save({ rebuildableDays: next }),
    },
    {
      level: 'whole',
      label: 'Session folder',
      description: "Delete everything in a session's folder forever: work that was not pushed is lost. The session and its messages stay in OpenAgent.",
      period: { unit: 'month', most: MONTHS_MOST, value: wholeMonths },
      keep: next => save({ wholeMonths: next }),
    },
    {
      level: 'entire',
      label: 'Session, including logs',
      description: 'Delete a session forever, with its logs and its folder. We generally recommend keeping logs: deleting them saves little disk space, while breaking links to the session URL.',
      period: { unit: 'month', most: MONTHS_MOST, value: entireMonths },
      keep: next => save({ entireMonths: next }),
    },
  ]
  return (
    <SettingsRow
      stacked
      label="Automatic cleanup"
      description="Each option also deletes what the ones above it delete."
      control={
        <RadioGroup aria-label="Automatic cleanup" value={level} onValueChange={next => void confirm(save({ level: next as Level }))} disabled={locked} className="gap-4">
          {options.map(({ level: option, label, description, period, keep }) => (
            <div key={option}>
              {/* The dot is named by its label alone, and described by what it deletes. */}
              <label className="flex items-start gap-2.5 has-[[data-disabled]]:opacity-50">
                <RadioGroupItem value={option} aria-label={label} {...(description !== undefined ? { 'aria-describedby': `${id}-${option}` } : {})} className="mt-0.5" />
                <span className="min-w-0 max-w-md">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    {label}
                    {saved && level === option && <SavedMark />}
                  </span>
                  {description !== undefined && (
                    <span id={`${id}-${option}`} className="mt-0.5 block text-xs text-faint-foreground">
                      {description}
                    </span>
                  )}
                </span>
              </label>
              {period && keep && (
                <div className="mt-1 pl-6.5 text-xs leading-5 text-muted-foreground">
                  <Period of={label} {...period} disabled={locked || !reaches(level, option)} save={keep} />
                </div>
              )}
            </div>
          ))}
        </RadioGroup>
      }
    />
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
            {openagentBytes === undefined && measuring && <li>Measuring what OpenAgent uses…</li>}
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
      {error !== undefined && <span className="mt-0.5 block wrap-anywhere text-danger">{error}</span>}
    </>
  )
}
