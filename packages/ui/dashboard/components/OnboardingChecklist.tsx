import { useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { Button } from './ui/button.js'
import { Panel, PanelGroup, STEP_ROW, StepNumber } from './ui/panel.js'
import { updatePreferences } from '../lib/preferences.js'
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip.js'
import { useAttention } from '../lib/use-attention.js'
import { FixPress, attentionDetail, attentionKey, useAttentionFixes } from './Attention.js'

// "Set up OpenAgent", the Overview's first steps (#958): what a new install can set up, as the
// modules say it needs setting up on this computer (`ui.attention`: a git host account to connect, a
// first project to add, the tickets to populate, say). Each is there until it is done,
// as its module tells: it cannot be ticked by clicking it, and a step done outside the dashboard
// leaves the card all the same. Numbered, not boxes: a box invites a click that can tick nothing.
//
// One step is open at a time (his pick): the first, its words and its button at the row's end; the
// steps after it, only their titles, each a press from open.
//
// It is the Overview's first part, above the box that starts a session, while a step is there (his
// pick). With none left it is gone: the box is how a session starts. Its ✕ hides it, and the
// "Set up OpenAgent on the Overview" switch in Settings › Appearance brings it back: what the ✕
// promises.

/** What the ✕ says it does. */
const HIDE = 'Hide. You can show it again in Settings › Appearance.'

/** One step: what it is, and what to do about it. */
interface Step {
  key: string
  label: string
  /** What the step is, said while it is open. */
  description?: ReactNode
  /** The press that does it, at the row's end while the step is open. */
  action?: ReactNode
}

export function OnboardingChecklist() {
  /** How many fixes ran here: what the modules say is asked again after each. */
  const [fixed, setFixed] = useState(0)
  // The step the person opened; by default, the first.
  const [picked, setPicked] = useState<string | undefined>()
  const attention = useAttention(null, undefined, fixed)
  const setupItems = (attention ?? []).filter(item => item.kind === 'setup' && item.scope === 'computer')
  const fixes = useAttentionFixes(undefined, () => setFixed(count => count + 1))

  // What the modules say needs setting up on this computer (`ui.attention`), each a step with its fix.
  const steps: Step[] = setupItems.map(item => {
    const fix = fixes.fixOf(item)
    const detail = attentionDetail(item)
    return {
      key: `attention:${attentionKey(item)}`,
      label: item.words,
      ...(detail !== undefined ? { description: detail } : {}),
      ...(fix && item.fix ? { action: <FixPress size="sm" loading={fixes.pending} fix={fix} href={fixes.hrefOf(item)}>{item.fix.label}</FixPress> } : {}),
    }
  })

  // No step before the modules have said where this computer stands.
  const reading = attention === null
  // In words, beside a name that says no number's meaning: each step leaves the card once it is done.
  const left = `${steps.length} ${steps.length === 1 ? 'step' : 'steps'} left`
  const open = picked !== undefined && steps.some(step => step.key === picked) ? picked : steps[0]?.key

  // No step left: nothing to set up, and the box under it is how a session starts. Only once what the modules
  // say is read: it can add a step, and the card waits for it rather than coming late.
  if (!reading && steps.length === 0) return null
  return (
    <>
    {fixes.overlay}
    <PanelGroup
      bare
      title="Set up OpenAgent"
      count={
        reading ? (
          // As wide as the words it stands for, drawn unseen before it (not text of the page, nor said).
          <span aria-hidden data-shape={left} className="inline-block h-4 animate-skeleton rounded-md bg-accent align-middle leading-4 before:invisible before:content-[attr(data-shape)] motion-reduce:animate-skeleton-still" />
        ) : (
          left
        )
      }
      action={
        <>
          {/* Pulled out by its own padding, so its ✕ ends on the column's edge. */}
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" onClick={() => updatePreferences({ onboardingDismissed: true })} aria-label={HIDE} className="-mr-1.5 text-muted-foreground" />}>
              <X className="h-4 w-4" aria-hidden />
            </TooltipTrigger>
            <TooltipContent>{HIDE}</TooltipContent>
          </Tooltip>
        </>
      }
    >
      {reading ? (
        <p className="sr-only">Loading…</p>
      ) : (
        <Panel ordered aria-label={left}>
          {steps.map((step, at) => {
            const isOpen = step.key === open
            // A later step is a press that opens it: the whole row is, lit under the pointer.
            const press = !isOpen
            return (
              <li
                key={step.key}
                aria-label={step.label}
                aria-current={isOpen ? 'step' : undefined}
                className={cn(
                  STEP_ROW,
                  press && 'pointer-fine:hover:bg-foreground/4 pointer-fine:hover:before:opacity-0 pointer-fine:[&:hover+li]:before:opacity-0 has-[[data-cover]:active]:bg-foreground/8',
                  press && 'has-[[data-cover]:focus-visible]:ring-2 has-[[data-cover]:focus-visible]:ring-focus has-[[data-cover]:focus-visible]:ring-inset has-[[data-cover]:focus-visible]:before:opacity-0',
                )}
              >
                <StepNumber at={at} current={isOpen} />
                {/* The action goes under the words until it fits whole beside them with the words 16rem wide or more, so a
                    command is cut only where the row has no room for it. Beside them it is centred on the row and the title
                    stays on the row's first line, with the step's number; a command goes under its press where the two do
                    not fit one line. */}
                <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-[1_1_16rem] space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <button
                        type="button"
                        disabled={!press}
                        onClick={() => setPicked(step.key)}
                        {...(press ? { 'data-cover': true } : {})}
                        className={cn('flex flex-wrap items-center gap-x-2 text-left text-sm', press && 'outline-none after:absolute after:inset-0', isOpen ? 'font-medium' : 'text-muted-foreground hover:text-foreground')}
                      >
                        {step.label}
                      </button>
                    </div>
                    {isOpen && step.description && (typeof step.description === 'string' ? <p className="text-xs text-muted-foreground">{step.description}</p> : step.description)}
                  </div>
                  {isOpen && step.action && <div className="flex max-w-full shrink-0 self-center">{step.action}</div>}
                </div>
              </li>
            )
          })}
        </Panel>
      )}
    </PanelGroup>
    </>
  )
}
