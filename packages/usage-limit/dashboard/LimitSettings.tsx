import { useEffect, useRef, useState } from 'react'
import { CodeWords, ACCOUNTS_SETTINGS, SavedMark, SettingsRowShapes, SettingsSection, Slot, cn, inPlace, useModuleHost, useOpenAgentDown, usePolled, useSaved } from '@openagt/ui/module'
import { useCodingAgentAccounts } from '@openagt/sessions/parts'
import { MAX_DAYS, daysOf, paceName, pointsOf } from '../src/line.js'
import { AccountStandings } from './AccountStandings.js'
import { readLine, saveLine } from './line.js'

// Settings › Usage limit (#3356): where automations stop on every account of this computer, as days
// behind or ahead of an even pace, and under it where each account stands with the line there. One
// line for the computer, whoever's account it is and whoever the session is for.

/** How long the line rests before it is saved: a drag is many changes. */
const SAVE_DELAY_MS = 500

const ABOUT = 'Beta. Keeps usage for the sessions you start: automations start no new sessions on an account that is used faster than the pace below.'

export function LimitSettings() {
  const host = useModuleHost()
  const line = usePolled<number | undefined>(() => readLine(host), undefined, 10_000, [host.package], { remember: `usage-limit:settings:${host.package}` })
  const { value: read, reload } = line
  const accounts = useCodingAgentAccounts()
  const [error, setError] = useState<string | undefined>()
  const down = useOpenAgentDown()
  const { saved, confirm, reset } = useSaved()

  // The line as moved, in days, kept until a read made after the save brings it back.
  const [moved, setMoved] = useState<number | undefined>()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Saves go one at a time, so the last move is the one kept.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => {
    if (moved !== undefined && read !== undefined && daysOf(read) === moved) setMoved(undefined)
  }, [read, moved])
  // The last move, not saved yet: saved at once when the page is left before the line rested.
  const waiting = useRef<(() => void) | undefined>(undefined)
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      waiting.current?.()
    },
    [],
  )
  const days = moved ?? (read !== undefined ? daysOf(read) : undefined)
  const move = (next: number): void => {
    setMoved(next)
    reset()
    setError(undefined)
    clearTimeout(timer.current)
    waiting.current = () => {
      waiting.current = undefined
      const save = async () => {
        const answer = await saveLine(host, pointsOf(next))
        if (!answer.ok) {
          setMoved(undefined)
          setError(`Could not save the limit: ${answer.error}`)
        }
        await reload().catch(() => {})
        return answer
      }
      queue.current = queue.current.then(() => confirm(save()))
    }
    timer.current = setTimeout(waiting.current, SAVE_DELAY_MS)
  }

  return (
    <SettingsSection description={ABOUT}>
      <Slot of={line} shape={<SettingsRowShapes rows={1} />}>
        {() => days !== undefined && <PaceSlider days={days} saved={saved} disabled={down} onMove={move} />}
      </Slot>
      {line.failing && read === undefined && (
        <p role="alert" className="text-xs text-danger">
          Could not read the limit.
        </p>
      )}
      {error !== undefined && (
        <p role="alert" className="text-xs text-danger">
          <CodeWords text={error} />
        </p>
      )}
      {days !== undefined && (
        <Slot of={{ value: accounts, state: accounts ? 'fresh' : 'unknown' }} shape={<SettingsRowShapes rows={3} />}>
          {accounts =>
            accounts &&
            (accounts.accounts.length > 0 ? (
              <AccountStandings accounts={accounts.accounts} now={accounts.now} offset={pointsOf(days)} />
            ) : (
              <p className="text-sm text-muted-foreground">
                No coding agent account yet.{' '}
                <a href={host.settingsHref(ACCOUNTS_SETTINGS)} onClick={inPlace(() => host.openSettings(ACCOUNTS_SETTINGS))} className="focus-ring rounded-sm text-foreground underline decoration-foreground/35 underline-offset-3 hover:decoration-foreground">
                  Add one
                </a>
              </p>
            ))
          }
        </Slot>
      )}
    </SettingsSection>
  )
}

/** The whole days the track marks, an even pace in its middle. */
const MARKS = Array.from({ length: 2 * Math.floor(MAX_DAYS) + 1 }, (_, at) => at - Math.floor(MAX_DAYS))

/** The line as a slider in half days: where it is, in words, at the end of its label's row, and what its two ends and its middle are under it. */
function PaceSlider({ days, saved, disabled, onMove }: { days: number; saved: boolean; disabled: boolean; onMove: (days: number) => void }) {
  const said = paceName(days)
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6">
        <label htmlFor="usage-limit-pace" className="text-sm font-medium">
          Automations’ pace
        </label>
        <span className="block text-sm font-medium first-letter:uppercase">{said}</span>
      </div>
      <p className="mt-0.5 text-xs text-faint-foreground">An even pace spreads an account’s weekly usage evenly over 7 days. The further behind it you set automations, the more usage is left for you.</p>
      {/* A real `<input type="range">`, so it is draggable and keyboard-operable. A native thumb is held within its
          input's box, so the input reaches half a thumb past the track at each end: the thumb's middle is on the marks. */}
      <div className="relative mt-3 flex h-8 items-center max-md:h-11">
        <div aria-hidden className="relative h-1.5 w-full rounded-full bg-foreground/10">
          {MARKS.map(day => (
            <span key={day} className={cn('absolute top-1/2 w-0.5 -translate-x-1/2 -translate-y-1/2', day === 0 ? 'h-3.5 rounded-full bg-foreground/50' : 'h-1.5 bg-foreground/20')} style={{ left: `${((day + MAX_DAYS) / (2 * MAX_DAYS)) * 100}%` }} />
          ))}
        </div>
        <input
          id="usage-limit-pace"
          name="usage-limit-pace"
          type="range"
          min={-MAX_DAYS}
          max={MAX_DAYS}
          step={0.5}
          value={days}
          disabled={disabled}
          aria-valuetext={said}
          onChange={event => onMove(Number(event.target.value))}
          className={cn(
            'absolute inset-y-0 -left-1.75 h-full w-[calc(100%+--spacing(3.5))] cursor-grab appearance-none bg-transparent outline-none active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50',
            '[&::-webkit-slider-runnable-track]:bg-transparent',
            '[&::-moz-range-track]:border-none [&::-moz-range-track]:bg-transparent',
            '[&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full',
            '[&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-background [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:shadow-sm',
            '[&::-moz-range-thumb]:box-border [&::-moz-range-thumb]:size-3.5 [&::-moz-range-thumb]:rounded-full',
            '[&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-background [&::-moz-range-thumb]:bg-foreground [&::-moz-range-thumb]:shadow-sm',
            'focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-focus focus-visible:[&::-moz-range-thumb]:ring-2 focus-visible:[&::-moz-range-thumb]:ring-focus',
          )}
        />
      </div>
      <div className="relative">
        <div aria-hidden className="flex justify-between text-xs text-muted-foreground">
          <span>3½ days behind</span>
          <span className="absolute left-1/2 -translate-x-1/2">Even pace</span>
          <span>3½ days ahead</span>
        </div>
        {saved && <SavedMark under />}
      </div>
    </div>
  )
}
