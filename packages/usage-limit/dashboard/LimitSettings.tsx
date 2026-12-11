import { useEffect, useRef, useState } from 'react'
import { Input, MAX_SPEND_OFFSET, SettingsRow, SettingsRowShapes, SettingsSection, Slot, useModuleHost, useOpenAgentDown, usePolled } from '@openagt/ui/module'
import { notSaved, readLine, saveLine, typedLine } from './line.js'

// Settings › Usage limit: where automations stop on every account of this computer, the line the
// handle on the Overview's usage card moves, as a number. One for the computer, whoever's account
// it is and whoever the run is for.

/** How long the line rests before it is saved: typing a number is several changes. */
const SAVE_DELAY_MS = 500

const ABOUT = 'Experimental. Where the runs automations start by themselves stop, on every account of this computer: past the line on an account’s week, the next account with room takes them, and with none they wait. Runs you start are never held.'

export function LimitSettings() {
  const host = useModuleHost()
  const line = usePolled<number | undefined>(() => readLine(host), undefined, 10_000, [host.package], { remember: `usage-limit:settings:${host.package}` })
  const { value: read, reload } = line
  const [error, setError] = useState<string | undefined>()
  const down = useOpenAgentDown()
  // The line just saved, said until it is changed again.
  const [saved, setSaved] = useState(false)

  // The line as typed, kept until a read made after the save brings it back.
  const [typed, setTyped] = useState<number | undefined>()
  const [text, setText] = useState<string | undefined>()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Saves go one at a time, so the last one typed is the one kept.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => {
    if (typed !== undefined && read === typed) setTyped(undefined)
  }, [read, typed])
  useEffect(() => () => clearTimeout(timer.current), [])
  const points = typed ?? read
  const setPoints = (next: number): void => {
    setTyped(next)
    setSaved(false)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setError(undefined)
      queue.current = queue.current.then(async () => {
        // A save that could not even be asked is a save not taken, and the next save still runs.
        const answer = await saveLine(host, next).catch(notSaved)
        if (!answer.ok) {
          setTyped(undefined)
          setError(`The line was not saved: ${answer.error}`)
        } else setSaved(true)
        await reload().catch(() => {})
      })
    }, SAVE_DELAY_MS)
  }

  return (
    <SettingsSection description={ABOUT}>
      <Slot of={line} shape={<SettingsRowShapes rows={1} />}>
        {() =>
          points !== undefined && (
            <SettingsRow
              label="Line"
              description={`Points from each account’s pace through its week: below 0 automations stop short of it, above 0 they borrow from the days ahead, up to ${MAX_SPEND_OFFSET} either way. The handle on the Usage card moves the same number.`}
              control={
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    name="usage-limit-line"
                    // The text as typed while the field has the focus, so a number can be typed through a state that is none yet ("-").
                    value={text ?? String(Math.round(points * 10) / 10)}
                    min={-MAX_SPEND_OFFSET}
                    max={MAX_SPEND_OFFSET}
                    disabled={down}
                    step={0.1}
                    onChange={e => {
                      const raw = e.target.value
                      setText(raw)
                      // Held to the handle's reach here as well as on the input: `min`/`max` only constrain the spinner.
                      const next = typedLine(raw)
                      if (next !== undefined) setPoints(next)
                    }}
                    onBlur={() => setText(undefined)}
                    aria-label="Line"
                    className="w-40 max-md:flex-1"
                  />
                  <span className="text-sm text-muted-foreground">% points</span>
                </div>
              }
            />
          )
        }
      </Slot>
      {saved && (
        <p role="status" className="text-xs text-muted-foreground">
          Saved.
        </p>
      )}
      {line.failing && read === undefined && (
        <p role="alert" className="text-xs text-danger">
          The line could not be read.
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
