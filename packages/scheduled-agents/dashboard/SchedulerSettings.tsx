import { useEffect, useRef, useState } from 'react'
import { Input, MAX_SPEND_OFFSET, inPlace, SettingsRow, SettingsRowShapes, SettingsSection, Slot, useModuleHost, useOpenAgentDown, usePolled, type UiSettingsProps } from '@openagt/ui/module'
import { notAsked, readSpendOffset, saveSpendOffset, typedOffset } from './schedulers.js'

// Settings › Scheduler: where the person's automations stop on each of their accounts, the line
// the handle on the Overview's usage card moves. Theirs, the same in every project: read and saved
// through the server part in the first project Settings shows. What each project's scheduler
// starts is not here: it is on the Automations page.

/** How long the offset rests before it is saved: typing a number is several changes. */
const OFFSET_SAVE_DELAY_MS = 500

export function SchedulerSettings({ projects }: UiSettingsProps) {
  const host = useModuleHost()
  const key = projects.map(p => p.id).join(',')
  const line = usePolled<number | undefined>(() => readSpendOffset(host, projects), undefined, 10_000, [key], { remember: `scheduled-agents:line:${key}` })
  const { value: read, reload } = line
  const [error, setError] = useState<string | undefined>()
  const down = useOpenAgentDown()
  // The offset just saved, said until it is changed again.
  const [offsetSaved, setOffsetSaved] = useState(false)

  // The offset as typed, kept until a read made after the save brings it back.
  const [typed, setTyped] = useState<number | undefined>()
  const [text, setText] = useState<string | undefined>()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Saves go one at a time, so the last one typed is the one kept.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => {
    if (typed !== undefined && read === typed) setTyped(undefined)
  }, [read, typed])
  useEffect(() => () => clearTimeout(timer.current), [])
  const offset = typed ?? read
  const setOffset = (points: number): void => {
    setTyped(points)
    setOffsetSaved(false)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setError(undefined)
      queue.current = queue.current.then(async () => {
        // A command that could not even be asked is a save not taken, and the next save still runs.
        const saved = await saveSpendOffset(host, projects, points).catch(notAsked)
        if (!saved.ok) {
          setTyped(undefined)
          setError(`The spend offset was not saved: ${saved.error}`)
        } else setOffsetSaved(true)
        await reload().catch(() => {})
      })
    }, OFFSET_SAVE_DELAY_MS)
  }

  if (projects.length === 0) return null
  return (
    <SettingsSection
      description={
        <>
          Where your automations stop on each of your accounts. What a project starts by itself is on the{' '}
          <a
            href={host.pageHref('automations')}
            onClick={inPlace(() => host.openPage('automations'))}
            className="text-primary hover:underline"
          >
            Automations page
          </a>
          .
        </>
      }
    >
      <Slot of={line} shape={<SettingsRowShapes rows={1} />}>
        {() =>
          offset !== undefined && (
            <SettingsRow
              label="Spend offset"
              description={`Below 0 automations stop short of the quota boundary, above 0 they borrow from the days ahead, up to ${MAX_SPEND_OFFSET} either way. The handle on the usage card moves the same number.`}
              control={
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    name="spend-offset"
                    // The text as typed while the field has the focus, so a number can be typed through a state that is none yet ("-").
                    value={text ?? String(Math.round(offset * 10) / 10)}
                    min={-MAX_SPEND_OFFSET}
                    max={MAX_SPEND_OFFSET}
                    disabled={down}
                    step={0.1}
                    onChange={e => {
                      const raw = e.target.value
                      setText(raw)
                      // Held to the handle's reach here as well as on the input: `min`/`max` only constrain the spinner.
                      const points = typedOffset(raw)
                      if (points !== undefined) setOffset(points)
                    }}
                    onBlur={() => setText(undefined)}
                    aria-label="Spend offset"
                    className="w-40 max-md:flex-1"
                  />
                  <span className="text-sm text-muted-foreground">% points</span>
                </div>
              }
            />
          )
        }
      </Slot>
      {offsetSaved && (
        <p role="status" className="text-xs text-muted-foreground">
          Saved.
        </p>
      )}
      {line.failing && read === undefined && (
        <p role="alert" className="text-xs text-danger">
          Your line could not be read.
        </p>
      )}
      {error !== undefined && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </SettingsSection>
  )
}
